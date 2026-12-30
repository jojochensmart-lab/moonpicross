///|
test "rectangle sampling is deterministic, bounded and unique" {
  let options : @core.RectangleConfig = {
    width: 7,
    height: 5,
    seed: 42U,
    density: 45,
    attempts: 24,
    limits: @core.Limits::default(),
    level: None,
    mirror: true,
    min_nodes: 1,
    max_nodes: 5000,
  }
  let p = options.run().unwrap()
  assert_eq(p.grid, options.run().unwrap().grid)
  assert_eq(p.rows.length(), 5)
  assert_eq(p.cols.length(), 7)
  for i in 0..<35 {
    assert_eq(p.grid[i], p.grid[i / 7 * 7 + 6 - i % 7])
  }
  let low = { ..options, limits: { ..options.limits, nodes: 0, }, }
  assert_true(low.run() is Err(AttemptLimit))
  let hard = { ..options, min_nodes: 5001, }
  assert_true(hard.run() is Err(InvalidOptions))
  let square = { ..options, height: 7, mirror: false, }
  assert_eq(
    square.run().unwrap().grid,
    @core.generate(7, 42U, 45, 24, options.limits).unwrap().grid,
  )
}
