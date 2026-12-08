"""Copy the Python engine into web/py/ and write manifest.json (run: py tools\build_web.py)."""
import ast
import hashlib
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "py"
MODULES = [
    "browser_entry.py", "gst_autodetect.py", "gst_builder.py", "gst_parsers.py",
    "gst_ext_parsers.py", "gst3b_builder.py", "gst_portal_rules.py", "gst_processor.py",
]


def local_imports(path):
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(a.name.split(".")[0] for a in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            names.add(node.module.split(".")[0])
    repo_mods = {p.stem for p in ROOT.glob("*.py")}
    return {n for n in names if n in repo_mods}


def main():
    included = []
    for name in MODULES:
        src = ROOT / name
        if not src.exists():
            print(f"WARNING: {name} not found at repo root - skipped (re-run once it exists).")
            continue
        included.append(name)
    allowed = {Path(n).stem for n in MODULES}
    problems = []
    for name in included:
        for dep in sorted(local_imports(ROOT / name) - allowed):
            problems.append(f"{name} imports repo module '{dep}' which is not in the web module list")
    if problems:
        print("ERROR: missing engine modules:\n  " + "\n  ".join(problems))
        sys.exit(1)

    if OUT.exists():
        for old in OUT.glob("*.py"):
            old.unlink()
    OUT.mkdir(parents=True, exist_ok=True)
    h = hashlib.sha256()
    for name in included:
        data = (ROOT / name).read_bytes()
        h.update(name.encode() + b"\0" + data)
        shutil.copyfile(ROOT / name, OUT / name)
        print(f"  copied {name} ({len(data):,} bytes)")
    version = h.hexdigest()[:12]
    (OUT / "manifest.json").write_text(
        json.dumps({"version": version, "files": included}, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote web/py/manifest.json  version={version}  files={len(included)}")


if __name__ == "__main__":
    main()
