#!/usr/bin/env python3
"""End to end, rolled back: can the Close overview actually reach "Ready to close" using only actions available in the app?

Inside one transaction that is rolled back (nothing is left behind) the script: decides every error / needs-info finding, approves the four entries,
resolves every open item with a note, and accepts the pending control (B4) as an exception with a reason. It asserts that the checklist moves from 2 of 8 to
8 of 8 at exactly those points, that the exception is visible, and that the rules hold: a note or reason is required, a passing control cannot be
accepted, a resolved item can be reopened and an exception revoked.
Usage: SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... python3 scripts/test_close_actions.py
"""
import json, os, re, sys, urllib.error, urllib.request

DO = r"""
do $$ declare res jsonb := '[]'; r record;
  procedure_note text;
begin
  res := res || jsonb_build_object('stage', 'baseline', 's', (select to_jsonb(s) from public.ui_close_summary s));
  -- rules
  begin perform public.ui_resolve_open_item('O-1', 'tester', '   '); res := res || jsonb_build_object('stage', 'resolve without note', 'rejected', false);
  exception when others then res := res || jsonb_build_object('stage', 'resolve without note', 'rejected', true, 'msg', sqlerrm); end;
  begin perform public.ui_accept_control_exception('B4', 'tester', ''); res := res || jsonb_build_object('stage', 'accept without reason', 'rejected', false);
  exception when others then res := res || jsonb_build_object('stage', 'accept without reason', 'rejected', true, 'msg', sqlerrm); end;
  begin perform public.ui_accept_control_exception('A1', 'tester', 'not allowed'); res := res || jsonb_build_object('stage', 'accept a passing control', 'rejected', false);
  exception when others then res := res || jsonb_build_object('stage', 'accept a passing control', 'rejected', true, 'msg', sqlerrm); end;
  begin perform public.ui_resolve_open_item('O-4', 'tester', 'already resolved from the data'); res := res || jsonb_build_object('stage', 'resolve an item that is already resolved', 'rejected', false);
  exception when others then res := res || jsonb_build_object('stage', 'resolve an item that is already resolved', 'rejected', true, 'msg', sqlerrm); end;
  -- decide every error / needs-info finding and approve the entries
  insert into ops.finding_decisions (finding_id, decision, decided_by) select finding_id, 'approved', 'tester' from public.ui_findings_list where class in ('error', 'needs_info');
  insert into ref.journal_approvals (external_id, approved_by) select distinct external_id, 'tester' from calc.v_journal_lines;
  res := res || jsonb_build_object('stage', 'findings decided and entries approved', 's', (select to_jsonb(s) from public.ui_close_summary s), 'steps', (select jsonb_agg(jsonb_build_object('n', sort_no, 'status', status)) from public.ui_close_checklist));
  -- resolve every open item
  for r in select ref from public.ui_open_items_state where status = 'Open' loop perform public.ui_resolve_open_item(r.ref, 'tester', 'confirmed by the owner (scenario test)'); end loop;
  res := res || jsonb_build_object('stage', 'open items resolved', 's', (select to_jsonb(s) from public.ui_close_summary s));
  -- accept the pending control as an exception
  perform public.ui_accept_control_exception('B4', 'tester', 'Owner evidence for the unassigned workspace has not arrived; accepted for this close');
  res := res || jsonb_build_object('stage', 'exception accepted', 's', (select to_jsonb(s) from public.ui_close_summary s), 'step2', (select to_jsonb(c) from public.ui_close_checklist c where sort_no = 2));
  -- revoke and reopen
  perform public.ui_revoke_control_exception('B4', 'tester');
  res := res || jsonb_build_object('stage', 'exception revoked', 's', (select to_jsonb(s) from public.ui_close_summary s));
  perform public.ui_accept_control_exception('B4', 'tester', 'accepted again');
  perform public.ui_reopen_open_item('O-1', 'tester');
  res := res || jsonb_build_object('stage', 'O-1 reopened', 's', (select to_jsonb(s) from public.ui_close_summary s));
  raise exception 'RESULT%', res::text;
end $$;
"""
def run(sql):
    ref, token = os.environ["SUPABASE_PROJECT_REF"], os.environ["SUPABASE_ACCESS_TOKEN"]
    r = urllib.request.Request(f"https://api.supabase.com/v1/projects/{ref}/database/query", data=json.dumps({"query": sql}).encode(), method="POST",
                               headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": "billing-crazy"})
    try: return json.loads(urllib.request.urlopen(r, timeout=170).read())
    except urllib.error.HTTPError as e: return {"error": e.read().decode()}

out = run(DO)
text = str(out.get("error", out)).replace('\\"', '"').replace("\\n", "\n")
m = re.search(r"RESULT(\[.*\])", text, re.S)
if not m: sys.exit(f"could not read the result: {text[:500]}")
res = json.JSONDecoder().raw_decode(m.group(1))[0]
st = {r["stage"]: r for r in res}
fails, n = [], 0
def check(c, msg):
    global n; n += 1
    if not c: fails.append(msg)
b = st["baseline"]["s"]; check((b["done_steps"], b["ready_to_close"]) == (2, False), f"baseline should be 2 of 8 and not ready: {b}")
for k in ("resolve without note", "accept without reason", "accept a passing control", "resolve an item that is already resolved"): check(st[k]["rejected"], f"{k} must be rejected")
d = st["findings decided and entries approved"]; steps = {s["n"]: s["status"] for s in d["steps"]}
check(steps[3] == "done" and steps[4] == "done" and steps[5] == "done" and steps[6] == "done", f"steps 3-6 should be done after decisions and approvals: {steps}")
check(steps[2] == "open" and steps[7] == "open", f"controls and open items are still open at that point: {steps}")
check(st["open items resolved"]["s"]["done_steps"] == 7 and not st["open items resolved"]["s"]["ready_to_close"], "7 of 8 and not ready while B4 is unresolved")
e = st["exception accepted"]; check(e["s"]["done_steps"] == 8 and e["s"]["ready_to_close"] and e["s"]["exceptions"] == 1, f"ready to close with one exception: {e['s']}")
check("accepted exception" in e["step2"]["progress"] and "B4" in e["step2"]["detail"], f"the exception is visible on step 2: {e['step2']}")
check(not st["exception revoked"]["s"]["ready_to_close"], "revoking the exception makes it not ready")
check(not st["O-1 reopened"]["s"]["ready_to_close"], "reopening an item makes it not ready")
print(f"{n - len(fails)}/{n} close-action checks passed")
for f in fails: print("FAIL", f)
sys.exit(1 if fails else 0)
