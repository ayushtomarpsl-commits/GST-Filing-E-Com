"""Tests for quarterly (QRMP) returns using the synthetic Apr-Jun 2026 reports.

Run:  py test_quarterly.py
"""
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
from gst_builder import parse_requested_period, quarter_label  # noqa: E402


def files_of(folder: Path, skip=()):
    return [(p.name, p.read_bytes()) for p in sorted(folder.iterdir())
            if p.is_file() and p.name not in skip]


def month_run():
    return browser_entry.run(files_of(make_synthetic.make()), "062026")


def titles(res):
    return [g["title"] for g in res["guidance"]]


def test_period_parsing():
    assert parse_requested_period("") == (False, "")
    assert parse_requested_period("062026") == (False, "062026")
    assert parse_requested_period("Q") == (True, "")
    assert parse_requested_period("Q042026") == (True, "062026")   # any month -> quarter end
    assert parse_requested_period("q 112026") == (True, "122026")
    assert parse_requested_period("Q022027") == (True, "032027")
    assert quarter_label("062026") == "Apr–Jun 2026 (Q1 FY 2026-27)"
    assert quarter_label("032027") == "Jan–Mar 2027 (Q4 FY 2026-27)"
    for bad in ("Q132026", "Q2026", "13 2026"):
        try:
            parse_requested_period(bad)
        except ValueError:
            continue
        raise AssertionError(f"{bad!r} should be rejected")


def test_full_quarter():
    folder = make_synthetic.make_quarter()
    res = browser_entry.run(files_of(folder), "Q")          # auto-detect the quarter
    assert res["ok"] is True, res["error"]
    assert res["frequency"] == "quarterly"
    assert res["period"] == "062026"                        # JSON return period = last month
    assert res["months"] == ["042026", "052026", "062026"]
    assert res["period_label"].startswith("Apr–Jun 2026")
    cards = {c["id"]: c for c in res["cards"]}
    full = json.loads(cards["full"]["json_str"])
    p3b = json.loads(cards["gstr3b"]["json_str"])
    assert full["fp"] == "062026" and p3b["ret_period"] == "062026"

    # The quarter is exactly three synthetic months (each month = the June sample).
    one = month_run()
    m_full = json.loads({c["id"]: c for c in one["cards"]}["full"]["json_str"])
    m_3b = json.loads({c["id"]: c for c in one["cards"]}["gstr3b"]["json_str"])
    for k in ("txval", "iamt", "camt", "samt"):
        assert abs(p3b["sup_details"]["osup_det"][k]
                   - 3 * m_3b["sup_details"]["osup_det"][k]) < 0.05, k
    assert abs(sum(r["txval"] for r in full["b2cs"])
               - 3 * sum(r["txval"] for r in m_full["b2cs"])) < 0.05

    # Invoice series continue across months -> one row per series.
    docs = [d for det in full["doc_issue"]["doc_det"] for d in det["docs"]]
    amz = [d for d in docs if d["from"].startswith("AMZ26-")]
    assert len(amz) == 1 and amz[0]["from"] == "AMZ26-00001" and amz[0]["to"] == "AMZ26-00018"
    assert amz[0]["totnum"] == 18

    # Month-wise tax table adds up to the 3B output tax and has no download.
    months = cards["months"]
    assert [r[0] for r in months["rows"]] == ["Apr 2026", "May 2026", "Jun 2026", "Quarter total"]
    det = p3b["sup_details"]["osup_det"]
    assert abs(months["rows"][-1][-1] - (det["iamt"] + det["camt"] + det["samt"] + det["csamt"])) < 0.05
    names = [d["filename"] for d in res["downloads"]]
    assert "gstr1_full_Apr-Jun-2026.json" in names and "gstr3b_Apr-Jun-2026.json" in names
    assert "gst_files_Apr-Jun-2026.zip" in names and "" not in names
    z = next(d for d in res["downloads"] if d["filename"].endswith(".zip"))
    with zipfile.ZipFile(io.BytesIO(z["data"])) as zf:
        assert set(zf.namelist()) == {n for n in names if n != z["filename"]}
    # Same note for all three months is shown once.
    meesho = [t for t in titles(res) if "Meesho: invoice series missing" in t]
    assert meesho == ["All 3 months · Meesho: invoice series missing (Table 13)"], meesho
    assert any(t.startswith("Quarterly return (QRMP)") for t in titles(res))
    # Explicit quarter (any month of it) gives the same return.
    res2 = browser_entry.run(files_of(folder), "Q052026")
    assert res2["ok"] and json.loads({c["id"]: c for c in res2["cards"]}["full"]["json_str"]) == full


def test_missing_month_is_loud():
    folder = make_synthetic.make_quarter()
    res = browser_entry.run(files_of(folder, skip={"amazon_MTR_B2C_May-2026.csv"}), "Q062026")
    assert res["ok"] is True, res["error"]
    amazon = next(p for p in res["platforms"] if p["name"] == "Amazon")
    assert amazon["status"] == "partial", amazon
    assert "Amazon: no report for May 2026" in titles(res), titles(res)


def test_wrong_period_files_excluded():
    folder = make_synthetic.make_quarter()
    extra = [
        # A July report does not belong to Apr-Jun -> excluded.
        ("amazon_MTR_B2C_July-2026.csv", make_synthetic.amazon_mtr(7, 100)),
        # A monthly GSTR-2B for April would double-count ITC -> excluded.
        ("GSTR2B_042026.json", make_synthetic.gstr2b().replace(b'"062026"', b'"042026"')),
    ]
    res = browser_entry.run(files_of(folder) + extra, "Q062026")
    assert res["ok"] is True, res["error"]
    scan = {e["name"]: e for e in res["scan"]["entries"]}
    assert scan["amazon_MTR_B2C_July-2026.csv"]["status"] == "error"
    assert "Apr–Jun 2026" in scan["amazon_MTR_B2C_July-2026.csv"]["message"]
    assert scan["GSTR2B_042026.json"]["status"] == "error"
    assert "counted twice" in scan["GSTR2B_042026.json"]["message"]
    assert scan["GSTR2B_062026.json"]["status"] == "ok"


def test_monthly_unchanged():
    res = month_run()
    assert res["ok"] and res["frequency"] == "monthly" and res["months"] == ["062026"]
    assert "months" not in {c["id"] for c in res["cards"]}
    assert "gstr1_full_062026.json" in [d["filename"] for d in res["downloads"]]
    # A monthly run ignores files from other months (unchanged behaviour).
    extra = [("amazon_MTR_B2C_May-2026.csv", make_synthetic.amazon_mtr(5, 6))]
    res2 = browser_entry.run(files_of(make_synthetic.make()) + extra, "062026")
    scan = {e["name"]: e for e in res2["scan"]["entries"]}
    assert scan["amazon_MTR_B2C_May-2026.csv"]["status"] == "error"


if __name__ == "__main__":
    tests = (test_period_parsing, test_full_quarter, test_missing_month_is_loud,
             test_wrong_period_files_excluded, test_monthly_unchanged)
    for t in tests:
        t()
        print("PASS", t.__name__)
