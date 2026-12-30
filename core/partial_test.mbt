///|
test "conditional uniqueness, empty equivalence and incomplete evidence" {
  let a = [[1], [1]]
  let g : @core.Grid = {
    width: 2,
    height: 2,
    cells: [Unknown, Unknown, Unknown, Unknown],
  }
  let limits = @core.Limits::default()
  let original = @core.solve(a, a, limits, trace=40)
  let free = @core.solve_partial(a, a, g, limits, trace=40)
  assert_eq(free.status, Multiple)
  assert_eq(free.metrics.scans, original.metrics.scans)
  assert_eq(Json(free.steps), Json(original.steps))
  assert_true(@core.infer(a, a, g, limits) is NeedSearch)
  let tiny = { ..limits, nodes: 2, }
  let limited = @core.solve_partial(a, a, g, tiny)
  assert_true(limited.first is Some(_) && limited.status is Budget)
  assert_true(@core.infer(a, a, g, tiny) is Budget)
  g.cells[0] = Black
  assert_eq(@core.solve_partial(a, a, g, limits).status, Unique)
  assert_true(@core.infer(a, a, g, limits) is Forced(_))
  assert_true(g.cells[1] is Unknown)
  g.cells[1] = Black
  assert_eq(@core.solve_partial(a, a, g, limits).status, NoSolution)
  assert_true(@core.infer(a, a, g, limits) is Contradiction)
  assert_eq(
    @core.solve_partial(a, a, { ..g, width: 1, }, limits).status,
    Invalid,
  )
}
