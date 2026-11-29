#!/usr/bin/env python3
"""Re-verify the reviewed contract terms (semantic/entities/contract_terms_review.csv, seeded by migration 0009) against the contract PDFs.

Extracts PDF text with scripts/pdf2txt.swift (macOS PDFKit), then checks that every extracted term for each customer appears in the cited
order form (and amendment, where one exists): contract id, document ids, fees, allowance, overage rate and term dates.
Usage: python3 scripts/verify_contract_terms.py "<contestant folder>/contracts"      (macOS with Xcode command line tools; needs `swift`)
Exit code 1 if any term is not found in its document. This is a check on the committed terms, not a replacement for owner review."""
import csv, datetime as dt, subprocess, sys, tempfile
from decimal import Decimal
from pathlib import Path

if len(sys.argv) != 2:
    sys.exit(__doc__)
contracts = Path(sys.argv[1])
root = Path(__file__).resolve().parent.parent
work = Path(tempfile.mkdtemp(prefix="contracts_txt_"))
subprocess.run(["swift", str(root / "scripts" / "pdf2txt.swift"), str(contracts), str(work)], check=True, stdout=subprocess.DEVNULL)

def long_date(s):  # 2026-09-01 -> "September 1, 2026"
    d = dt.date.fromisoformat(s); return f"{d.strftime('%B')} {d.day}, {d.year}"
def money(x): return f"${Decimal(x):,.2f}"
def rate(x):
    v = Decimal(x).normalize(); return f"${v:.2f}" if v == v.quantize(Decimal('0.01')) else f"${v}"
def runs(x): return f"{int(x):,}"

fails = checked = 0
for r in csv.DictReader(open(root / "semantic" / "entities" / "contract_terms_review.csv")):
    texts = {}
    for key in ("order_form", "amendment"):
        if r[key]:
            f = work / (("AM-" if key == "amendment" and not r[key].startswith("AM-") else "") + r[key] + ".txt")
            texts[key] = " ".join(f.read_text().split()) if f.exists() else ""
    expects = []
    if "order_form" in texts:
        t = texts["order_form"]
        expects += [(t, r["contract_id"], "contract id"), (t, r["order_form"], "order form id"), (t, money(r["annual_fee_original"]), "annual fee"),
                    (t, runs(r["allowance_original"]), "allowance"), (t, rate(r["overage_rate"]), "overage rate"),
                    (t, long_date(r["term_start"]), "service start"), (t, long_date(dt.date.fromisoformat(r["term_end_inclusive"]).isoformat()), "service end")]
    if "amendment" in texts:
        t = texts["amendment"]
        expects += [(t, r["amendment"], "amendment id"), (t, long_date(r["amendment_effective_from"]), "effective date"), (t, money(r["annual_fee_current"]), "current annual fee")]
        if r["allowance_current"] != r["allowance_original"]:   # an amendment that changes only the fee does not restate the allowance
            expects.append((t, runs(r["allowance_current"]), "current allowance"))
    for text, needle, label in expects:
        checked += 1
        if needle not in text:
            fails += 1; print(f"NOT FOUND  {r['customer']}: {label} = {needle}")
print(f"{checked - fails}/{checked} extracted terms found in the contract PDFs")
sys.exit(1 if fails else 0)
