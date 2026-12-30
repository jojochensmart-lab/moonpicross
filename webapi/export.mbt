///|
fn error(message : String) -> String {
  Json::object({ "error": Json(message) }).stringify()
}

///|
fn puzzle_error(issue : @core.PuzzleError) -> String {
  match issue {
    InvalidClue =>
      error(
        "Invalid clue: clue values must be positive integers and fit the line.",
      )
    _ => error(@debug.to_string(issue))
  }
}

///|
pub fn solve_puzzle(source : String) -> String {
  analyze_puzzle(source, true)
}

///|
pub fn analyze_puzzle(source : String, trace : Bool) -> String {
  if source.length() > 32768 {
    return error("Puzzle file exceeds 32 KiB.")
  }
  match @core.Puzzle::from_json(source) {
    Err(e) => puzzle_error(e)
    Ok(puzzle) => {
      let limit = if trace { 1000 } else { 0 }
      let result = puzzle.solve(@core.Limits::default(), trace=limit).unwrap()
      Json::object({
        "puzzle": puzzle.to_json(),
        "status": Json(@debug.to_string(result.status)),
        "first": match result.first {
          Some(grid) => Json(grid)
          None => Json(([] : Array[Int32]))
        },
        "difficulty": @core.difficulty(result).to_json(),
        "steps": Json(result.steps),
        "trace_truncated": Json(result.trace_truncated),
      }).stringify()
    }
  }
}

///|
pub fn derive_puzzle(size : Int32, bits : String) -> String {
  if size > 15 {
    return error("Invalid grid dimensions.")
  }
  derive_grid(size, size, bits)
}

///|
pub fn derive_grid(width : Int32, height : Int32, bits : String) -> String {
  if width < 1 ||
    width > 30 ||
    height < 1 ||
    height > 30 ||
    bits.length() != width * height {
    return error("Invalid grid dimensions.")
  }
  let cells = []
  for ch in bits {
    match ch {
      '1' => cells.push(@core.Cell::Black)
      '0' => cells.push(@core.Cell::White)
      _ => return error("Expected binary cells.")
    }
  }
  match @core.Puzzle::from_grid({ height, width, cells, }) {
    Ok(puzzle) => puzzle.to_json().stringify()
    Err(e) => error(@debug.to_string(e))
  }
}

///|
pub fn generate_puzzle(size : Int32, seed : UInt32, target : String) -> String {
  generate_square(size, seed, target, 45)
}

///|
pub fn generate_square(
  size : Int32,
  seed : UInt32,
  target : String,
  density : Int32,
) -> String {
  generate_rectangle(size, size, seed, density, target, false)
}

///|
pub fn generate_rectangle(
  size : Int32,
  height : Int32,
  seed : UInt32,
  density : Int32,
  target : String,
  mirror : Bool,
) -> String {
  if size < 5 ||
    size > 20 ||
    height < 5 ||
    height > 20 ||
    density < 20 ||
    density > 75 {
    return error("Select a size from 5 to 20 and density from 20 to 75.")
  }
  let level = if target == "" { None } else { Some(target) }
  let outcomes : Map[String, Int32] = Map([])
  let config : @core.RectangleConfig = {
    width: size,
    height,
    seed,
    density,
    level,
    mirror,
    limits: @core.Limits::default(),
    attempts: 24,
    min_nodes: 1,
    max_nodes: 5000,
  }
  let result = config.run(observe=answer => {
    let status = @debug.to_string(answer.status)
    outcomes[status] = outcomes.get(status).unwrap_or(0) + 1
  })
  match result {
    Ok(g) => {
      let puzzle : @core.Puzzle = { version: 1, rows: g.rows, cols: g.cols, }
      Json::object({
        "puzzle": puzzle.to_json(),
        "attempts": Json(g.attempts),
        "closest": Json(
          mirror &&
          (g.grid.fold(init=0, fn(sum, v) { sum + v }) * 100 -
          density * size * height).abs() >
          3 * size * height,
        ),
        "difficulty": @core.difficulty(g.result).to_json(),
      }).stringify()
    }
    Err(AttemptLimit) =>
      Json::object({ "error": Json("AttemptLimit"), "outcomes": Json(outcomes) }).stringify()
    Err(e) => error(@debug.to_string(e))
  }
}

///|
pub fn validate_puzzle(source : String) -> String {
  match @core.Puzzle::from_json(source) {
    Ok(puzzle) => Json::object({ "puzzle": puzzle.to_json() }).stringify()
    Err(e) => puzzle_error(e)
  }
}

///|
/// Marks use ?, 0, 1 in row-major order. Do not deserialize numeric clues in JS.
pub fn partial_puzzle(source : String, marks : String, hint : Bool) -> String {
  guard @core.Puzzle::from_json(source) is Ok(p) else {
    return error("Invalid puzzle")
  }
  let width = p.cols.length()
  let height = p.rows.length()
  if marks.length() != width * height {
    return error("Invalid grid length")
  }
  let cells : Array[@core.Cell] = []
  for c in marks {
    match c {
      '?' => cells.push(Unknown)
      '0' => cells.push(White)
      '1' => cells.push(Black)
      _ => return error("Invalid cell")
    }
  }
  let g : @core.Grid = { width, height, cells, }
  let limits = @core.Limits::default()
  if hint {
    let status = match @core.infer(p.rows, p.cols, g, limits) {
      Forced(step) =>
        return Json::object({ "status": "Forced", "step": step.to_json() }).stringify()
      NeedSearch => "NeedSearch"
      Complete => "Complete"
      Contradiction => "Contradiction"
      Budget => "Budget"
      Invalid => "Invalid"
    }
    return Json::object({ "status": Json(status) }).stringify()
  }
  let r = @core.solve_partial(p.rows, p.cols, g, limits, trace=1000)
  Json::object({
    "scope": "partial",
    "status": Json(@debug.to_string(r.status)),
    "first": Json(r.first.unwrap_or([])),
    "steps": Json(r.steps),
    "trace_truncated": Json(r.trace_truncated),
    "difficulty": @core.difficulty(r).to_json(),
  }).stringify()
}
