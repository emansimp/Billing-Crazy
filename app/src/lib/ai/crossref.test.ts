import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setAiQuery } from "./aidb";
import { clearToolCache } from "./tools";
import { verifyAnswer } from "./crossref";

// A small fake of the ai.* views: Cedar Harbor Labs (F-01), Willow Passage (needs info) and the unassigned workspace.
const CEDAR = "0011e97a0fc9929AAA", WILLOW = "00174337ea6baeeAAA";
const T: Record<string, any[]> = {
  "ai.v_customers": [
    { salesforce_account_id: CEDAR, customer: "Cedar Harbor Labs", account_name: "Cedar Harbor Labs, Inc.", stripe_customer_id: "cus_c34b5d920c411f", netsuite_customer_internal_id: "639373", contract_ids: "CT-639373" },
    { salesforce_account_id: WILLOW, customer: "Willow Passage", account_name: "Willow Passage, Inc.", stripe_customer_id: "cus_willow", netsuite_customer_internal_id: "111", contract_ids: "CT-111111" }],
  "ai.v_run_info": [{ latest_run_id: 3, snapshot_run_id: 3, period_start: "2026-10-01", period_end_exclusive: "2026-11-01", cutoff_date: "2026-11-11", proposed_billing_issue_date: "2026-11-12", journal_date: "2026-10-31", journal_date_nov: "2026-11-12", period: "Oct 2026", git_commit: "x", finished_at: "x" }],
  "ai.v_customer_recon": [{ salesforce_account_id: CEDAR, customer: "Cedar Harbor Labs", platform_expected_alloc: "4000.00", platform_billed_alloc: "4000.00", platform_under_billed: "0", platform_over_billed: "0", usage_verified_units: "58470", usage_record_count: 31, allowance_runs: 37742, overage_units: "20728", overage_rate_per_run: "0.4000",
    expected_usage_gross: "8291.20", approved_concessions: "0", expected_usage_net: "8291.20", usage_billed_units: "28470", billed_usage_gross: "11388.00", credits_issued: "0", billed_usage_net: "11388.00", usage_under_billed: "0", usage_over_billed: "3096.80", usage_invoice_numbers: "RC-261101-639373-U", platform_invoice_numbers: "RC-261001-639373-P" }],
  "ai.v_findings": [
    { finding_id: "usage_variance:cedar", display_id: "F-01", check_code: "usage_variance", salesforce_account_id: CEDAR, customer: "Cedar Harbor Labs", stream: "usage", class: "error", direction: "over", amount: "3096.80", contract_citation: "AM-OF-2026-157.pdf p.1/1", detail: "over-billed", evidence: "MSG-2026-104" },
    { finding_id: "concession:willow", display_id: "F-06", check_code: "concession", salesforce_account_id: WILLOW, customer: "Willow Passage", stream: "usage", class: "needs_info", direction: null, amount: "250.00", contract_citation: "", detail: "no approval", evidence: "MSG-2026-132" }],
  "ai.v_invoice_lines": [{ invoice_number: "RC-261101-639373-U", invoice_id: "in_cedar", salesforce_account_id: CEDAR, invoice_status: "open", invoice_date: "2026-11-01", line_id: "il_b62fbf2f78fbad", description: "usage", stream: "usage", quantity: 28470, unit_price_usd: "0.40", amount_usd: "11388.00", period_start: "2026-10-01", period_end: "2026-11-01" }],
  "ai.v_gl_entries": [{ internal_id: "JE-3670271955a1fc", line_id: 1, transaction_type: "Journal", document_number: "x", txn_date: "2026-10-31", posting_period: "Oct 2026", account_number: "4010", salesforce_account_id: CEDAR, customer_internal_id: "639373", debit: null, credit: "11388.00", memo: "x", created_date: "2026-11-05" }],
  "ai.v_contract_terms": [
    { version_id: "v1", salesforce_account_id: CEDAR, contract_id: "CT-639373", source_document_id: "OF-2026-157", document_filename: "OF-2026-157.pdf", version_no: 1, version_type: "original", effective_from: "2026-09-01", effective_to_exclusive: "2026-10-16", included_runs_per_month: 30000, overage_rate_per_run: "0.4000", platform_fee_annual: "48000.00", platform_billing_amount: "4000.00", source_citation: "OF-2026-157.pdf p.1/1: 03 Services and Fees", signed_date: "2026-08-25", billing_loaded_date: null, approval_reference: null, annual_fee_change: null },
    { version_id: "v2", salesforce_account_id: CEDAR, contract_id: "CT-639373", source_document_id: "AM-OF-2026-157", document_filename: "AM-OF-2026-157.pdf", version_no: 2, version_type: "amendment", effective_from: "2026-10-16", effective_to_exclusive: "2027-09-01", included_runs_per_month: 45000, overage_rate_per_run: "0.4000", platform_fee_annual: "48000.00", platform_billing_amount: "4000.00", source_citation: "AM-OF-2026-157.pdf p.1/1: 03 Changes to Commercial Terms", signed_date: "2026-10-14", billing_loaded_date: null, approval_reference: "MSG-2026-104", annual_fee_change: "0.00" }],
  "ai.v_usage_clean": [{ record_id: "ur_cedar1", product_account_id: "pa_c", service_date: "2026-10-05", units: 1880, salesforce_account_id: CEDAR, attribution: "verified" }],
  "ai.v_usage_unassigned": [{ record_id: "ur_unassigned1", product_account_id: "pa_676b6b455e0887", service_date: "2026-10-05", units: 1600, salesforce_account_id: null, attribution: "unverified" }],
  "ai.v_controls": [{ control_id: "B4", control_group: "B", control_name: "Usage mapped to a verified customer", expected: "0", found: "1", status: "pending", source: "x", detail: "x" }],
  "ai.v_totals": [{ platform_expected_alloc: "93060.17", platform_billed_alloc: "92534.14", platform_under_billed: "526.03", platform_over_billed: "0", usage_expected_net: "77944.60", usage_billed_net: "74731.90", usage_under_billed: "6309.50", usage_over_billed: "3096.80" }],
};
const ID_COLS = ["display_id", "invoice_number", "invoice_id", "line_id", "record_id", "internal_id", "contract_id", "source_document_id", "msg_id", "approval_reference", "control_id", "ref", "external_id", "stripe_customer_id", "credit_note_number", "credit_note_id", "product_account_id"];

