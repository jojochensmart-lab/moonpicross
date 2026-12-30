///|
pub(all) enum Cell {
  Unknown
  Black
  White
} derive(Eq, Debug)

///|
pub(all) struct Grid {
  height : Int32
  width : Int32
  cells : Array[Cell]
} derive(Eq, Debug)

///|
pub type RowClue = Array[Int32]

///|
pub type ColumnClue = Array[Int32]

///|
pub(all) struct Puzzle {
  version : Int32
  rows : Array[RowClue]
  cols : Array[ColumnClue]
} derive(Eq, Debug, ToJson)

///|
pub(all) enum PuzzleError {
  InvalidDimensions
  InvalidClue
  IncompleteGrid
  InvalidFormat
  UnsupportedVersion
} derive(Eq, Debug)

///|
pub fn Puzzle::validate(self : Puzzle) -> Result[Unit, PuzzleError] {
  if self.version != 1 {
    return Err(UnsupportedVersion)
  }
  let h = self.rows.length()
  let w = self.cols.length()
  if h < 1 || w < 1 || h > 30 || w > 30 {
    return Err(InvalidDimensions)
  }
  for row in self.rows {
    if !valid_line(w, row) {
      return Err(InvalidClue)
    }
  }
  for col in self.cols {
    if !valid_line(h, col) {
      return Err(InvalidClue)
    }
  }
  Ok(())
}

///|
fn valid_line(n : Int32, clue : Array[Int32]) -> Bool {
  if clue.length() > (n + 1) / 2 {
    return false
  }
  let mut total = 0
  for k in clue {
    if k < 1 || k > n {
      return false
    }
    total += k
  }
  total + (clue.length() - 1).max(0) <= n
}

///|
pub fn Puzzle::from_grid(grid : Grid) -> Result[Puzzle, PuzzleError] {
  let { height, width, cells, } = grid
  if height < 1 ||
    width < 1 ||
    height > 30 ||
    width > 30 ||
    cells.length() != height * width {
    return Err(InvalidDimensions)
  }
  let bits = []
  for cell in cells {
    match cell {
      Black => bits.push(1)
      White => bits.push(0)
      Unknown => return Err(IncompleteGrid)
    }
  }
  let (rows, cols) = clues(bits, height, width)
  Ok({ version: 1, rows, cols, })
}

///|
pub fn Puzzle::from_json(source : String) -> Result[Puzzle, PuzzleError] {
  if source.length() > 32768 {
    return Err(InvalidFormat)
  }
  let value = @json.parse(
    source,
    max_nesting_depth=8,
    reject_duplicate_keys=true,
    preserve_number_repr=true,
  ) catch {
    _ => return Err(InvalidFormat)
  }
  decode_puzzle(value)
}

///|
fn decode_puzzle(value : Json) -> Result[Puzzle, PuzzleError] {
  guard value is Object(fields) &&
    fields.get("version") is Some(version) &&
    fields.get("rows") is Some(rows) &&
    fields.get("cols") is Some(cols) &&
    json_integer(version) else {
    return Err(InvalidFormat)
  }
  if !json_lines(rows) || !json_lines(cols) {
    return Err(InvalidClue)
  }
  let puzzle : Puzzle = {
    version: @json.from_json(version),
    rows: @json.from_json(rows),
    cols: @json.from_json(cols),
  } catch {
    _ => return Err(InvalidFormat)
  }
  for
    key, size in {
      "width": puzzle.cols.length(),
      "height": puzzle.rows.length(),
    } {
    if fields.get(key) is Some(dim) {
      guard dim is Number(n, ..) && json_integer(dim) && n == size.to_double() else {
        return Err(InvalidDimensions)
      }
    }
  }
  match puzzle.validate() {
    Ok(_) => Ok(puzzle)
    Err(e) => Err(e)
  }
}

