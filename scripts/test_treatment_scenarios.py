#!/usr/bin/env python3
"""Exercise every treatment option on every adjustment line, end to end, inside a transaction that is rolled back (nothing is left behind).

For each line and each option of its line type the script calls calc.set_treatment (the same function the app uses), then reads the resulting
journal lines, October revenue effect and pre-export checks. It asserts, from the live database:
  - every entry balances; accounts match the option in semantic/policies/treatments.yaml; no write-off account is ever used
  - October options post in 'Oct 2026' dated 2026-10-31; November options post in 'Nov 2026' dated in November under a BR-NOV26 entry id
  - no-entry options post nothing; options that require an approval reference or amount are rejected without them
  - a concession with no approval reference offers only 'no entry' and every other option is rejected (Willow Passage)
  - Cedar correct_accrual followed by the November credit note (Dr 1150 / Cr 1100) nets account 1150 to zero
Usage: SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... python3 scripts/test_treatment_scenarios.py
"""
import json, os, re, sys, urllib.error, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import load_treatments as lt

DO = r"""
do $$ declare res jsonb := '[]'; r record; o record; nm text;
begin
  for r in select line_id, line_type, amount, adjustment_kind, netsuite_customer_internal_id nm from calc.v_adjustment_lines where adjustment_kind <> 'contract_asset_reclass' loop
    for o in select option_id, requires from ref.treatment_options where line_type = r.line_type order by sort_no loop
      begin
        perform calc.set_treatment(r.line_id, o.option_id, 'scenario test', 'test',
                                   case when 'approval_ref' = any(o.requires) then 'APPROVAL-1' end, case when 'amount' = any(o.requires) then round(r.amount / 2, 2) end);
        res := res || jsonb_build_object('line', r.line_id, 'kind', r.adjustment_kind, 'option', o.option_id, 'ok', true,
          'lines', (select coalesce(jsonb_agg(jsonb_build_object('ext', j.external_id, 'acct', j.account_number, 'dr', j.debit, 'cr', j.credit, 'period', j.posting_period, 'date', j.date)
                                              order by j.external_id, j.line_order, j.side_order), '[]'::jsonb) from calc.v_journal_lines j where j.name = r.nm),
          'oct_rev', (select coalesce(sum(credit_minus_debit), 0) from calc.v_revenue_effect where account_number in ('4000', '4010', '4090')),
          'fails', (select coalesce(jsonb_agg(check_name), '[]'::jsonb) from calc.v_journal_export_checks where status = 'fail'),
          'warns', (select coalesce(jsonb_agg(check_name), '[]'::jsonb) from calc.v_journal_export_checks where status = 'warning'));
      exception when others then
        res := res || jsonb_build_object('line', r.line_id, 'kind', r.adjustment_kind, 'option', o.option_id, 'ok', false, 'error', sqlerrm);
      end;
      delete from ref.adjustment_treatments where true;
    end loop;
    -- required inputs are enforced: try each requiring option WITHOUT them
    for o in select option_id, requires from ref.treatment_options where line_type = r.line_type and cardinality(requires) > 0 and not is_default loop
      begin
        perform calc.set_treatment(r.line_id, o.option_id, 'scenario test', 'test', null, null);
        res := res || jsonb_build_object('line', r.line_id, 'option', o.option_id, 'missing_inputs_rejected', false);
      exception when others then
        res := res || jsonb_build_object('line', r.line_id, 'option', o.option_id, 'missing_inputs_rejected', true);
      end;
    end loop;
  end loop;
  raise exception 'RESULT%', res::text;
end $$;
"""

