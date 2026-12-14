"""Bridge between the browser (Pyodide worker) and the GST engine.

``run(files, period)`` mirrors web_app.py /process for uploaded files, but returns a
plain dict instead of rendering a template. ``period``: "" or "MMYYYY" for a monthly
return, "Q" or "QMMYYYY" (any month of the quarter) for a quarterly (QRMP) return. See docs/WEB-CONTRACT.md.
Everything except ``downloads[].data`` (bytes) is JSON-serialisable.
"""
from __future__ import annotations

import io
import math
import os
import tempfile
import zipfile
from dataclasses import asdict, is_dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any, Dict, List, Tuple

from gst_autodetect import scan_files
from gst_builder import build
from gst_parsers import GSTConsolidator
from gst_processor import csv_rows_for_export, write_csv_bytes

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
NO_FILES_MSG = "No report files found. Pick the folder with your downloaded reports."


def _clean(value: Any) -> Any:
    """Make a value JSON-safe: Decimal/NaN/inf -> float/None, dataclasses -> dict."""
    if is_dataclass(value) and not isinstance(value, type):
        value = asdict(value)
    if isinstance(value, dict):
        return {str(k): _clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_clean(v) for v in value]
    if isinstance(value, Decimal):
        value = float(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, (str, int, bool)) or value is None:
        return value
    item = getattr(value, "item", None)        # numpy scalar
    if callable(item):
        try:
            return _clean(item())
        except Exception:
            pass
    if hasattr(value, "isoformat"):            # date / datetime / Timestamp
        return value.isoformat()
    return str(value)


def _empty(error: str, period: str = "") -> Dict[str, Any]:
    return {
        "ok": False, "error": error, "period": period, "seller_gstin": "",
        "frequency": "quarterly" if period.upper().startswith("Q") else "monthly",
        "period_label": "", "months": [],
        "scan": {"source": "uploaded files", "entries": []},
        "guidance": [], "platforms": [],
        "totals": {"taxable": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0,
                   "cess": 0.0, "tax": 0.0},
        "cards": [], "downloads": [],
    }


def _excel_bytes(result: Any) -> bytes:
    fd, name = tempfile.mkstemp(suffix=".xlsx")
    os.close(fd)
    path = Path(name)
    try:
        GSTConsolidator.generate_excel(
            seller_gstin=result.seller_gstin,
            period=(result.period_label if result.frequency == "quarterly"
                    else result.period),
            csv_rows=result.csv_rows,
            stats=result.breakdown_stats,
            flipkart_records=result.records_by_platform["Flipkart"],
            amazon_records=result.records_by_platform["Amazon"],
            meesho_records=result.records_by_platform["Meesho"],
            excel_path=path,
        )
        return path.read_bytes()
    finally:
        try:
            path.unlink()
        except OSError:
            pass


def run(files: List[Tuple[str, bytes]], period: str = "") -> Dict[str, Any]:
    period = (period or "").strip()
    try:
        blobs = [(str(name), bytes(data)) for name, data in (files or [])]
        if not blobs:
            return _empty(NO_FILES_MSG, period)

        detected = scan_files(blobs)
        if not detected:
            return _empty(NO_FILES_MSG, period)
        result = build(detected, period)

        downloads: List[Dict[str, Any]] = []
        for card in result.cards:
            if not card.filename:      # on-screen table only (e.g. month-wise tax)
                continue
            downloads.append({
                "filename": card.filename, "label": card.title,
                "mime": "application/json",
                "data": card.json_str.encode("utf-8"),
            })
        tag = result.file_tag or result.period
        csv_name = f"b2cs_offline_tool_{tag}.csv"
        downloads.append({
            "filename": csv_name, "label": "B2CS CSV (offline tool)",
            "mime": "text/csv",
            "data": write_csv_bytes(csv_rows_for_export(result.csv_rows)),
        })
        downloads.append({
            "filename": f"consolidated_{tag}.xlsx",
            "label": "Excel workbook (reconciliation)", "mime": XLSX_MIME,
            "data": _excel_bytes(result),
        })
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for d in downloads:
                zf.writestr(d["filename"], d["data"])
        downloads.append({
            "filename": f"gst_files_{tag}.zip", "label": "All files (zip)",
            "mime": "application/zip", "data": buf.getvalue(),
        })

        return {
            "ok": True, "error": None,
            "period": result.period,
            "frequency": result.frequency,
            "period_label": result.period_label,
            "months": list(result.months),
            "seller_gstin": result.seller_gstin,
            "scan": {"source": "uploaded files",
                     "entries": _clean(result.scan_entries)},
            "guidance": _clean(result.guidance),
            "platforms": _clean(result.platforms),
            "totals": _clean(result.totals),
            "cards": _clean(result.cards),
            "downloads": downloads,
        }
    except ValueError as exc:
        return _empty(str(exc), period)
    except Exception as exc:  # safety net: never crash the worker
        return _empty(f"Processing failed: {exc}", period)
