import assert from "node:assert/strict";
await import("../studio/engine.js");
const example = { version: 1, rows: [[1],[3],[5],[3],[1]], cols: [[1],[3],[5],[3],[1]] };
const response = JSON.parse(globalThis.solve_puzzle(JSON.stringify(example)));
assert.equal(response.status,"Unique");
assert.equal(response.first.length,25);
assert.equal(response.first.filter(x=>x===1).length,13);
assert.ok(response.steps.length>0);
assert.deepEqual(JSON.parse(globalThis.derive_puzzle(5, response.first.join(""))),example);
const generated = JSON.parse(globalThis.generate_puzzle(5,7,"Easy"));
assert.equal(generated.difficulty.level,"Easy");
assert.equal(JSON.parse(globalThis.solve_puzzle(JSON.stringify(generated.puzzle))).status,"Unique");
for (const source of ["{}", "{", JSON.stringify({...example,version:2})]) {
  assert.ok(JSON.parse(globalThis.solve_puzzle(source)).error);
}
for (const input of [
  '{"version":1,"rows":[[1.5]],"cols":[[1]]}',
  '{"version":1,"rows":[[1.00000000000000001],[1]],"cols":[[1],[1]]}',
  '{"version":1,"rows":[[]],"cols":[[100000000000000001e-17]]}',
]) {
  for (const api of [validate_puzzle, solve_puzzle, analyze_puzzle]) {
    const reply = JSON.parse(api(input,true));
    assert.match(reply.error,/^Invalid clue:/);
    assert.equal(reply.status,undefined);
    assert.equal(reply.puzzle,undefined);
  }
}
console.log("Studio bridge: solve, trace, clue derivation, seeded generation, invalid JSON passed");

