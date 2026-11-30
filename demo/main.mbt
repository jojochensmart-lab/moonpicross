///|
fn main {
  if @core_env.args().contains("stability") {
    run_stability()
    return
  }
  if @core_env.args().contains("parity") {
    run_parity()
    return
  }
  println("solve,size,case,status,nodes,backtracks,scans,us")
  for n in [5, 10, 15, 20] {
    for seed in 0..<60 {
      let mut state = (seed + 1).reinterpret_as_uint()
      let grid = Array::makei(n * n, _ => {
        state = state ^ (state << 13)
        state = state ^ (state >> 17)
        state = state ^ (state << 5)
        if state % 100U < 45U {
          1
        } else {
          0
        }
      })
      let (rows, cols) = @core.clues(grid, n, n)
      let start = @bench.monotonic_clock_start()
      let answer = @core.solve(rows, cols, @core.Limits::default())
      let elapsed = @bench.monotonic_clock_end(start)
      let m = answer.metrics
      println(
        "solve,\{n},\{seed},\{@debug.to_string(answer.status)},\{m.nodes},\{m.backtracks},\{m.scans},\{elapsed}",
      )
    }
  }
  run_generation_survey()
}

///|
fn run_parity() -> Unit {
  let limits = @core.Limits::default()
  let partial : @core.Limits = { candidates: 100, nodes: 2, scans: 10000, }
  let ties = [[1], [1]]
  let cases = [
    ("no solution", [[1]], [[]], limits, 256),
    (
      "unique with backtracking",
      [[], [1, 1, 1], [2, 1, 2], [7], [5], [3], [1], [1], [], []],
      [[], [3], [3], [3], [7], [3], [3], [3], [], []],
      limits,
      256,
    ),
    ("multiple", ties, ties, limits, 256),
    ("budget with witness", ties, ties, partial, 256),
    ("depth", ties, ties, limits, 0),
    ("invalid clue", [[0]], [[]], limits, 256),
    ("invalid size", [], [], limits, 256),
  ]
  for fill in [0, 1] {
    let hints = Array::makei(30, _ => if fill == 0 { [] } else { [30] })
    cases.push(("maximum board " + fill.to_string(), hints, hints, limits, 0))
  }
  for (name, rows, cols, limits, depth) in cases {
    let result = @core.solve_bounded(
      rows,
      cols,
      limits,
      trace=2000,
      max_depth=depth,
    )
    let metrics = result.metrics
    println(
      Json::object({
        "case": Json(name),
        "status": Json(@debug.to_string(result.status)),
        "first": Json(result.first),
        "patterns": Json(metrics.patterns),
        "largest": Json(metrics.largest),
        "rounds": Json(metrics.rounds),
        "nodes": Json(metrics.nodes),
        "backtracks": Json(metrics.backtracks),
        "scans": Json(metrics.scans),
        "forced_by_round": Json(metrics.forced_by_round),
        "steps": Json(result.steps),
        "trace_truncated": Json(result.trace_truncated),
      }).stringify(),
    )
  }
}
