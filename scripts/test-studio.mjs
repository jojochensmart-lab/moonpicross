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
