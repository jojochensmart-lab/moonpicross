# MoonPicross Studio

MoonPicross is a MoonBit library for solving, generating and verifying black-and-white Nonograms. It accepts arbitrary valid row and column clues and reports whether a puzzle has zero, one, or multiple solutions, or whether the search reached its budget. Studio uses the same solver in the browser for play, editing, trace inspection and JSON exchange.

[Previously published demo](https://jojochensmart-lab.github.io/moonpicross/) · [Historical offline release](https://github.com/jojochensmart-lab/moonpicross/releases/tag/v0.1.0) · [GitHub](https://github.com/jojochensmart-lab/moonpicross) · [Mooncakes](https://mooncakes.io/docs/jojochensmart-lab/moonpicross)

**v1.0.1 release candidate.** For review, use the two matching ZIPs and SHA256SUMS.txt supplied with this candidate. The published demo, registry and [historical v1.0.0 release](https://github.com/jojochensmart-lab/moonpicross/releases/tag/v1.0.0) predate the strict input fixes. Do not use them to verify this patch.

## Install the core

For the historical registry build only (without these fixes), the dependency is

~~~sh
moon add jojochensmart-lab/moonpicross@0.1.0
~~~

For the v1.0.1 candidate core ZIP, extract the core ZIP into a directory called `library` next to your existing `consumer` MoonBit module. Create the following files in the shared parent and the consumer. Adjust the member paths if your folders have different names.

`moon.work` in the shared parent

~~~moonbit
members = ["./library", "./consumer"]
~~~

Add this to `consumer/moon.mod`

~~~moonbit
import { "jojochensmart-lab/moonpicross@1.0.1" }
~~~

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

## Install and use Studio offline

1. Extract `MoonPicross-Studio-v1.0.1.zip` to a permanent folder.
2. Open the extracted `studio/index.html` in Edge or Chrome. The page and all its assets are in the ZIP.
3. Keep using the same browser profile and folder. Before moving the folder or switching browsers, use **Settings → Download backup**, then **Restore backup** in the new location.

Use the full Git repository for Studio builds, test commands and benchmarks. The core ZIP contains the library, examples and documentation only. To build from source, run `node scripts/build-studio.mjs`. Open `studio/index.html` once the build finishes.

Choose a puzzle from the library. Mark every black and empty square to finish. In this development build, drag to mark multiple squares in one undo step. On touchscreens, use Touch draw mode to paint without scrolling, then disable it to pan the grid. Use the Fill and Mark empty tools on touch screens, or arrows, Space and X from the keyboard. The timer pauses while the board is hidden or you are viewing a solution preview. Choose **Analyze and preview solution**, then use the step slider or **Previous** and **Next** to see each deduction, DFS choice and restored board. **Return to game** restores your marks and timer. Progress, records, favorites and settings are kept in this browser. Export a backup from Settings before switching browsers or clearing site data.

In Create, draw a picture on a rectangular canvas, preview the clues and check uniqueness before saving it to My puzzles. The workbench can also load version 1 puzzle JSON or generate a puzzle from a seed. If no matching unique puzzle is found in 24 attempts, it shows how many attempts reached the solver budget, found multiple solutions or had another solver outcome. Solver statistics describe algorithm complexity. Personal performance is available in Profile.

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

### Troubleshooting and phone checks

- If the board will not scroll while drawing, switch off **Touch draw mode** and pan inside the board. Use the cell-size slider if clues or cells are too large.
- If a puzzle says **Multiple solutions** or **Budget**, adjust the drawing, crop or threshold and verify again. Studio saves a new puzzle only after a unique solution is proven.
- The first open Studio tab holds the local save lock. Other tabs can export session data as a backup. Close the writer and reload another tab to save there. A browser without Web Locks can still export backups.
- After a crash, if the local save differs from the IndexedDB recovery copy, download your current backup first. Choose **Review recovery in Settings** to validate the copy before replacement, or **Keep current save** to discard the copy. Writes still in flight at termination may be lost.
- If a backup is rejected, the existing save is preserved. If Studio says the data requires a newer version, use **Download backup** to copy the original and continue in that version.
- On a phone, check scroll and drawing in both orientations, long press with touch drawing off, file import and export, QR image import, and restoring a backup after reopening the browser. Test all of these directly in Android Chrome and iOS Safari before claiming device support.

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
node scripts/test-logic-oracle.mjs
node scripts/test-studio-files.mjs
node scripts/test-studio-files.mjs --review
node scripts/test-studio-files.mjs --logic
node scripts/test-studio-files.mjs --crash
node scripts/test-studio-files.mjs --crash --play
~~~

The browser regressions use disposable profiles and Edge on Windows. Set MOONPICROSS_EDGE to a Chromium executable for another browser. The crash tests terminate only their own browser process and reopen its profile.

For an offline source build, open studio/index.html after building. To create a local Studio ZIP and SHA256 manifest, run `python scripts/reconcile-release.py studio _build/studio-preview` with an unused destination. Run `node scripts/test-studio.mjs --survey` to include a fixed-seed sample of solve times, search nodes and generation outcomes. The core is in core/, the JavaScript boundary is in webapi/, and the static site is in studio/. [GitHub CI](https://github.com/jojochensmart-lab/moonpicross/actions/workflows/ci.yml) includes Windows Native as well as JS and Wasm GC.

Studio creates and imports boards up to 30×30, and the seeded generator accepts 5–20 rows and columns. A Budget result leaves the solution count unresolved. Generation can exhaust its attempt limit. Browser storage belongs to the current profile and page location.

[API](docs/API.md) · [Architecture](docs/ARCHITECTURE.md) · [Tests](docs/TESTING.md) · [Resource limits](docs/RESOURCE_LIMITS.md) · [Apache-2.0](LICENSE) · [Compliance](docs/OPEN_SOURCE_COMPLIANCE.md)
