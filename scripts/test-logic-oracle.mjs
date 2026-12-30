import assert from "node:assert/strict";
await import("../studio/engine.js");

// Generate clue vectors by allocating runs, independently of board existence.
function* legal(space, prefix=[]) {
  yield prefix;
  for (let run=1; run<=space; run++) yield* legal(space-run-1,[...prefix,run]);
}
function* tuples(domain,n) {
  if (!n) { yield []; return; }
  for (const rest of tuples(domain,n-1)) for (const item of domain) yield [item,...rest];
}
const range=n=>Array.from({length:n},(_,i)=>i);
const clue=bits=>(bits.join("").match(/1+/g) ?? []).map(run=>run.length);
const domains=new Map();
function patterns(n,runs) {
  if (!domains.has(n)) {
    const groups=new Map();
    for (const bits of tuples([0,1],n)) {
      const key=String(clue(bits));
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(bits);
    }
    domains.set(n,groups);
  }
  return domains.get(n).get(String(runs));
}
function describe(bits,h,w) {
  const rows=range(h).map(y=>clue(bits.slice(y*w,(y+1)*w)));
  const cols=range(w).map(x=>clue(range(h).map(y=>bits[y*w+x])));
  return {version:1,rows,cols};
}
// Exhaustive row products with column prefix pruning. No propagation,
// cell heuristic, or reference to the engine under test.
function count({rows,cols},partial=[]) {
  const h=rows.length,w=cols.length;
  const choices=rows.map((line,y)=>patterns(w,line).filter(bits=>
    bits.every((v,x)=>!(partial[y*w+x]>=0) || partial[y*w+x]===v)));
  let found=0, work=0;
  function visit(y,available) {
    if (++work>100000) throw Error("reference work limit");
    if (y===h) { found++; return; }
    for (const row of choices[y]) {
      const next=available.map((lines,x)=>lines.filter(bits=>bits[y]===row[x]));
      if (next.every(lines=>lines.length)) visit(y+1,next);
      if (found===2) break;
    }
  }
  visit(0,cols.map(line=>patterns(h,line)));
  return found;
}
let events=0, branches=0, conflicts=0;
function replay(p,result) {
  const h=p.rows.length,w=p.cols.length,stack=[];
  let board=Array(h*w).fill(-1);
  for (const s of result.steps) {
    events++;
    if (s.kind==="finish") {
      assert.equal(s.candidates,count(p));
      assert.equal(stack.length,0);
      continue;
    }
    if (s.kind==="backtrack") {
      const before=stack.pop();
      assert.equal(s.depth,stack.length);
      assert.equal(s.indices[0],before.at);
      assert.equal(board[before.at],before.value);
      board=before.board;
      continue;
    }
    assert.equal(s.depth,stack.length);
    if (s.kind==="branch") {
      branches++;
      const at=s.indices[0],value=s.values[0];
      assert.equal(board[at],-1);
      assert.ok(value===0 || value===1);
      stack.push({at,value,board:board.slice()});
      board[at]=value;
      continue;
    }
    const row=s.line<h;
    const cells=row ? range(w).map(x=>s.line*w+x) : range(h).map(y=>y*w+s.line-h);
    const line=row ? p.rows[s.line] : p.cols[s.line-h];
    const fits=patterns(cells.length,line).filter(bits=>bits.every((v,i)=>board[cells[i]]<0 || board[cells[i]]===v));
    assert.equal(fits.length,s.candidates);
    if (!fits.length) {
      conflicts++;
      assert.equal(s.kind,"contradiction");
      continue;
    }
    assert.equal(s.kind,row?"row":"column");
    const forced=cells.filter((at,i)=>board[at]===-1 && fits.every(bits=>bits[i]===fits[0][i]));
    assert.deepEqual(s.indices,forced);
    assert.deepEqual(s.values,forced.map(at=>fits[0][cells.indexOf(at)]));
    forced.forEach((at,i)=>board[at]=s.values[i]);
  }
  if (!result.trace_truncated) assert.equal(result.steps.at(-1).kind,"finish");
}
const totals=[0,0,0];
function compare(p) {
  const result=JSON.parse(solve_puzzle(JSON.stringify(p)));
  const n=count(p);
  totals[n]++;
  assert.equal(result.status,["NoSolution","Unique","Multiple"][n],JSON.stringify(p));
  assert.deepEqual(result.puzzle,p);
  assert.equal(result.first.length,n ? p.rows.length*p.cols.length : 0);
  if (n) {
    assert.ok(result.first.every(bit=>bit===0 || bit===1));
    assert.deepEqual(describe(result.first,p.rows.length,p.cols.length),p);
  }
  replay(p,result);
  return n;
}
// The public derive_grid contract accepts complete binary boards only.
// Exhaust all ternary fillings, including contradictory partial boards.
for (const a of tuples([-1,0,1],4)) {
  const bits=a.map(n=>n<0 ? "?" : n).join("");
  const result=JSON.parse(derive_grid(2,2,bits));
  if (a.includes(-1)) assert.ok(result.error);
  else assert.deepEqual(result,describe(a,2,2));
}
let partials=0;
for (const [h,w] of [[2,2],[2,3],[2,4],[3,3]]) {
  const rowLines=[...legal(w)],colLines=[...legal(h)];
  for (const rows of tuples(rowLines,h)) for (const cols of tuples(colLines,w)) {
    const p={version:1,rows,cols};
    compare(p);
    if (h===2 && w===2) {
      const actual=[...tuples([0,1],4)].filter(bits=>JSON.stringify(describe(bits,h,w))===JSON.stringify(p));
      for (const a of tuples([-1,0,1],4)) {
        const matches=actual.filter(bits=>a.every((v,i)=>v<0 || bits[i]===v));
        assert.equal(count(p,a),Math.min(2,matches.length));
        const marks=a.map(v=>v===-1?"?":v).join("");
        const call=hint=>JSON.parse(partial_puzzle(JSON.stringify(p),marks,hint));
        const result=call(false);
        assert.equal(result.scope,"partial");
        assert.equal(result.status,["NoSolution","Unique","Multiple"][Math.min(2,matches.length)]);
        if(matches.length) assert.ok(matches.some(bits=>bits.every((v,i)=>v===result.first[i])));
        else assert.deepEqual(result.first,[]);
        const hint=call(true);
        if (!matches.length) assert.equal(hint.status,"Contradiction");
        else if (!a.includes(-1)) assert.equal(hint.status,"Complete");
        else if(hint.status==="Forced"){
          const {indices,values,depth,candidates,kind,line}=hint.step;
          assert.ok(depth===0 && candidates>0 && indices.length);
          const row=kind==="row", k=row?line:line-h;
          const cells=range(2).map(i=>row?k*2+i:i*2+k);
          const domain=patterns(2,(row?rows:cols)[k]).filter(b=>cells.every((i,j)=>a[i]<0||b[j]===a[i]));
          assert.equal(domain.length,candidates);
          indices.forEach((i,j)=>{
            assert.equal(a[i],-1);
            assert.ok(domain.every(b=>b[cells.indexOf(i)]===values[j]));
            assert.ok(matches.every(b=>b[i]===values[j]));
          });
        } else assert.equal(hint.status,"NeedSearch");
        partials++;
      }
    }
  }
}
console.log("Exhaustive clue tuples [0,1,2+]",totals,"partial assignments (MoonBit vs exhaustive witnesses)",partials);
let seed=19855;
function bit() {
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return seed>>>31;
}
for (let i=0;i<140;i++) {
  const h=5+i%5,w=6+i%4;
  const bits=range(h*w).map(bit);
  const p=describe(bits,h,w);
  if (i%3===0) p.rows[0]=clue(range(w).map(bit));
  const n=compare(p);
  for (const other of [
    {version:1,rows:p.cols,cols:p.rows},
    {version:1,rows:p.rows.map(a=>a.toReversed()),cols:p.cols.toReversed()},
    {version:1,rows:p.cols.map(a=>a.toReversed()),cols:p.rows.toReversed()}
  ]) assert.equal(compare(other),n);
}
console.log("140 seeded originals + 420 transformations",{events,branches,conflicts,totals});
for (const token of ["-0","0","1e99999","1e-99999","1.00000000000000001","1.5","9007199254740993","null","true",'"1"',"{}","[]"]) {
  for (const key of ["width","height"]) {
    const raw='{"version":1,"rows":[[1]],"cols":[[1]],"'+key+'":'+token+'}';
    for (const api of [validate_puzzle,solve_puzzle,analyze_puzzle]) {
      const r=JSON.parse(api(raw,true));
      assert.ok(r.error && !r.status && !r.first);
    }
  }
}
for (const token of ["1","1.0","1e0","10e-1"]) {
  const raw='{"version":1,"rows":[['+token+']],"cols":[[1]]}';
  assert.equal(JSON.parse(solve_puzzle(raw)).status,"Unique");
}