def run(sql):
    ref, token = os.environ["SUPABASE_PROJECT_REF"], os.environ["SUPABASE_ACCESS_TOKEN"]
    r = urllib.request.Request(f"https://api.supabase.com/v1/projects/{ref}/database/query", data=json.dumps({"query": sql}).encode(), method="POST",
                               headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": "billing-crazy"})
    try:
        return json.loads(urllib.request.urlopen(r, timeout=170).read())
    except urllib.error.HTTPError as e:
        return {"error": e.read().decode()}

out = run(DO)
text = str(out.get("error", out)).replace('\\"', '"').replace("\\n", "\n")
m = re.search(r"RESULT(\[.*\])", text, re.S)
if not m:
    sys.exit(f"could not read the scenario result: {str(out)[:600]}")
res = json.JSONDecoder().raw_decode(m.group(1))[0]
types = {t["id"]: {o["id"]: o for o in t["options"]} for t in lt.parse()}
kind_to_type = {"usage_reduce": "usage_over_accrual", "concession_credit": "usage_over_accrual", "usage_increase": "usage_missed_accrual",
                "platform_increase": "platform_modification_increment", "concession_already_reflected": "concession_approved", "concession_unapproved": "concession_approved"}
fails, n = [], 0
def check(cond, msg):
    global n; n += 1
    if not cond: fails.append(msg)
for r in res:
    if "missing_inputs_rejected" in r:
        check(r["missing_inputs_rejected"], f"{r['line']} {r['option']}: accepted without its required input"); continue
    opt = types[kind_to_type[r["kind"]]][r["option"]]
    tag = f"{r['kind']}:{r['option']}"
    if r["kind"] == "concession_unapproved" and not opt["is_default"]:
        check(not r["ok"], f"{tag}: an unapproved concession must reject every option except no entry"); continue
    check(r["ok"], f"{tag}: rejected ({r.get('error')})")
    if not r["ok"]: continue
    lines = r["lines"]
    by_entry = {}
    for l in lines: by_entry.setdefault(l["ext"], []).append(l)
    for ext, ls in by_entry.items():
        d = sum(float(l["dr"] or 0) for l in ls); c = sum(float(l["cr"] or 0) for l in ls)
        check(abs(d - c) < 0.005, f"{tag}: entry {ext} not balanced ({d} vs {c})")
    check(all(l["acct"] != "6900" for l in lines), f"{tag}: write-off account used")
    if opt["period"] == "none":
        check(not lines, f"{tag}: a no-entry option posted {len(lines)} lines")
    else:
        exp = {(opt["debit"], "dr"), (opt["credit"], "cr")}
        got = {(l["acct"], "dr" if l["dr"] is not None else "cr") for l in lines}
        check(exp <= got, f"{tag}: accounts {sorted(got)} do not include {sorted(exp)}")
        check(all(l["period"] == ("Oct 2026" if opt["period"] == "oct" else "Nov 2026") for l in lines), f"{tag}: wrong posting period")
        check(all(l["ext"].startswith("BR-OCT26-") == (opt["period"] == "oct") for l in lines), f"{tag}: entry id prefix does not match the period")
        check(all(l["date"] == ("2026-10-31" if opt["period"] == "oct" else l["date"]) for l in lines) and (opt["period"] == "oct" or all(l["date"].startswith("2026-11") for l in lines)), f"{tag}: wrong date")
        if "companion_debit" in opt:
            check(any(l["acct"] == "1160" and l["dr"] is not None for l in lines), f"{tag}: contract asset reclass missing")
    check(not r["fails"], f"{tag}: pre-export check failed: {r['fails']}")
# Cedar: correct_accrual in October, then the November credit note (Dr 1150 / Cr 1100) nets account 1150 to zero
cedar = next(r for r in res if r.get("kind") == "usage_reduce" and r["option"] == "correct_accrual")
cr_1150 = sum(float(l["cr"] or 0) for l in cedar["lines"] if l["acct"] == "1150")
note = run("select amount, november_posting_pair from calc.v_billing_corrections where customer like 'Cedar%' and direction = 'over'")
check(len(note) == 1 and note[0]["november_posting_pair"] == "Dr 1150 / Cr 1100", f"Cedar November credit note pair is {note}")
check(cr_1150 > 0 and abs(float(note[0]["amount"]) - cr_1150) < 0.005, "Cedar credit note amount differs from the October 1150 credit")
check(abs(-cr_1150 + float(note[0]["amount"])) < 0.005, "Cedar 1150 does not net to zero after the November credit note")
print(f"{n - len(fails)}/{n} treatment scenario checks passed")
for f in fails: print("FAIL", f)
sys.exit(1 if fails else 0)
