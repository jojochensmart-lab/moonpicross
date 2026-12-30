"""Independent whole-line branching check of actual Studio generator outputs."""
import json, subprocess
from stability_audit import count_solutions
program = """
require('./studio/engine.js');
for(const [w,h] of [[5,7],[7,5],[10,12],[20,20]]) for(const mirror of [false,true])
 for(let seed=1;seed<=6;++seed) {
   const sample=()=>generate_rectangle(w,h,seed,45,"",mirror);
   const a=sample();
   if (a!==sample()) throw Error("seed drift");
   console.log(JSON.stringify([w,h,mirror,seed,JSON.parse(a)]));
 }
"""
results = subprocess.check_output(["node","-e",program],text=True).splitlines()
assert len(results)==48
ok = 0
for item in results:
    w,h,mirror,seed,answer=json.loads(item)
    if "error" in answer:
        assert answer["error"]=="AttemptLimit" and sum(answer["outcomes"].values())==24
        continue
    p=answer["puzzle"]
    rows,cols=(tuple(map(tuple,p[k])) for k in ("rows","cols"))
    assert len(rows)==h and len(cols)==w
    assert count_solutions(rows,cols)==1, item
    if mirror:
        assert cols==cols[::-1] and all(line==line[::-1] for line in rows)
    ok+=1
assert ok>0
print("Rectangle & mirror: independently proven",ok,"attempt limits",len(results)-ok)
