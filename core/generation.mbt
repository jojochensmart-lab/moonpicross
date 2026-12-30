///|
pub(all) struct Generated {
  rows : Array[Array[Int32]]
  cols : Array[Array[Int32]]
  grid : Array[Int32]
  attempts : Int32
  result : SolveResult
}

///|
pub(all) enum GenerationError {
  InvalidOptions
  AttemptLimit
  Invariant
} derive(Debug, Eq)

///|
/// Compatible square sampler. The plain square seed stream is unchanged.
pub fn generate(
  n : Int32,
  seed : UInt32,
  density : Int32,
  max_attempts : Int32,
  limits : Limits,
  target~ : String? = None,
  observe~ : (SolveResult) -> Unit = _ => (),
) -> Result[Generated, GenerationError] {
  let options : RectangleConfig = {
    width: n,
    height: n,
    seed,
    density,
    attempts: max_attempts,
    limits,
    level: target,
    mirror: false,
    min_nodes: 1,
    max_nodes: 5000,
  }
  options.run(observe~)
}

///|
/// Width/height 1..30, density 0..100, attempts 1..1000. Difficulty is
/// the inclusive DFS node interval plus an optional exact complexity label.
/// Mirror reflects across the vertical axis. Each attempt has its own limits.
pub(all) struct RectangleConfig {
  width : Int32
  height : Int32
  seed : UInt32
  density : Int32
  attempts : Int32
  limits : Limits
  level : String?
  mirror : Bool
  min_nodes : Int32
  max_nodes : Int32
}

///|
/// Accept only a proven unique witness. In mirror mode keep the closest
/// verified fill if no acceptable candidate is within three percentage points.
pub fn RectangleConfig::run(
  self : RectangleConfig,
  observe~ : (SolveResult) -> Unit = _ => (),
) -> Result[Generated, GenerationError] {
  let {
    width: n,
    height: h,
    seed,
    density,
    attempts: max_attempts,
    limits,
    level: target,
    mirror,
    min_nodes,
    max_nodes,
  } = self
  if h < 1 || h > 30 || min_nodes < 1 || max_nodes < min_nodes {
    return Err(InvalidOptions)
  }
  if target is Some(level) &&
    level != "Easy" &&
    level != "Normal" &&
    level != "Hard" &&
    level != "Expert" {
    return Err(InvalidOptions)
  }
  if n < 1 ||
    n > 30 ||
    density < 0 ||
    density > 100 ||
    max_attempts < 1 ||
    max_attempts > 1000 ||
    limits.candidates < 0 ||
    limits.nodes < 0 ||
    limits.scans < 0 {
    return Err(InvalidOptions)
  }
  let mut state = if seed == 0U { 1U } else { seed }
  let mut best : Generated? = None
  let mut distance = 101 * 900
  for attempt in 1..<=max_attempts {
    let grid = Array::make(n * h, 0)
    let structured = !mirror &&
      h == n &&
      n >= 15 &&
      attempt >= 9 &&
      attempt % 2 == 1
    let vertical = attempt % 4 == 1
    for i in 0..<(n * h) {
      let x = i % n
      if mirror && x >= (n + 1) / 2 {
        grid[i] = grid[i - x + n - 1 - x]
        continue
      }
      state = state ^ (state << 13)
      state = state ^ (state >> 17)
      state = state ^ (state << 5)
      let mut threshold = density
      if structured && density > 0 && density < 100 {
        let neighbor = if vertical {
          if i >= n {
            i - n
          } else {
            -1
          }
        } else if i % n > 0 {
          i - 1
        } else {
          -1
        }
        if neighbor >= 0 {
          // Give runs a chance to form while keeping the configured density
          // close to the expected marginal probability along the line.
          threshold = if grid[neighbor] == 1 {
            density + (100 - density) / 2
          } else {
            (density + 1) / 2
          }
        }
      }
      if state % 100U < threshold.reinterpret_as_uint() {
        grid[i] = 1
      }
    }
    let (rows, cols) = clues(grid, h, n)
    let result = solve(rows, cols, limits)
    observe(result)
    match result.status {
      Unique if result.metrics.nodes >= min_nodes &&
        result.metrics.nodes <= max_nodes &&
        (target is None || target == Some(difficulty(result).level)) => {
        let accepted : Generated = {
          rows,
          cols,
          grid,
          attempts: attempt,
          result,
        }
        if !mirror {
          return Ok(accepted)
        }
        let gap = (grid.fold(init=0, fn(sum, v) { sum + v }) * 100 -
        density * n * h).abs()
        if gap <= 3 * n * h {
          return Ok(accepted)
        }
        if gap < distance {
          distance = gap
          best = Some({ ..accepted, attempts: max_attempts, })
        }
      }
      Invalid => return Err(Invariant)
      _ => ()
    }
  }
  match best {
    Some(candidate) => Ok(candidate)
    None => Err(AttemptLimit)
  }
}

///|
pub extend GenerationError with @debug.Debug::{to_repr}

///|
pub extend GenerationError with Eq::{not_equal, equal}
