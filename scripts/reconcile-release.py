"""Seal hosted release artifacts and reconcile them against a local frozen ZIP."""
import argparse
import base64
import json
from importlib.util import module_from_spec, spec_from_file_location
import lzma
import os
from pathlib import Path
import platform
import re
import struct
import subprocess
import sys
import tempfile
from zipfile import ZipFile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from release_zip import canonicalize, compare, normalized, read_zip, sha


def release_tools():
    spec = spec_from_file_location("release_evidence", ROOT / "scripts/release-evidence.py")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return set(module.SCRIPTS)


def checkout_sha():
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()


def digest(path):
    return sha(path.read_bytes())


def checksums(folder, names):
    return "".join(f"{digest(folder/name)}  {name}\n" for name in sorted(names))


def member_manifest(path):
    contents, attrs, _ = read_zip(path)
    return {"name": path.name, "sha256": digest(path), "count": len(contents), "members": [
        {"path": n, "sha256": sha(data), "size": len(data), "normalized_sha256": sha(normalized(n,data))}
        for n, data in sorted(contents.items())]}


def validate_core(path):
    members, _, _ = read_zip(path)
    required = {"moon.mod", "README.md", "LICENSE", "core/solver.mbt",
                *(f"examples/{n}/main.mbt" for n in ("solve", "unique", "generate"))}
    if not required <= members.keys():
        raise ValueError(f"Missing required members in {path.name}")
    for name, data in members.items():
        text = data.decode("utf-8-sig")
        allowed = (name in {"README.md","LICENSE","moon.mod","CHANGELOG.md","CONTRIBUTING.md"}
                   or (name.split("/")[0] in {"core","demo","docs","examples","tests"}
                       and Path(name).suffix in {".md",".mbt",".pkg",".py"}))
        if not allowed:
            raise ValueError(f"Unexpected core member {name}")
        if name != "tests/package_smoke.py":
            scrubbed = re.sub(r"\b(?:[a-f0-9]{40}|[a-f0-9]{64})\b", "", text, flags=re.I)
            if re.search(r"(?i)(?<![\w/])[A-Z]:[/\\]|/(?:Users|home|tmp)/[\w.-]+/|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----", text) or re.search(r"(?<!\d)1[3-9]\d{9}(?!\d)", scrubbed):
                raise ValueError(f"Sensitive pattern in {name}")
    manifest = members["moon.mod"].decode("utf-8-sig")
    for key,value in {"name":"jojochensmart-lab/moonpicross", "version":"1.0.1", "license":"Apache-2.0",
                      "repository":"https://github.com/jojochensmart-lab/moonpicross"}.items():
        if not re.search(r'^'+key+r'\s*=\s*"'+re.escape(value)+r'"\s*$',manifest,re.M):
            raise ValueError(f"Unexpected module metadata: {key}")
    if "Apache License" not in members["LICENSE"].decode("utf-8"):
        raise ValueError("Unexpected LICENSE")
    return members


def seal(folder, label):
    prefix = f"{label}-v101-"
    old = folder/(prefix+"core-manifest.json")
    manifest = json.loads(old.read_text(encoding="utf-8"))
    for kind in ("release","source"):
        path = folder/f"{prefix}{kind}.zip"
        validate_core(path)
        if member_manifest(path) != manifest["archives"][kind]:
            raise ValueError(f"Mismatch before upload: {path.name}")
    manifest["tests"] = ["moon check (Wasm GC)", "Wasm GC", "JS", "three examples",
                         "Moon original and normalized archive consumer (JS and Wasm GC)"]
    if label == "windows":
        manifest["tests"].append("Windows Native build and tests")
    else:
        manifest["tests"] += ["Python Oracle", "generation survey"]
    (folder/"manifest.json").write_text(json.dumps(manifest,indent=2)+"\n",encoding="utf-8")
    old.unlink()
    names = [f"{prefix}{kind}.zip" for kind in ("release","source")] + ["manifest.json"]
    (folder/"SHA256SUMS").write_text(checksums(folder,names),encoding="utf-8")


