# Changelog

## 1.0.1 — Studio and CLI / Mooncakes core 0.2.0

- Solve partially filled grids with conditional uniqueness. Explain hints by the first forced line, independently of the answer key.
- Generate rectangular and mirrored puzzles in MoonBit with bounded uniqueness proofs and node-range filters.
- Validate, solve, check uniqueness, explain and generate via the native moonpicross command.
- Upgrade from earlier builds and revalidate original puzzle files to catch previously rounded clues.


- Reject fractional clues before numeric conversion and reject conflicting explicit dimensions. Negative candidate limits now report invalid input.
- Prevent stale worker, touch and image actions from changing newer work. Refresh derived clues on undo and redo.
- Keep an independent recovery checkpoint for interrupted sessions. Reject completed boards in unfinished saves and preserve original text across unedited metadata fields.

- Reject duplicate fields and inexact numbers in saved libraries and share payloads. Verify every restored custom puzzle before applying a backup.
- Preserve public puzzle metadata across files and share codes. Show the certified board and proof count at the end of a solver trace.
- Protect the local save with one writer per browser storage area. Regenerate the MoonBit browser engine when building an offline ZIP.

- Replay the solver trace on the board, with cell highlights for constraint propagation, branch choices and backtracking.
- Show solver outcome counts when seeded generation reaches its attempt limit. Compare JS and Wasm GC results and seed outcomes in CI.

- Batch mouse and optional touch drawing into a single undo step.
- Add canvas transforms and draft copies, live clue refresh, library difficulty and tag filters, and detail averaging for image puzzles.
- Preserve newer saves and validate backups before replacing local data.

## 1.0.0 — Historical release

- Freeze the offline Studio with 40 built-in puzzles, 36 chapter levels, 12 achievements, the image workbench and a separate UTC daily challenge.
- Ship the core and Studio as separate v1.0.0 candidate ZIPs. The core package exposes the existing solver and puzzle JSON v1.
- Preserve Studio save and backup compatibility across data versions 1–4 and share compatibility across MP1 and MP2. Require a reload before a backup can replace data changed by another tab.
- Add offline installation and backup instructions.

## Historical pre-1.0 Studio 0.2.0 candidate

- **Solver.** Cache line analysis by the full black and white masks. Branch on cells incident to smaller surviving line domains. With the cache held constant, mean search nodes on 60 fixed 15×15 cases fell from 113.30 to 49.17 compared with first-unknown branching. The isolated 20×20 timing was roughly flat.
- **Limits and errors.** Add solve_bounded with a configurable depth ceiling. Existing APIs and JSON v1 remain compatible. Budget still marks an unfinished search even when a first witness exists. Validate clues before spending candidate budget and reject negative generation budgets as InvalidOptions.
- **Generation.** For boards at least 15×15, alternate structured retries with the original sampling from attempt nine. Keep the 24-attempt survey cap. On original seeds, 15×15 improved from 189/200 to 200/200 and 20×20 from 41/100 to 84/100. The Wasm GC release benchmark measured mean generation times per seed of 33.64 → 6.88 ms for 15×15 and 333.06 → 104.50 ms for 20×20.
- **Studio.** Add undo, redo, keyboard navigation, clue feedback and clearing marks. Import strictly decoded UTF-8 JSON without triggering solving. Export JSON v1 with disk download and re-import verified in Edge.

| Board | Original seed cohort | Independent new cohort |
|---|---:|---:|
| 5×5 | 200/200 | 200/200 |
| 10×10 | 200/200 | 200/200 |
| 15×15 | 200/200 | 197/200 |
| 20×20 | 84/100 | 168/200 |

All 1,449 successful witnesses per backend were replayed and checked by a separate Python solver. The Python Oracle agreed on 15,745 cases. Windows passed 18/18 each on Native, Wasm GC and JS, and Linux passed 18/18 each on Wasm GC and JS. Edge and extracted-package smoke tests passed. [Candidate CI](https://github.com/jojochensmart-lab/moonpicross/actions/runs/45604621651)

Studio creates boards from 5×5 to 15×15. Import supports larger boards, and 20×20 generation remains exploratory. Seeds reproduce within the same engine version and configuration. Search order, witnesses and solver-effort difficulty can change across versions. Difficulty has no human calibration. Edge file selection used DevTools. Manual use of the Windows system dialog remains unverified. Registry installation of 0.2.0 is a post-publication check.

## 0.1.0 — 2026-11-25

- Added a validated typed puzzle model and version 1 JSON import.
- Exposed bounded uniqueness checking, search metrics and optional step traces.
- Added deterministic generation with configurable limits and difficulty filtering.
- Built an offline browser studio for play, editing, analysis and puzzle exchange.
- Added independent exhaustive checks, runnable examples, local archive verification and a GitHub Actions workflow.

- Published the core on Mooncakes and verified Windows Native CI, GitHub Pages and the offline release ZIP.