///|
/// Decode a DOM, checking exact numbers when their source tokens survive.
/// A DOM can already have lost duplicate keys and precision. Use
/// Puzzle::from_json on the original text at every untrusted boundary.
pub impl @json.FromJson for Puzzle with fn from_json(value, path) {
  match decode_puzzle(value) {
    Ok(puzzle) => puzzle
    Err(_) => raise @json.JsonDecodeError((path, "Invalid puzzle or clue"))
  }
}

///|
pub fn Puzzle::solve(
  self : Puzzle,
  limits : Limits,
  trace~ : Int32 = 0,
) -> Result[SolveResult, PuzzleError] {
  match self.validate() {
    Ok(_) => Ok(solve(self.rows, self.cols, limits, trace~))
    Err(e) => Err(e)
  }
}

///|
pub(all) struct SolveStep {
  kind : String
  line : Int32
  candidates : Int32
  indices : Array[Int32]
  values : Array[Int32]
  depth : Int32
} derive(ToJson)

///|
pub type SolverStats = Metrics

///|
fn json_integer(value : Json) -> Bool {
  match value {
    Number(n, repr~) =>
      n >= -2147483648.0 &&
      n <= 2147483647.0 &&
      (repr is None || exact_integer_token(repr.unwrap())) &&
      n == n.to_int().to_double()
    _ => false
  }
}

///|
// JSON already checked the grammar. The exponent and trailing zeros must
// cancel all fractional places of a nonzero coefficient.
fn exact_integer_token(token : String) -> Bool {
  let mut fractional = false
  let mut exponent_part = false
  let mut negative_exponent = false
  let mut exponent = 0
  let mut places = 0
  let mut trailing_zeros = 0
  let mut nonzero = false
  for ch in token {
    match ch {
      'e' | 'E' => exponent_part = true
      '.' => fractional = true
      '-' => negative_exponent = exponent_part
      '+' => ()
      _ =>
        if exponent_part {
          exponent = (exponent * 10 + ch.to_int() - '0'.to_int()).min(65536)
        } else {
          if fractional {
            places += 1
          }
          if ch == '0' {
            trailing_zeros += 1
          } else {
            trailing_zeros = 0
            nonzero = true
          }
        }
    }
  }
  let power = if negative_exponent { -exponent } else { exponent }
  !nonzero || trailing_zeros + power >= places
}

///|
fn json_lines(value : Json) -> Bool {
  guard value is Array(lines) else { return false }
  for line in lines {
    guard line is Array(clues) else { return false }
    for clue in clues {
      if !json_integer(clue) {
        return false
      }
    }
  }
  true
}

///|
pub extend Cell with Eq::{not_equal, equal}

///|
pub extend Cell with @debug.Debug::{to_repr}

///|
pub extend Grid with Eq::{not_equal, equal}

///|
pub extend Grid with @debug.Debug::{to_repr}

///|
pub extend Puzzle with Eq::{not_equal, equal}

///|
pub extend Puzzle with @debug.Debug::{to_repr}

///|
pub extend Puzzle with ToJson::{to_json}

///|
pub extend PuzzleError with Eq::{not_equal, equal}

///|
pub extend PuzzleError with @debug.Debug::{to_repr}

///|
pub extend SolveStep with ToJson::{to_json}

///|
test "generic puzzle decoding rejects fractional clues" {
  for token in ["1.5", "1.00000000000000001"] {
    let source = "{\"version\":1,\"rows\":[[\{token}]],\"cols\":[[1]]}"
    let value = @json.parse(source, preserve_number_repr=true)
    let result : Result[Puzzle, @json.JsonDecodeError] = Ok(
      @json.from_json(value),
    ) catch {
      e => Err(e)
    }
    assert_true(result is Err(_))
  }
}

///|
test "DOM precision loss cannot authenticate the source" {
  let source = "{\"version\":1,\"rows\":[[1.00000000000000001]],\"cols\":[[1]]}"
  assert_true(Puzzle::from_json(source) is Err(_))
  let rounded = @json.parse(source, preserve_number_repr=false)
  let parsed : Puzzle = @json.from_json(rounded)
  assert_eq(parsed.rows, [[1]])
}
