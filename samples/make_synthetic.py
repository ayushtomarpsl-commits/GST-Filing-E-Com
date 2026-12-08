r"""Create a synthetic month (June 2026) of FAKE e-commerce reports.

No real data: seller GSTIN, invoice numbers and amounts are invented. Output goes to
samples/synthetic/ and is recognised by gst_autodetect and processed by gst_builder.

Run:  py samples\make_synthetic.py
"""
from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import pandas as pd

SELLER = "27AAPFU0939F1ZV"          # fake, Maharashtra
OUT = Path(__file__).resolve().parent / "synthetic"

# (state, rate %, taxable value) - a few states and rates
SALES = [
    ("Maharashtra", 5, 1000.00), ("Karnataka", 12, 2500.00), ("Delhi", 18, 4200.00),
    ("Gujarat", 18, 1800.00), ("Maharashtra", 18, 3000.00), ("Tamil Nadu", 5, 900.00),
]


def _tax_split(state: str, rate: float, txval: float):
    tax = round(txval * rate / 100.0, 2)
    if state == "Maharashtra":
        return 0.0, round(tax / 2, 2), round(tax - round(tax / 2, 2), 2)
    return tax, 0.0, 0.0


def amazon_mtr() -> bytes:
    rows = []
    for i, (state, rate, tv) in enumerate(SALES, start=1):
        ig, cg, sg = _tax_split(state, rate, tv)
        intra = state == "Maharashtra"
        rows.append({
            "Seller Gstin": SELLER, "Invoice Number": f"AMZ26-{i:05d}",
            "Invoice Date": f"2026-06-{i + 2:02d}", "Transaction Type": "Shipment",
            "Order Id": f"402-000000{i}-1000001", "Quantity": 1,
            "Ship To State": state.upper(), "Bill From State": "MAHARASHTRA",
            "Hsn/sac": "61091000", "Tax Exclusive Gross": tv,
            "Igst Rate": 0.0 if intra else rate / 100, "Cgst Rate": rate / 200 if intra else 0.0,
            "Sgst Rate": rate / 200 if intra else 0.0,
            "Igst Tax": ig, "Cgst Tax": cg, "Sgst Tax": sg, "Compensatory Cess Tax": 0.0,
        })
    # one refund of the second sale (negative values, same invoice number)
    r = dict(rows[1])
    r.update({"Transaction Type": "Refund", "Tax Exclusive Gross": -500.0,
              "Igst Tax": -60.0, "Quantity": 1})
    rows.append(r)
    return pd.DataFrame(rows).to_csv(index=False).encode("utf-8")


def flipkart_sales() -> bytes:
    sr_rows = []
    for i, (state, rate, tv) in enumerate(SALES[:5], start=1):
        ig, cg, sg = _tax_split(state, rate, tv)
        intra = state == "Maharashtra"
        sr_rows.append({
            "Seller GSTIN": SELLER, "Event Type": "Sale", "Order ID": f"OD11000000{i:03d}",
            "Buyer Invoice ID": f"FKMH26{i:06d}", "Buyer Invoice Date": f"2026-06-{i + 5:02d}",
            "HSN Code": "62034200", "Item Quantity": 1,
            "Final Invoice Amount (Price after discount+Shipping Charges)": round(tv + ig + cg + sg, 2),
            "Taxable Value (Final Invoice Amount -Taxes)": tv,
            "IGST Rate": 0.0 if intra else rate, "CGST Rate": rate / 2 if intra else 0.0,
            "SGST Rate (or UTGST as applicable)": rate / 2 if intra else 0.0,
            "IGST Amount": ig, "CGST Amount": cg, "SGST Amount (Or UTGST as applicable)": sg,
            "Customer's Delivery State": state,
        })
    ret = dict(sr_rows[2])
    ret.update({"Event Type": "Return", "Buyer Invoice ID": "FKMH26900001",
                "Taxable Value (Final Invoice Amount -Taxes)": -1000.0, "IGST Amount": -180.0,
                "Item Quantity": 1,
                "Final Invoice Amount (Price after discount+Shipping Charges)": -1180.0})
    sr_rows.append(ret)
    cb_rows = [{
        "Order ID": "OD11000000002", "Document Type": "Credit Note",
        "Credit Note ID/ Debit Note ID": "FKCN26000001", "Customer's Delivery State": "Karnataka",
        "IGST Rate": 12, "CGST Rate": 0.0, "SGST Rate (or UTGST as applicable)": 0.0,
        "Taxable Value": 100.0, "IGST Amount": 12.0, "CGST Amount": 0.0,
        "SGST Amount (Or UTGST as applicable)": 0.0,
    }]
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as xw:
        pd.DataFrame(sr_rows).to_excel(xw, sheet_name="Sales Report", index=False)
        pd.DataFrame(cb_rows).to_excel(xw, sheet_name="Cash Back Report", index=False)
    return buf.getvalue()


def _meesho_df(sign: int, sub_prefix: str) -> pd.DataFrame:
    rows = []
    data = [("Uttar Pradesh", 5, 800.0), ("Maharashtra", 5, 600.0), ("Rajasthan", 12, 1500.0),
            ("West Bengal", 5, 700.0)]
    if sign < 0:
        data = data[:2]
    for i, (state, rate, tv) in enumerate(data, start=1):
        tv = tv if sign > 0 else tv / 2
        rows.append({
            "gstin": SELLER, "eco_tcs_gstin": "09AARCM9332R1CM",
            "sub_order_num": f"{sub_prefix}{i:04d}_1", "end_customer_state_new": state,
            "hsn_code": "61091000", "quantity": 1, "gst_rate": rate,
            "total_taxable_sale_value": tv, "tax_amount": round(tv * rate / 100, 2),
            "financial_year": "2026-2027", "month_number": 6,
        })
    return pd.DataFrame(rows)


def _xlsx(df: pd.DataFrame, sheet="Sheet1") -> bytes:
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as xw:
        pd.DataFrame({"Info": ["Synthetic Meesho GST report"]}).to_excel(xw, sheet_name="Help", index=False)
        df.to_excel(xw, sheet_name=sheet, index=False)
    return buf.getvalue()


def meesho_zip() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("tcs_sales.xlsx", _xlsx(_meesho_df(1, "SO")))
        zf.writestr("tcs_sales_return.xlsx", _xlsx(_meesho_df(-1, "RT")))
    return buf.getvalue()


def gstr2b() -> bytes:
    doc = {"chksum": "synthetic", "data": {
        "gstin": SELLER, "rtnprd": "062026", "version": "1.0",
        "itcsumm": {"itcavl": {"nonrevsup": {
            "b2b": {"igst": 1200.0, "cgst": 450.0, "sgst": 450.0, "cess": 0.0}}}},
        "docdata": {"b2b": []}}}
    return json.dumps(doc, indent=1).encode("utf-8")


def make(out: Path = OUT) -> Path:
    out.mkdir(parents=True, exist_ok=True)
    (out / "amazon_MTR_B2C_June-2026.csv").write_bytes(amazon_mtr())
    (out / "flipkart_Sales_Report_June-2026.xlsx").write_bytes(flipkart_sales())
    (out / "gst_9999999_6_2026.zip").write_bytes(meesho_zip())
    (out / "GSTR2B_062026.json").write_bytes(gstr2b())
    return out


if __name__ == "__main__":
    print("Wrote", make())
