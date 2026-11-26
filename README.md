# MoonPicross Studio

MoonPicross is a MoonBit library for solving, generating and verifying black-and-white Nonograms. It accepts arbitrary valid row and column clues and reports whether a puzzle has zero, one, or multiple solutions, or whether the search reached its budget. Studio uses the same solver in the browser for play, editing, trace inspection and JSON exchange.

[Online Studio](https://jojochensmart-lab.github.io/moonpicross/) · [Offline download](https://github.com/jojochensmart-lab/moonpicross/releases/tag/v0.1.0) · [GitHub](https://github.com/jojochensmart-lab/moonpicross) · [Mooncakes](https://mooncakes.io/docs/jojochensmart-lab/moonpicross)

This development branch contains Studio v0.5.0. The core package version and published links continue to follow the separate library release. Mooncakes, the public demo and the offline release currently provide v0.1.0. The v0.2.0 candidate has passed [Windows and Linux CI](https://github.com/jojochensmart-lab/moonpicross/actions/runs/45604621651).

## Install the core

In an existing MoonBit module, add the versioned dependency:

~~~sh
moon add jojochensmart-lab/moonpicross@0.1.0
~~~

For v0.2.0 before registry publication, extract the candidate ZIP next to your consumer module. Create a moon.work file in their shared parent with members = ["./library", "./consumer"], adjusting the directory names to match. In consumer/moon.mod, declare import { "jojochensmart-lab/moonpicross@0.2.0" }. This resolves to the extracted library through the workspace. After 0.2.0 appears on Mooncakes, a consumer outside that workspace can install it with moon add jojochensmart-lab/moonpicross@0.2.0.

Add the package to the caller's moon.pkg:

~~~moonbit
import {
  "jojochensmart-lab/moonpicross/core",
}
~~~

The core has no registry dependencies beyond the MoonBit standard library. Studio is distributed separately.

## Solve a puzzle and inspect its effort

~~~moonbit
fn main {
  let clues = [[1], [3], [5], [3], [1]]
  let puzzle : @core.Puzzle = { version: 1, rows: clues, cols: clues }
  let answer = puzzle.solve(@core.Limits::default(), trace=16).unwrap()
  guard answer.status is Unique else { abort("Expected a completed uniqueness proof") }
  println(@core.difficulty(answer).to_json().stringify())
}
~~~

Put the example in an executable package. The [solve example](examples/solve/main.mbt) renders the first solution. The [uniqueness example](examples/unique/main.mbt) distinguishes one solution, no solution and multiple solutions. The [generation example](examples/generate/main.mbt) sets a seed and checks the returned clues again before printing the versioned puzzle. Difficulty reports solver effort and has no human-player calibration.

## Use Studio

To try the current development Studio, run `node scripts/build-studio.mjs` and open `studio/index.html`. For the standalone v0.5.0 ZIP, extract it and open the included `studio/index.html`. The published demo and release links above refer to v0.1.0.

Choose a puzzle from the library. Mark every black and empty square to finish. Use the Fill and Mark empty tools on touch screens, or arrows, Space and X from the keyboard. The timer pauses while the board is hidden or you are viewing a solution preview. Progress, records, favorites and settings are kept in this browser. Export a backup from Settings before switching browsers or clearing site data.

In Create, draw a picture on a rectangular canvas, preview the clues and check uniqueness before saving it to My puzzles. The workbench can also load version 1 puzzle JSON or generate a puzzle from a seed. Solver statistics describe algorithm complexity. Personal performance is available in Records.

~~~json
{"version":1,"rows":[[1],[3],[5],[3],[1]],"cols":[[1],[3],[5],[3],[1]]}
~~~

Clue arrays list contiguous black runs in reading order. An empty clue is an empty list.

| Use case | Entry point | Result |
|---|---|---|
| Validate imported clues | [Solve example](examples/solve) | Printed grid, uniqueness status and search metrics |
| Generate a reproducible puzzle | [Generation example](examples/generate) | Seeded puzzle JSON and a second solve to confirm uniqueness |
| Edit and play | [Studio](https://jojochensmart-lab.github.io/moonpicross/) | Interactive puzzle, file exchange and step-by-step evidence |

Studio also converts local PNG, JPEG and WebP files to puzzles. Open Image for crop and threshold tools, Chapters for the campaign, or Profile for achievements.

Use Share to create a text code, QR image or puzzle card. The Daily page provides the same puzzle for each UTC date and keeps a separate personal record.

## Build and verify from source

~~~sh
python tests/oracle.py
moon fmt --check
moon check --target wasm-gc
moon test --target wasm-gc
moon test --target js
moon run examples/solve --target wasm-gc
moon run examples/unique --target wasm-gc
moon run examples/generate --target wasm-gc
node scripts/build-studio.mjs
node scripts/test-studio.mjs
~~~

For an offline source build, open studio/index.html after building. The core is in core/, the JavaScript boundary is in webapi/, and the static site is in studio/. [GitHub CI](https://github.com/jojochensmart-lab/moonpicross/actions/workflows/ci.yml) includes Windows Native as well as JS and Wasm GC.

The first release targets 5×5 through 15×15. Larger boards are exploratory. A Budget result leaves the solution count unresolved. Generation can exhaust its attempt limit, including for 15×15.

[API](docs/API.md) · [Architecture](docs/ARCHITECTURE.md) · [Tests](docs/TESTING.md) · [Resource limits](docs/RESOURCE_LIMITS.md) · [Apache-2.0](LICENSE) · [Compliance](docs/OPEN_SOURCE_COMPLIANCE.md)
