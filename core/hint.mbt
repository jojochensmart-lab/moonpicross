///|
/// A deduction includes every forced cell on the first productive root line.
/// Its masks all contain a black bit or all exclude a white bit. Branches
/// are never used as reasons, even if DFS eventually proves uniqueness.
pub(all) enum Hint {
  Forced(SolveStep)
  Contradiction
  NeedSearch
  Complete
  Budget
  Invalid
}

///|
/// Check consistency before suggesting a move. No witness is exposed.
pub fn infer(
  rows : Array[RowClue],
  cols : Array[ColumnClue],
  grid : Grid,
  limits : Limits,
) -> Hint {
  let answer = solve_partial(rows, cols, grid, limits, trace=1)
  match answer.status {
    Invalid => Invalid
    Budget => Budget
    NoSolution => Contradiction
    Unique | Multiple => {
      if answer.steps.length() > 0 {
        let first = answer.steps[0]
        if first.depth == 0 && (first.kind == "row" || first.kind == "column") {
          return Forced(first)
        }
      }
      if grid.cells.contains(Unknown) {
        NeedSearch
      } else {
        Complete
      }
    }
  }
}