const { readFile } = await import("node:fs/promises");
const { runInNewContext } = await import("node:vm");
const catalog = await readFile(new URL("../studio/catalog.js", import.meta.url), "utf8");
const {puzzles,bits:originalArt} = runInNewContext(catalog + "\n({puzzles:builtInCatalog(engine),bits:catalogArt.map(([, , , , ,width,rows])=>artBits(width,rows))})", {
  engine: (fn, ...args) => JSON.parse(globalThis[fn](...args))
});
assert.equal(puzzles.length,40);
assert.equal(new Set(puzzles.map(entry => JSON.stringify(entry.puzzle))).size,40);
for (const [index,entry] of puzzles.entries()) {
  const actual = JSON.parse(globalThis.analyze_puzzle(JSON.stringify(entry.puzzle), false));
  assert.equal(actual.status,"Unique",entry.name);
  assert.equal(actual.first.join(""),originalArt[index],entry.name+" original art");
  assert.equal(actual.first.length, entry.puzzle.rows.length * entry.puzzle.cols.length);
  assert.equal(actual.steps.length, 0);
}
assert.deepEqual(JSON.parse(globalThis.derive_grid(3,2,"110000")), {version:1,rows:[[2],[]],cols:[[1],[1],[]]});
assert.ok(JSON.parse(globalThis.derive_grid(31,2,"00")).error);
assert.ok(JSON.parse(globalThis.derive_grid(2,2,"111x")).error);
assert.equal(JSON.parse(globalThis.analyze_puzzle(JSON.stringify({version:1,rows:[[1],[1]],cols:[[1],[1]]}), false)).status,"Multiple");
assert.equal(JSON.parse(globalThis.analyze_puzzle(JSON.stringify({version:1,rows:[[1]],cols:[[]]}), false)).status,"NoSolution");
for (const bad of ["2", 1.5, NaN, Infinity, null, true]) {
  for (const [fn,args] of [
    [derive_grid,[bad,1,"11"]],[derive_puzzle,[bad,"11"]],[generate_square,[5,bad,"",45]],
    [generate_puzzle,[bad,1,""]]
  ]) assert.ok(JSON.parse(fn(...args)).error);
  if (typeof bad !== "boolean") assert.ok(JSON.parse(analyze_puzzle(JSON.stringify(example),bad)).error);
}
for (const token of ["1e0","1.0","100e-2","1","1.00000000000000001","1.5","-0","1e99999",
  "1e-99999","9007199254740993",'"1"',"null","true"]) {
  const raw='{"version":1,"rows":[['+token+']],"cols":[[1]]}';
  const answer=JSON.parse(solve_puzzle(raw));
  if (["1e0","1.0","100e-2","1"].includes(token)) assert.equal(answer.status,"Unique");
  else { assert.ok(answer.error,token);assert.equal(answer.status,undefined); }
}
// Enumerate every actual board, independent of the MoonBit clue routines.
const signatures = new Map();
const runs = bits => bits.split("0").filter(Boolean).map(run => run.length);
for (let mask=0; mask<512; mask++) {
  const bits=mask.toString(2).padStart(9,"0");
  const rows=[0,3,6].map(i=>runs(bits.slice(i,i+3)));
  const cols=[0,1,2].map(i=>runs(bits[i]+bits[i+3]+bits[i+6]));
  const raw=JSON.stringify({version:1,rows,cols});
  assert.deepEqual(JSON.parse(derive_grid(3,3,bits)),JSON.parse(raw));
  if (!signatures.has(raw)) signatures.set(raw,new Set());
  signatures.get(raw).add(bits);
}
for (const [raw,boards] of signatures) {
  const result=JSON.parse(analyze_puzzle(raw,true));
  assert.equal(result.status,boards.size===1 ? "Unique" : "Multiple");
  assert.ok(boards.has(result.first.join("")));
  assert.equal(result.steps.at(-1).candidates,Math.min(2,boards.size));
  let marks=Array(9).fill(-1);
  const parents=[];
  const clues=JSON.parse(raw);
  for (const step of result.steps) {
    if (step.kind==="row" || step.kind==="column" || step.kind==="contradiction") {
      const row=step.line<3, line=row ? step.line : step.line-3;
      const cells=[0,1,2].map(i=>row ? line*3+i : i*3+line);
      const clue=(row ? clues.rows : clues.cols)[line];
      const survivors=Array.from({length:8},(_,i)=>i.toString(2).padStart(3,"0"))
        .filter(bits=>JSON.stringify(runs(bits))===JSON.stringify(clue) &&
          cells.every((cell,k)=>marks[cell]===-1 || marks[cell]===Number(bits[k])));
      assert.equal(step.candidates,survivors.length);
      step.indices.forEach((cell,i)=>{
        const k=cells.indexOf(cell);
        assert.ok(k>=0 && marks[cell]===-1 && survivors.length>0);
        assert.ok(survivors.every(bits=>Number(bits[k])===step.values[i]));
        marks[cell]=step.values[i];
      });
    } else if (step.kind==="branch") {
      assert.equal(parents.length,step.depth);
      assert.equal(marks[step.indices[0]],-1);
      parents.push(marks.slice());
      marks[step.indices[0]]=step.values[0];
    } else if (step.kind==="backtrack") {
      assert.equal(parents.length,step.depth+1);
      marks=parents.pop();
    } else assert.equal(step.kind,"finish");
  }
  assert.equal(parents.length,0);
}
console.log("All 512 original 3x3 boards matched independent clues, witnesses and proof counts");
const originalSeed = globalThis.generate_puzzle(5,7,"Easy");
assert.equal(globalThis.generate_square(5,7,"Easy",45), originalSeed);
const exhausted = JSON.parse(globalThis.generate_square(20,7,"",45));
assert.deepEqual(exhausted,{error:"AttemptLimit",outcomes:{Budget:10,Multiple:14}});
const large = JSON.parse(globalThis.generate_square(20,175,"",45));
assert.ok(!large.error, large.error);
assert.equal(JSON.parse(globalThis.analyze_puzzle(JSON.stringify(large.puzzle),false)).status,"Unique");
const app = await readFile(new URL("../studio/app.js", import.meta.url), "utf8");
const generate = runInNewContext(app.slice(app.indexOf("function generateRectangle"), app.indexOf("let worker;")) +
  "\ngenerateRectangle", {self:globalThis});
