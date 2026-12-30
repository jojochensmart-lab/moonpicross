import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const result = spawnSync("moon", ["build", "webapi", "--target", "js", "--release"], {
  cwd: root,
  stdio: "inherit"
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

// A Blob worker can initialize the same engine offline, including on file: pages.
const engine = readFileSync(new URL("../_build/js/release/build/webapi/webapi.js", import.meta.url), "utf8");
// MoonBit's JS exports assume typed callers. Check browser arguments before
// bitwise coercion or array allocation, including when installed in a Worker.
function guardBrowserArguments() {
  const text = value => typeof value === "string";
  const int = value => Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
  const seed = value => Number.isInteger(value) && value >= 0 && value <= 4294967295;
  const signatures = {
    partial_puzzle:[text,text,v=>typeof v==="boolean"],
    analyze_puzzle:[text, value => typeof value === "boolean"], solve_puzzle:[text], validate_puzzle:[text],
    derive_grid:[int,int,text], derive_puzzle:[int,text],
    generate_rectangle:[int,int,seed,int,text,v=>typeof v==="boolean"],
    generate_square:[int,seed,text,int], generate_puzzle:[int,seed,text]
  };
  for (const [name, checks] of Object.entries(signatures)) {
    const compiled = globalThis[name];
    globalThis[name] = (...args) => checks.every((check,index) => check(args[index])) ?
      compiled(...args) : JSON.stringify({error:"Invalid " + name + " arguments."});
  }
}
writeFileSync(new URL("../studio/engine.js", import.meta.url),
  "globalThis.installMoonPicross = function () {\n" + engine + "\n(" + guardBrowserArguments.toString() + ")();\n};\nglobalThis.installMoonPicross();\n");
