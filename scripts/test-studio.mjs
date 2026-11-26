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
console.log("Studio bridge: solve, trace, clue derivation, seeded generation, invalid JSON passed");

const { readFile } = await import("node:fs/promises");
const { runInNewContext } = await import("node:vm");
const catalog = await readFile(new URL("../studio/catalog.js", import.meta.url), "utf8");
const puzzles = runInNewContext(catalog + "\nbuiltInCatalog(engine)", {
  engine: (fn, ...args) => JSON.parse(globalThis[fn](...args))
});
assert.equal(puzzles.length,40);
assert.equal(new Set(puzzles.map(entry => JSON.stringify(entry.puzzle))).size,40);
for (const entry of puzzles) {
  const actual = JSON.parse(globalThis.analyze_puzzle(JSON.stringify(entry.puzzle), false));
  assert.equal(actual.status, "Unique", entry.name);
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
      if (sample.error) { assert.match(sample.error,/24 attempts/); continue; }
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