function fake(sql: string, params: unknown[]) {
  const view = sql.match(/from (ai\.v_[a-z_]+)/)?.[1] ?? ""; let rows = [...(T[view] ?? [])];
  if (/count\(\*\) as records/.test(sql)) return { rows: [{ records: view === "ai.v_usage_unassigned" ? 1 : 31, units: view === "ai.v_usage_unassigned" ? 49762 : 58470, days: 31 }], ms: 1 };
  if (view === "ai.v_totals") return { rows, ms: 1 };
  if (/any\(\$1\)/.test(sql) && Array.isArray(params[0])) {
    const ids = params[0] as string[]; rows = rows.filter((r) => ID_COLS.some((c) => c in r && ids.includes(r[c])));
    if (view === "ai.v_contract_terms" && /approval_reference as msg_id/.test(sql)) rows = rows.map((r) => ({ ...r, msg_id: r.approval_reference }));
    return { rows, ms: 1 };
  }
  if (/join ai\.v_findings f on f\.evidence like/.test(sql)) return { rows: [], ms: 1 };
  const sf = params.find((p) => p === CEDAR || p === WILLOW); if (sf && /salesforce_account_id = \$\d/.test(sql)) rows = rows.filter((r) => r.salesforce_account_id === sf);
  return { rows, ms: 1 };
}
beforeEach(() => { clearToolCache(); setAiQuery(async (sql, params) => fake(sql, params)); });
afterEach(() => setAiQuery(null));

const CEDAR_TEXT = [
  "Cedar Harbor Labs was over-billed on October usage by $3,096.80 because the October usage invoice billed $11,388.00 against $8,291.20 expected. [F-01] [RC-261101-639373-U]",
  "Executed amendment AM-OF-2026-157 raised the allowance from 30,000 to 45,000 runs per month effective Oct 16, so the weighted allowance is 37,742 runs and 20,728 runs are billable overage. [AM-OF-2026-157]",
].join("\n");
const uiOk = { customers: [{ salesforce_account_id: CEDAR, customer: "Cedar Harbor Labs", plat_exp_alloc: "4000.00", plat_bill_alloc: "4000.00", usage_exp: "8291.20", usage_bill: "11388.00", usage_under: "0", usage_over: "3096.80" }], findings: [{ display_id: "F-01", amount: "3096.80", salesforce_account_id: CEDAR }] };

