///|
extern "C" fn exit(code : Int32) = "exit"

///|
fn report_error(message : String, json : Bool, code : Int32) -> Unit {
  if json {
    println(Json::object({ "error": Json(message) }).stringify())
  } else {
    println("Error: " + message)
  }
  exit(code)
}

///|
/// Limit allocation before reading. Keep the original UTF-8 tokens all the
/// way to Puzzle::from_json (including duplicate keys and long decimals).
async fn read_source(path : String) -> String {
  let f = @fs.open(path, mode=ReadOnly)
  defer f.close()
  guard f.kind() is Regular else { fail("Expected a regular file") }
  let size = f.size()
  guard size <= 32768L && size >= 0L else { fail("File exceeds 32 KiB") }
  @utf8.decode(f.read_exactly(size.to_int()))
}

///|
async fn main {
  let args = @env.args()[1:].to_owned()
  let json = args.contains("--json")
  let rest = args.filter(s => s != "--json")
  let usage = "moonpicross validate|solve|unique|explain FILE [--json] or generate --size N --seed S [--json]"
  if args.length() - rest.length() > 1 {
    return report_error(usage, json, 2)
  }
  guard rest.length() > 0 else { return report_error(usage, json, 2) }
  let cmd = rest[0]
  let limits = @core.Limits::default()
  if cmd == "generate" {
    guard rest.length() == 5 && rest[1] == "--size" && rest[3] == "--seed" else {
      return report_error(usage, json, 2)
    }
    let size = @string.parse_int(rest[2], base=10) catch {
      _ => return report_error("Invalid size", json, 2)
    }
    let seed = @string.parse_uint(rest[4], base=10) catch {
      _ => return report_error("Invalid seed", json, 2)
    }
    match @core.generate(size, seed, 45, 24, limits) {
      Err(e) =>
        return report_error(
          @debug.to_string(e),
          json,
          if e is InvalidOptions {
            2
          } else {
            3
          },
        )
      Ok(g) => {
        let p : @core.Puzzle = { version: 1, rows: g.rows, cols: g.cols, }
        if json {
          // The result is also an importable puzzle.
          println(
            Json::object({
              "rows": Json(p.rows),
              "cols": Json(p.cols),
              "version": 1,
              "status": "Unique",
              "attempts": Json(g.attempts),
              "metrics": @core.difficulty(g.result).to_json(),
            }).stringify(),
          )
        } else {
          println(
            "Unique in \{g.attempts} attempts, nodes=\{g.result.metrics.nodes}",
          )
          println(p.to_json().stringify())
        }
        return
      }
    }
  }
  guard rest.length() == 2 &&
    ["validate", "solve", "unique", "explain"].contains(cmd) else {
    return report_error(usage, json, 2)
  }
  let source = read_source(rest[1]) catch {
    e => return report_error("Cannot read UTF-8 puzzle: \{e}", json, 2)
  }
  let p = match @core.Puzzle::from_json(source) {
    Err(e) => return report_error(@debug.to_string(e), json, 2)
    Ok(p) => p
  }
  if cmd == "validate" {
    if json {
      println(
        Json::object({ "status": "Valid", "puzzle": p.to_json() }).stringify(),
      )
    } else {
      println("Valid")
    }
    return
  }
  let r = @core.solve(
    p.rows,
    p.cols,
    limits,
    trace=if cmd == "explain" { 2000 } else { 0 },
  )
  let status = @debug.to_string(r.status)
  let metrics = @core.difficulty(r)
  if json {
    println(
      Json::object({
        "status": Json(status),
        "metrics": metrics.to_json(),
        "first": Json(r.first),
        "steps": Json(r.steps),
        "trace_truncated": Json(r.trace_truncated),
      }).stringify(),
    )
  } else {
    println(
      "\{status} nodes=\{metrics.nodes} scans=\{metrics.scans} backtracks=\{metrics.backtracks}",
    )
    if cmd != "unique" && r.first is Some(board) {
      let w = p.cols.length()
      for i in 0..<p.rows.length() {
        println(
          board[i * w:i * w + w]
          .to_owned()
          .map(x => if x == 1 { "#" } else { "." })
          .join(""),
        )
      }
    }
    for step in r.steps {
      println(step.to_json().stringify())
    }
    if r.trace_truncated {
      println("Trace truncated")
    }
  }
  if r.status is Budget {
    exit(3)
  }
  if cmd == "unique" && r.status != Unique {
    exit(1)
  }
}