def verify(folder, label):
    prefix = f"{label}-v101-"
    names = [f"{prefix}{kind}.zip" for kind in ("release","source")] + ["manifest.json"]
    if {p.name for p in folder.iterdir()} != {*names, "SHA256SUMS"}:
        raise ValueError(f"Missing or unexpected artifact files in {label}")
    if (folder/"SHA256SUMS").read_text(encoding="utf-8") != checksums(folder,names):
        raise ValueError(f"SHA256SUMS mismatch in {label}")
    meta=json.loads((folder/"manifest.json").read_text(encoding="utf-8"))
    if meta["label"] != label or not meta.get("tests"):
        raise ValueError(f"Unexpected provenance in {label}")
    expected = checkout_sha()
    if expected != os.environ.get("GITHUB_SHA", expected) or set(meta["scripts"]) != release_tools():
        raise ValueError(f"Unexpected checkout or tracked tool inventory in {label}")
    if meta["commit"] != expected:
        raise ValueError(f"Checkout SHA mismatch in {label}")
    for path, expected_hash in meta["scripts"].items():
        if sha(subprocess.check_output(["git","show",f"HEAD:{path}"],cwd=ROOT)) != expected_hash:
            raise ValueError(f"Git tool hash mismatch in {label}")
    for kind in ("release","source"):
        file=folder/f"{prefix}{kind}.zip"
        validate_core(file)
        if member_manifest(file) != meta["archives"][kind]:
            raise ValueError(f"Member manifest mismatch: {file.name}")
    raw=folder/f"{prefix}release.zip"
    with tempfile.TemporaryDirectory() as scratch:
        rerun=Path(scratch)/"rebuilt.zip"
        canonicalize(raw,rerun)
        if digest(rerun) != meta["archives"]["source"]["sha256"]:
            raise ValueError(f"Canonical archive not reproduced in {label}")
    return meta


def compressed_hashes(path):
    """ZIP local header offsets delimit compressed member bytes independently of metadata."""
    contents = path.read_bytes()
    with ZipFile(path) as archive:
        result = {}
        for item in archive.infolist():
            offset = item.header_offset
            if contents[offset:offset+4] != b"PK\x03\x04":
                raise ValueError(f"Invalid ZIP local header: {item.filename}")
            name_len, extra_len = struct.unpack_from("<HH", contents, offset+26)
            start = offset+30+name_len+extra_len
            result[item.filename] = sha(contents[start:start+item.compress_size])
        return result


def detailed(left,right,root,key):
    pair=(root/key)
    pair.mkdir()
    for side,path in (("left",left),("right",right)):
        members, _, _ = read_zip(path)
        for name,data in members.items():
            file=pair/side/name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
    report=compare(left,right)
    raw_l,raw_r=compressed_hashes(left),compressed_hashes(right)
    for item in report["files"]:
        name=item["path"]
        if digest(pair/"left"/name) != item["left_sha256"] or digest(pair/"right"/name) != item["right_sha256"]:
            raise ValueError(f"Extracted member mismatch: {name}")
        item["left_size"] = (pair / "left" / name).stat().st_size
        item["right_size"] = (pair / "right" / name).stat().st_size
        item["left_compressed_sha256"]=raw_l[name]
        item["right_compressed_sha256"]=raw_r[name]
        item["cause"] = ("unexplained-content" if not item["equal_after_lf"] else
                         "lf-crlf" if not item["content_equal"] else
                         "compressed-representation" if raw_l[name] != raw_r[name] else
                         "zip-metadata" if item["metadata_differences"] else "same")
    return report


def decode_reference(args, dest):
    if args.reference:
        content = args.reference.read_bytes()
    else:
        payload = os.environ["REFERENCE_B64"]
        if len(payload) > 64500:
            raise ValueError("Reference input exceeds validation limit")
        dec=lzma.LZMADecompressor(memlimit=64*1024*1024)
        content=dec.decompress(base64.b64decode(payload,validate=True),max_length=16*1024*1024)
        if not dec.eof or dec.unused_data or sha(content) != os.environ["REFERENCE_SHA256"].lower():
            raise ValueError("Local reference stream or SHA256 invalid")
    dest.write_bytes(content)
    validate_core(dest)


