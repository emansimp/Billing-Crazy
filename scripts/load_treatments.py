#!/usr/bin/env python3
"""Load semantic/policies/treatments.yaml (the single source of truth) into ref.treatment_line_types / ref.treatment_options.

  python3 scripts/load_treatments.py            load into the database (needs SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF)
  python3 scripts/load_treatments.py --sql      print the SQL instead (used to build migration 0034)
  python3 scripts/load_treatments.py --check    compare the database with the YAML; exit 1 on any difference

The file format is deliberately small (see the header of the YAML), so it is parsed here without third-party libraries.
Every account must exist in semantic/chart_of_accounts.v1.yaml and no option may use write-off account 6900.
"""
import json, os, re, sys, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
YAML = os.path.join(ROOT, "semantic", "policies", "treatments.yaml")
COA = os.path.join(ROOT, "semantic", "chart_of_accounts.v1.yaml")


def scalar(v):
    v = v.strip()
    if v.startswith("[") and v.endswith("]"):
        return [x.strip().strip('"') for x in v[1:-1].split(",") if x.strip()]
    if v in ("true", "false"):
        return v == "true"
    if len(v) >= 2 and v[0] == v[-1] == '"':
        return v[1:-1]
    return v


def parse(path=YAML):
    types, lt, opt = [], None, None
    for raw in open(path).read().splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        m = re.match(r"^(\s*)(- )?([a-z_]+):\s*(.*)$", raw)
        if not m:
            raise SystemExit(f"cannot parse line: {raw!r}")
        indent, dash, key, val = len(m.group(1)), bool(m.group(2)), m.group(3), m.group(4)
        if key == "version" and indent == 0:
            continue
        if key == "line_types" and indent == 0:
            continue
        if dash and indent == 2:          # new line type
            lt = {"id": scalar(val), "options": []}; types.append(lt); opt = None
        elif dash and indent == 6:        # new option
            opt = {"id": scalar(val)}; lt["options"].append(opt)
        elif key == "options" and indent == 4:
            continue
        elif indent == 4 and lt is not None:
            lt[key] = scalar(val)
        elif indent == 8 and opt is not None:
            opt[key] = scalar(val)
        else:
            raise SystemExit(f"unexpected structure at: {raw!r}")
    return types


def accounts():
    return set(re.findall(r'number:\s*"?(\d+)"?', open(COA).read()))


def validate(types):
    known = accounts()
    for lt in types:
        defaults = [o["id"] for o in lt["options"] if o["is_default"]]
        assert len(defaults) == 1, f"{lt['id']}: exactly one default option required, found {defaults}"
        for o in lt["options"]:
            for k in ("label", "debit", "credit", "period", "use_when", "requires", "is_default"):
                assert k in o, f"{lt['id']}.{o['id']}: missing {k}"
            assert o["period"] in ("oct", "nov", "none"), f"{lt['id']}.{o['id']}: bad period"
            assert (o["period"] == "none") == (o["debit"] == "none" == o["credit"]), f"{lt['id']}.{o['id']}: period none <=> no accounts"
            for a in (o["debit"], o["credit"], o.get("companion_debit", "none"), o.get("companion_credit", "none")):
                assert a == "none" or a in known, f"{lt['id']}.{o['id']}: account {a} is not in the chart of accounts"
                assert a != "6900", f"{lt['id']}.{o['id']}: write-off (6900) is not an allowed treatment"
            assert set(o["requires"]) <= {"approval_ref", "amount"}, f"{lt['id']}.{o['id']}: bad requires"


lit = lambda v: "null" if v is None else "'" + str(v).replace("'", "''") + "'"
acct = lambda v: "null" if v in (None, "none") else lit(v)


def build_sql(types):
    lts = ",\n".join(f"  ({lit(t['id'])}, {i + 1}, {lit(t['label'])}, {lit(t['applies_to'])})" for i, t in enumerate(types))
    rows = []
    for t in types:
        for j, o in enumerate(t["options"]):
            req = "array[" + ",".join(lit(x) for x in o["requires"]) + "]::text[]"
            rows.append(f"  ({lit(t['id'])}, {lit(o['id'])}, {j + 1}, {lit(o['label'])}, {acct(o['debit'])}, {acct(o['credit'])}, {lit(o['period'])}, {lit(o['use_when'])}, {req}, "
                        f"{str(o['is_default']).lower()}, {str(o.get('warn_when_reflected', False)).lower()}, {acct(o.get('companion_debit'))}, {acct(o.get('companion_credit'))}, {lit(o.get('companion_label'))})")
    return ("delete from ref.treatment_options where true;\ndelete from ref.treatment_line_types where true;\n"
            f"insert into ref.treatment_line_types (line_type, sort_no, label, applies_to) values\n{lts};\n"
            "insert into ref.treatment_options (line_type, option_id, sort_no, label, debit_account, credit_account, period, use_when, requires, is_default, warn_when_reflected, companion_debit, companion_credit, companion_label) values\n"
            + ",\n".join(rows) + ";\n")


def q(sql):
    ref, token = os.environ["SUPABASE_PROJECT_REF"], os.environ["SUPABASE_ACCESS_TOKEN"]
    r = urllib.request.Request(f"https://api.supabase.com/v1/projects/{ref}/database/query", data=json.dumps({"query": sql}).encode(), method="POST",
                               headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": "billing-crazy"})
    return json.loads(urllib.request.urlopen(r, timeout=120).read())


if __name__ == "__main__":
    types = parse(); validate(types)
    n = sum(len(t["options"]) for t in types)
    if "--sql" in sys.argv:
        print(build_sql(types))
    elif "--check" in sys.argv:
        db = q("select o.line_type, o.option_id, o.label, coalesce(debit_account,'none') d, coalesce(credit_account,'none') c, o.period, o.requires, o.is_default, warn_when_reflected w, "
               "coalesce(companion_debit,'none') cd, coalesce(companion_credit,'none') cc from ref.treatment_options o join ref.treatment_line_types t using (line_type) order by t.sort_no, o.sort_no")
        want = [(t["id"], o["id"], o["label"], o["debit"], o["credit"], o["period"], o["requires"], o["is_default"], o.get("warn_when_reflected", False),
                 o.get("companion_debit", "none"), o.get("companion_credit", "none")) for t in types for o in t["options"]]
        have = [(r["line_type"], r["option_id"], r["label"], r["d"], r["c"], r["period"], r["requires"], r["is_default"], r["w"], r["cd"], r["cc"]) for r in db]
        if want != have:
            for w in want:
                if w not in have: print("in YAML, not in database:", w[:2])
            for h in have:
                if h not in want: print("in database, not in YAML:", h[:2])
            sys.exit(1)
        print(f"treatments.yaml and the database agree ({len(types)} line types, {n} options)")
    else:
        q(build_sql(types))
        print(f"loaded {len(types)} line types and {n} options from treatments.yaml")
