"""Tests for browser_entry.run() using the synthetic June-2026 reports."""
import io
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "samples"))

import make_synthetic  # noqa: E402
import browser_entry  # noqa: E402


def load_files(folder: Path):
    return [(str(p.relative_to(folder.parent)).replace("\\", "/"), p.read_bytes())
            for p in sorted(folder.rglob("*")) if p.is_file()]


def strip_bytes(res):
    out = dict(res)
    out["downloads"] = [{k: v for k, v in d.items() if k != "data"} for d in res["downloads"]]
    return out


def test_full_run():
    folder = make_synthetic.make()
    res = browser_entry.run(load_files(folder), "")
    assert res["ok"] is True, res["error"]
    assert res["period"] == "062026"
    assert res["seller_gstin"] == "27AAPFU0939F1ZV"
    ids = {c["id"] for c in res["cards"]}
    assert {"full", "gstr3b"} <= ids, ids
    assert res["totals"]["tax"] > 0
    assert {"Amazon", "Flipkart", "Meesho"} <= {
        p["name"] for p in res["platforms"] if p["status"] in ("ok", "partial")}, res["platforms"]
    names = [d["filename"] for d in res["downloads"]]
    assert "b2cs_offline_tool_062026.csv" in names
    assert "consolidated_062026.xlsx" in names
    assert "gst_files_062026.zip" in names
    for d in res["downloads"]:
        assert d["data"] and isinstance(d["data"], bytes), d["filename"]
    for c in res["cards"]:
        assert c["filename"] in names
        json.loads(c["json_str"])
    z = next(d for d in res["downloads"] if d["filename"].endswith(".zip"))
    with zipfile.ZipFile(io.BytesIO(z["data"])) as zf:
        assert set(zf.namelist()) == {n for n in names if n != z["filename"]}
    json.dumps(strip_bytes(res))
    # passing an explicit period works too
    assert browser_entry.run(load_files(folder), "062026")["ok"]


def test_empty():
    res = browser_entry.run([], "")
    assert res["ok"] is False
    assert res["error"] == "No report files found. Pick the folder with your downloaded reports."
    assert res["cards"] == [] and res["downloads"] == [] and res["guidance"] == []
    json.dumps(res)


def test_unrecognised_only():
    res = browser_entry.run([("notes.csv", b"a,b\n1,2\n")], "")
    assert res["ok"] is False and res["error"]
    json.dumps(res)


if __name__ == "__main__":
    for t in (test_full_run, test_empty, test_unrecognised_only):
        t()
        print("PASS", t.__name__)