def audit(args):
    args.out.mkdir(parents=True,exist_ok=False)
    try:
        w,l=(verify(getattr(args,label), label) for label in ("windows","linux"))
        if w["commit"] != l["commit"] or w["scripts"] != l["scripts"] or w["moon"] != l["moon"]:
            raise ValueError("Runner commit, tool hashes or Moon version differ")
        reference=args.out/"local-reference.zip"
        with tempfile.TemporaryDirectory() as scratch:
            validated = Path(scratch) / reference.name
            decode_reference(args, validated)
            reference.write_bytes(validated.read_bytes())
        wr=args.windows/"windows-v101-release.zip"
        lr=args.linux/"linux-v101-release.zip"
        ws=args.windows/"windows-v101-source.zip"
        ls=args.linux/"linux-v101-source.zip"
        comparisons={}
        with tempfile.TemporaryDirectory() as scratch:
            for key,left,right in (("runner-original",wr,lr),("runner-canonical",ws,ls),
                                   ("windows-local",ws,reference),("linux-local",ls,reference),
                                   ("windows-original-local",wr,reference),
                                   ("linux-original-local",lr,reference)):
                comparisons[key]=detailed(left,right,Path(scratch),key)
        exact=digest(ws)==digest(ls)==digest(reference)
        explained=all(not p["left_only"] and not p["right_only"] and
                      all(f["cause"]!="unexplained-content" for f in p["files"])
                      for p in comparisons.values())
        result={"status":"pass" if exact and explained else "fail",
                "three_canonical_zip_bytes_equal":exact, "all_content_differences_explained":explained,
                "windows":w, "linux":l,"local":member_manifest(reference), "comparisons":comparisons}
    except Exception as error:
        result={"status":"fail", "error":str(error)}
    (args.out/"audit.json").write_text(json.dumps(result,indent=2)+"\n",encoding="utf-8")
    names = ["audit.json"]
    if (args.out / "local-reference.zip").is_file():
        names.append("local-reference.zip")
    manifest = {
        "commit": checkout_sha(),
        "moon": result.get("windows", {}).get("moon"),
        "environment": {"os": platform.system(), "arch": platform.machine(),
                        "runner_image": os.environ.get("ImageVersion"),
                        "python": platform.python_version()},
        "tests": {"reconciliation": result["status"]},
        "files": {name: digest(args.out / name) for name in names},
    }
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    (args.out / "SHA256SUMS").write_text(checksums(args.out, [*names, "manifest.json"]), encoding="utf-8")
    print(result["status"],result.get("error","cross-platform package reconciliation"))
    return 0 if result["status"]=="pass" else 1


def studio(folder):
    subprocess.run(["node", "scripts/build-studio.mjs"], cwd=ROOT, check=True)
    folder.mkdir(parents=True,exist_ok=False)
    with tempfile.TemporaryDirectory() as scratch:
        archive=Path(scratch)/"input.zip"
        with ZipFile(archive,"x") as output:
            for name in ("studio/index.html","studio/app.js","studio/catalog.js","studio/storage.js","studio/image.js","studio/journey.js","studio/share.js","studio/daily.js","studio/daily-puzzles.js","studio/qr-encode.js","studio/qr-decode.js","studio/LICENSE-jsQR.txt","studio/LICENSE-qrcode-generator.txt","studio/styles.css","studio/engine.js","LICENSE"):
                output.write(ROOT/name,name)
        canonicalize(archive,folder/"studio.zip")
    data={"commit":subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip(),
          "moon":subprocess.check_output(["moon","version"],cwd=ROOT,text=True).splitlines()[0],
          "os":platform.system(),"arch":platform.machine(),"runner_image":os.environ.get("ImageOS"),
          "build":"scripts/build-studio.mjs",
          "archive":member_manifest(folder/"studio.zip")}
    (folder/"manifest.json").write_text(json.dumps(data,indent=2)+"\n",encoding="utf-8")
    (folder/"SHA256SUMS").write_text(checksums(folder,["studio.zip","manifest.json"]),encoding="utf-8")


if __name__ == "__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    sub=cli.add_subparsers(dest="command",required=True)
    seal_cmd=sub.add_parser("seal")
    seal_cmd.add_argument("folder",type=Path)
    seal_cmd.add_argument("--label",choices=("linux","windows"),required=True)
    audit_cmd=sub.add_parser("audit")
    for name in ("windows","linux","out"):
        audit_cmd.add_argument("--"+name,type=Path,required=True)
    audit_cmd.add_argument("--reference",type=Path)
    encode_cmd=sub.add_parser("encode-reference")
    encode_cmd.add_argument("zip",type=Path)
    studio_cmd=sub.add_parser("studio")
    studio_cmd.add_argument("folder",type=Path)
    args=cli.parse_args()
    if args.command=="audit":
        sys.exit(audit(args))
    if args.command=="seal":
        seal(args.folder,args.label)
    elif args.command=="studio":
        studio(args.folder)
    else:
        validate_core(args.zip)
        data=args.zip.read_bytes()
        encoded=base64.b64encode(lzma.compress(data,preset=6)).decode("ascii")
        if len(encoded)>64500:
            cli.error("Reference too large for workflow dispatch")
        print(json.dumps({"reference_b64":encoded,"reference_sha256":sha(data)}))