test("Cedar Harbor F-01 passes with High confidence (100, no deductions)", async () => {
  const v = await verifyAnswer({ question: "explain F-01", text: CEDAR_TEXT, provider: "template", scopeHint: ["Cedar Harbor Labs"], ui: uiOk });
  assert.equal(v.dbConnected, true); assert.equal(v.band, "High"); assert.equal(v.score, 100); assert.equal(v.blocked, false);
  assert.ok(v.checks.find((c) => c.id === "recompute")!.compared!.every((c) => c.ok), "independent recomputation agrees");
  assert.ok(v.checks.find((c) => c.id === "contract")!.status === "pass");
  assert.ok(v.sources.every((s) => s.verified));
});
test("a wrong amount in the model output blocks the answer", async () => {
  const v = await verifyAnswer({ question: "explain F-01", text: CEDAR_TEXT.replace("$3,096.80", "$3,096.81"), provider: "anthropic", scopeHint: ["Cedar Harbor Labs"], ui: uiOk });
  assert.equal(v.blocked, true); assert.equal(v.band, "Low"); assert.deepEqual(v.applied.find((a) => a.rule === "amount_not_in_database")?.blocked, true);
  assert.ok(v.checks.find((c) => c.id === "amounts")!.compared!.some((c) => !c.ok && c.stated === "$3096.81"));
});
test("a UI figure that differs from the database lowers the score by 40", async () => {
  const ui = { ...uiOk, customers: [{ ...uiOk.customers[0], usage_exp: "8291.21" }] };
  const v = await verifyAnswer({ question: "explain F-01", text: CEDAR_TEXT, provider: "template", scopeHint: ["Cedar Harbor Labs"], ui });
  assert.equal(v.score, 60); assert.equal(v.blocked, false);
  assert.ok(v.checks.find((c) => c.id === "ui_vs_db")!.compared!.some((c) => !c.ok && c.ui === "8291.21" && c.db === "8291.20"));
});
test("a question about the unassigned workspace caps at 75", async () => {
  const text = "Workspace pa_676b6b455e0887 has 49,762 runs in October and no verified owner, so it is excluded from every customer total. [F-05] [pa_676b6b455e0887]";
  T["ai.v_findings"].push({ finding_id: "unassigned", display_id: "F-05", check_code: "unassigned_usage", salesforce_account_id: null, customer: "UNASSIGNED", stream: "usage", class: "needs_info", direction: null, amount: null, contract_citation: "", detail: "", evidence: "" });
  try {
    const v = await verifyAnswer({ question: "What is the unassigned workspace?", text, provider: "template" });
    assert.equal(v.score <= 75, true); assert.equal(v.band, "Medium"); assert.equal(v.scope.unassigned, true);
    assert.ok(v.applied.some((a) => a.rule === "needs_info_or_unassigned"));
  } finally { T["ai.v_findings"].pop(); }
});
test("a customer with a needs-info finding (Willow) is capped at 75", async () => {
  const v = await verifyAnswer({ question: "What about Willow Passage?", text: "Willow Passage requested a $250.00 concession and no Controller approval is on file. [F-06]", provider: "template", scopeHint: ["Willow Passage"] });
  assert.equal(v.score, 75); assert.equal(v.band, "Medium");
});
test("data from an older run than the latest takes 20", async () => {
  T["ai.v_run_info"][0].snapshot_run_id = 2;
  try { const v = await verifyAnswer({ question: "explain F-01", text: CEDAR_TEXT, provider: "template", scopeHint: ["Cedar Harbor Labs"], ui: uiOk }); assert.equal(v.score, 80); }
  finally { T["ai.v_run_info"][0].snapshot_run_id = 3; }
});
test("a cited ID that is not in the database counts as an uncited claim (-15 each)", async () => {
  const text = "Cedar Harbor Labs was over-billed by $3,096.80 on October usage. [F-99]";
  const v = await verifyAnswer({ question: "Cedar?", text, provider: "anthropic", scopeHint: ["Cedar Harbor Labs"], ui: uiOk });
  assert.equal(v.score, 85); assert.ok(v.checks.find((c) => c.id === "citations")!.status === "fail");
});
test("a recomputation that disagrees with the view takes 40", async () => {
  T["ai.v_customer_recon"][0].expected_usage_gross = "8291.21";
  try { const v = await verifyAnswer({ question: "explain F-01", text: CEDAR_TEXT.replace("$8,291.20", "$8,291.21"), provider: "template", scopeHint: ["Cedar Harbor Labs"], ui: uiOk }); assert.equal(v.applied.some((a) => a.rule === "recomputation_disagrees"), true); }
  finally { T["ai.v_customer_recon"][0].expected_usage_gross = "8291.20"; }
});
test("no database connection: the answer still returns, capped at 60 and marked not cross-referenced", async () => {
  setAiQuery(null); const saved = process.env.AI_DB_URL; delete process.env.AI_DB_URL;
  try { const v = await verifyAnswer({ question: "explain F-01", text: CEDAR_TEXT, provider: "template", scopeHint: ["Cedar Harbor Labs"], ui: uiOk }); assert.equal(v.dbConnected, false); assert.equal(v.score, 60); assert.equal(v.band, "Low"); }
  finally { if (saved) process.env.AI_DB_URL = saved; }
});

test("a bare figure without a $ sign is cross-referenced too, and blocks when it is not in the database", async () => {
  const v = await verifyAnswer({ question: "Cedar?", text: "Cedar Harbor Labs was billed 11388.00 and should have been billed 8291.99 for October usage. [F-01]", provider: "anthropic", scopeHint: ["Cedar Harbor Labs"], ui: uiOk });
  assert.equal(v.blocked, true); assert.ok(v.checks.find((c) => c.id === "amounts")!.compared!.some((c) => !c.ok && c.stated === "$8291.99"));
});
