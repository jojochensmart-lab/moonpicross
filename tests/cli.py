"""Execute Native CLI against real files and assert process exit statuses."""
from pathlib import Path
import json, subprocess
from tempfile import TemporaryDirectory
from stability_audit import count_solutions

directory = Path("_build/native/release/build/cmd/moonpicross")
binaries = [f for f in directory.glob("moonpicross*") if f.suffix in (".exe", ".out", "") and f.is_file()]
assert len(binaries)==1, list(directory.iterdir())
binary=binaries[0].resolve()
def run(*args, code=0, text=False):
    r=subprocess.run([binary,*args,*([] if text else ["--json"])],capture_output=True,timeout=30)
    assert r.returncode==code, (args,r.returncode,r.stderr[:500],r.stdout[:500])
    return r.stdout.decode() if text else json.loads(r.stdout)

with TemporaryDirectory() as temp:
    path=Path(temp)/"sample puzzle.json"
    generated=run("generate","--size","15","--seed","42")
    assert generated==run("generate","--size","15","--seed","42")
    assert count_solutions(*[tuple(map(tuple,generated[k])) for k in ("rows","cols")])==1
    path.write_text(json.dumps(generated),encoding="utf8")
    assert run("validate",path)["status"]=="Valid"
    assert run("solve",path)["status"]=="Unique"
    assert run("unique",path)["status"]=="Unique"
    assert run("explain",path)["steps"][-1]["kind"]=="finish"
    assert "nodes=" in run("solve",path,text=True)
    path.write_text('{"version":1,"rows":[[1],[1]],"cols":[[1],[1]]}',encoding="utf8")
    assert run("unique",path,code=1)["status"]=="Multiple"
    path.write_text('{"version":1,"rows":[[1]],"cols":[[]]}',encoding="utf8")
    assert run("unique",path,code=1)["status"]=="NoSolution"
    for raw in [b'\xff',b'x'*32769,b'{"version":1,"rows":[[1.00000000000000001]],"cols":[[1]]}',b'{"version":1,"rows":[[1.5]],"cols":[[1]]}']:
        path.write_bytes(raw)
        for cmd in ["validate","solve","unique","explain"]:
            assert run(cmd,path,code=2)["error"]
    assert run("generate","--size","31","--seed","42",code=2)["error"]
    assert run("validate",path.with_suffix(".absent"),code=2)["error"]
print("Native CLI: validate, solve, unique, explain, generate, strict inputs and statuses passed")
