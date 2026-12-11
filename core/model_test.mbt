///|
test "puzzle JSON round trips and refuses invalid input" {
  let puzzle : @core.Puzzle = { version: 1, rows: [[1]], cols: [[1]], }
  assert_eq(@core.Puzzle::from_json(puzzle.to_json().stringify()), Ok(puzzle))
  assert_eq(
    @core.Puzzle::from_json("{\"version\":2,\"rows\":[[]],\"cols\":[[]]}"),
    Err(@core.PuzzleError::UnsupportedVersion),
  )
  assert_eq(
    @core.Puzzle::from_json("{\"version\":1,\"rows\":[[2]],\"cols\":[[]]}"),
    Err(@core.PuzzleError::InvalidClue),
  )
  assert_eq(@core.Puzzle::from_json("{"), Err(@core.PuzzleError::InvalidFormat))
  assert_eq(
    @core.Puzzle::from_grid({ height: 1, width: 1, cells: [Unknown], }),
    Err(@core.PuzzleError::IncompleteGrid),
  )
}

///|
test "trace records forced moves and budgets partial traces" {
  let puzzle : @core.Puzzle = { version: 1, rows: [[1]], cols: [[1]], }
  let result = puzzle.solve(@core.Limits::default(), trace=10).unwrap()
  assert_eq(result.steps[0].kind, "row")
  assert_eq(result.steps[0].candidates, 1)
  assert_eq(result.steps[0].indices, [0])
  assert_eq(result.steps[0].values, [1])
  let limited = puzzle.solve(@core.Limits::default(), trace=1).unwrap()
  assert_eq(limited.steps.length(), 1)
  assert_true(limited.trace_truncated)
}

///|
test "fractional clue tokens cannot collapse to an integer" {
  for token in ["1.00000000000000001", "100000000000000001e-17"] {
    let source = "{\"version\":1,\"rows\":[[\{token}]],\"cols\":[[1]]}"
    assert_true(@core.Puzzle::from_json(source) is Err(_))
  }
}

///|
test "clue types and positions are checked before conversion" {
  for
    token in [
      "1.5", "2.7", "0.5", "-1.5", "0", "-1", "\"1\"", "null", "true", "2", "1e-1000",
    ] {
    for (row, col) in [(token, "1"), ("1", token), (token, token)] {
      let source = "{\"version\":1,\"rows\":[[\{row}]],\"cols\":[[\{col}]]}"
      assert_eq(
        @core.Puzzle::from_json(source),
        Err(@core.PuzzleError::InvalidClue),
      )
    }
  }
  for token in ["1", "1.0", "100e-2", "100000000000000000e-17"] {
    let source = "{\"version\":1,\"rows\":[[\{token}]],\"cols\":[[1]]}"
    assert_eq(@core.Puzzle::from_json(source).unwrap().rows, [[1]])
  }
  for line in ["1.5,1,1", "1,1.5,1", "1,1,1.5"] {
    let source = "{\"version\":1,\"rows\":[[\{line}]],\"cols\":[[1],[],[1],[],[1]]}"
    assert_eq(
      @core.Puzzle::from_json(source),
      Err(@core.PuzzleError::InvalidClue),
    )
    let col = "{\"version\":1,\"cols\":[[\{line}]],\"rows\":[[1],[],[1],[],[1]]}"
    assert_eq(@core.Puzzle::from_json(col), Err(@core.PuzzleError::InvalidClue))
  }
}