const survey = {};
for (const [width,height] of [[5,7],[10,12],[20,20]]) {
  for (const symmetric of [false,true]) {
    let accepted = 0, deviation = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const sample = generate(width,height,seed,45,"",symmetric);
      if (sample.error) {
        assert.equal(sample.error,"AttemptLimit");
        assert.equal(Object.values(sample.outcomes).reduce((sum,count)=>sum+count,0),24);
        continue;
      }
      const result = JSON.parse(globalThis.analyze_puzzle(JSON.stringify(sample.puzzle), false));
      assert.equal(result.status,"Unique");
      assert.ok(sample.attempts <= 24);
      if (symmetric) {
        result.first.forEach((cell,i) => assert.equal(cell,
          result.first[Math.floor(i/width)*width + width-1-(i%width)]));
      }
      accepted++;
      deviation += Math.abs(100 * result.first.reduce((a,b) => a+b,0)/(width*height)-45);
    }
    survey[width+"x"+height+(symmetric ? "-mirror" : "-plain-sampler")] =
      {accepted, samples:6, meanDeviation:accepted ? +(deviation/accepted).toFixed(1) : null};
  }
}
assert.deepEqual(generate(5,7,7,45,"",true), generate(5,7,7,45,"",true));
console.log("Studio catalog: 40 distinct unique puzzles. Generation survey:", JSON.stringify(survey));

const frozenPool = await readFile(new URL("../studio/daily-puzzles.js",import.meta.url),"utf8");
const dailySource = await readFile(new URL("../studio/daily.js",import.meta.url),"utf8");
const makeDaily = () => runInNewContext(frozenPool+"\n"+dailySource+
  "\n({dailyEntry,dailyDate,dateFromTime,days:dailyPool.length})");
const left=makeDaily(), right=makeDaily();
assert.equal(left.days,40);
assert.equal(left.dailyEntry("2026-01-01").seed,11);
assert.equal(left.dailyEntry("2026-01-02").seed,28);
assert.equal(left.dailyEntry("2026-02-30"),null);
assert.equal(left.dateFromTime(Date.parse("2026-11-26T00:00:00Z")-1),"2026-11-25");
const entries=new Set();
for (let i=0;i<40;i++) {
  const date=left.dateFromTime(Date.parse("2026-01-01T00:00:00Z")+i*86400000);
  const challenge=left.dailyEntry(date);
  assert.equal(JSON.stringify(challenge),JSON.stringify(right.dailyEntry(date)));
  entries.add(JSON.stringify(challenge.puzzle));
  assert.equal(JSON.parse(globalThis.analyze_puzzle(JSON.stringify(challenge.puzzle),false)).status,"Unique");
}
assert.equal(entries.size,40);
console.log("Daily schedule: 40 frozen unique entries matched in independent VM contexts");

if (process.argv.includes("--survey")) {
  console.log("size,samples,mean_solve_ms,mean_nodes,max_nodes,budget_cases,generated");
  for (const size of [5,10,15,20,30]) {
    const rows = [];
    let generated = 0;
    const samples = 12;
    for (let seed=1;seed<=samples;seed++) {
      let rng=seed;
      const bits=Array.from({length:size*size},()=>{
        rng^=rng<<13; rng^=rng>>>17; rng^=rng<<5;
        return (rng>>>0)%100<45 ? "1" : "0";
      }).join("");
      const puzzle=globalThis.derive_grid(size,size,bits);
      const start=performance.now();
      const answer=JSON.parse(globalThis.analyze_puzzle(puzzle,false));
      assert.ok(["Unique","Multiple","Budget"].includes(answer.status));
      rows.push({ms:performance.now()-start,nodes:answer.difficulty.nodes,budget:answer.status==="Budget"});
      if (size<=20) {
        const result=JSON.parse(globalThis.generate_square(size,seed,"",45));
        if (!result.error) {
          assert.equal(JSON.parse(globalThis.analyze_puzzle(JSON.stringify(result.puzzle),false)).status,"Unique");
          generated++;
        }
      }
    }
    const mean=key=>(rows.reduce((sum,row)=>sum+row[key],0)/samples).toFixed(2);
    console.log([size,samples,mean("ms"),mean("nodes"),Math.max(...rows.map(row=>row.nodes)),
      rows.filter(row=>row.budget).length,size<=20 ? generated+"/"+samples : "unsupported"].join(","));
  }
}
