import { aiDbConfigured, aiQuery } from "./aidb";
import { canonicalAmount, extractCitations, extractDollarAmounts, extractIds, extractRunCounts } from "./ids";
import { scoreAnswer, type Applied, type Band, type Facts } from "./confidence";
import { listCustomers, lookupIds, get_all_contract_terms, get_all_recon, get_usage_by_customer, get_contract_terms, get_customer_recon, get_findings, get_gl_entries, get_invoice_lines, get_controls, get_run_info, get_totals, get_usage_records, type Customer, type IdInfo, type ToolResult } from "./tools";

/**
 * Cross-reference step. For one answer the server: (a) collects the figures the answer states, (b) re-queries the database itself and compares each one,
 * (c) compares the UI snapshot figure the answer was built from with the database value for the same field, (d) checks every cited ID exists and belongs
 * to the customer discussed, then computes the confidence score in code from semantic/policies/confidence.yaml.
 */
export type Compared = { what: string; stated?: string; ui?: string; db?: string; ok: boolean; source?: string };
export type Check = { id: string; label: string; status: "pass" | "fail" | "info" | "na"; detail: string; compared?: Compared[]; effect?: string };
export type Source = { id: string; kind: string; label: string; href?: string; verified: boolean; detail?: string };
export type QueryRun = { tool: string; params: Record<string, unknown>; sql: string; rows: number; ms: number; by: "model" | "verification" };
export type Verification = {
  score: number; band: Band; blocked: boolean; dbConnected: boolean; checks: Check[]; applied: Applied[]; queries: QueryRun[]; sources: Source[];
  runId: number | null; snapshotRunId: number | null; claims: number; scope: { customers: { id: string; name: string }[]; global: boolean; unassigned: boolean };
  note?: string; modelNote?: string; modelRaiseIgnored?: boolean;
};
export type UiRow = { customers?: Record<string, any>[]; findings?: Record<string, any>[]; q1?: Record<string, any>[] };   // rows read from the public ui_* snapshots
export type VerifyInput = { question: string; text: string; provider: string; scopeHint?: string[]; toolsCalled?: ToolResult[]; ui?: UiRow; modelLowered?: { by: number; reason: string }; modelRaiseIgnored?: boolean };

// ---------- pure helpers (unit-tested) ----------
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export function extractDates(text: string): string[] {
  const out = new Set<string>(); const pad = (n: string | number) => String(n).padStart(2, "0");
  for (const m of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) out.add(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of text.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?!\d)(?:,?\s+(20\d{2}))?/g)) out.add(`${m[3] ?? "2026"}-${pad(MONTHS.indexOf(m[1].toLowerCase()) + 1)}-${pad(m[2])}`);
  return [...out];
}
const pow10 = (n: number) => 10n ** BigInt(n);
/** half-up division of non-negative bigints */
const divRound = (a: bigint, b: bigint) => (2n * a + b) / (2n * b);
const rate4 = (r: string): bigint => { const [i, d = ""] = String(r).split("."); return BigInt(i) * 10000n + BigInt((d + "0000").slice(0, 4)); };
const cents = (c: bigint) => `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

/**
 * Independent recomputation of the expected usage charge from the clean usage units and the approved contract terms (policy: allowance weighted by
 * calendar days, rounded once half-up to a whole run; overage = units above the allowance; charge = overage x rate, rounded once to cents).
 * Returns null when the terms cannot be applied simply (a gap in coverage or a rate change inside the month).
 */
export function recomputeUsage(units: number | string, terms: { effective_from: string; effective_to_exclusive: string; included_runs_per_month: number | string; overage_rate_per_run: number | string }[], start: string, endExclusive: string):
  { allowance: number; overageUnits: number; gross: string } | null {
  const days = daysBetween(start, endExclusive); if (days <= 0) return null;
  let sum = 0n; const rates = new Set<string>();
  for (let i = 0; i < days; i++) {
    const d = addDays(start, i); const v = terms.find((t) => t.effective_from <= d && d < t.effective_to_exclusive);
    if (!v) return null;
    sum += BigInt(v.included_runs_per_month); rates.add(canonicalAmount(String(v.overage_rate_per_run)) ?? "");
  }
  if (rates.size !== 1) return null;
  const allowance = divRound(sum, BigInt(days));
  const u = BigInt(String(units).split(".")[0]); const over = u > allowance ? u - allowance : 0n;
  const rate = [...rates][0];
  const gross = divRound(over * rate4(rate), 100n);
  return { allowance: Number(allowance), overageUnits: Number(over), gross: cents(gross) };
}

const AMOUNT_FIELD = /(amount|expected|billed|under|over_billed|credit|debit|fee|price|rate|gross|net|concession|alloc|usd|fee_change)/i;
const UNIT_FIELD = /(units|runs|quantity|allowance|overage_units|record_count|records|days)/i;
const isNum = (v: unknown) => (typeof v === "number" || (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)));

/** Collects the database values an answer is allowed to state, each with the table.field it came from. */
export class FactSet {
  amounts = new Map<string, string[]>(); units = new Map<string, string[]>(); dates = new Map<string, string[]>();
  private add(m: Map<string, string[]>, k: string, src: string) { const a = m.get(k) ?? []; if (a.length < 3 && !a.includes(src)) a.push(src); m.set(k, a); }
  addRows(view: string, rows: Record<string, any>[]) {
    for (const r of rows) for (const [k, v] of Object.entries(r)) {
      if (v == null) continue; const src = `${view}.${k}`;
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) { this.add(this.dates, v.slice(0, 10), src); continue; }
      if (!isNum(v)) {   // text columns written by SQL (finding detail, evidence, memo): the dates and amounts they state are database facts too
        for (const d of extractDates(String(v))) this.add(this.dates, d, src);
        for (const a of [...extractDollarAmounts(String(v)), ...bareAmounts(String(v))]) this.add(this.amounts, a, `${src} (text)`);
        continue;
      }
      const raw = String(v);
      if (UNIT_FIELD.test(k)) { const i = raw.split(".")[0].replace("-", ""); this.add(this.units, i, src); if (/^\d{4}$/.test(i)) continue; }
      if (AMOUNT_FIELD.test(k) && !UNIT_FIELD.test(k)) { const c = canonicalAmount(raw); if (c) this.add(this.amounts, c, src); }
    }
  }
  addDate(d: string, src: string) { this.add(this.dates, d, src); }
}

/** Two-to-four-decimal figures written without a $ sign (for example 4526.03). Dollar amounts, IDs and dates are removed first, and a number never starts after a comma or a digit. */
export function bareAmounts(text: string): string[] {
  const rest = text.replace(/[−\-]?\$\s?\d[\d,]*(?:\.\d+)?/g, " ").replace(/\b(?:\d{4}-\d{2}-\d{2}|[A-Za-z]+_[0-9a-f]{6,}|[A-Z]{1,3}-[\d-]+[A-Z]?)\b/g, " ");
  const out: string[] = [];
  for (const m of rest.matchAll(/(?<![\d.,$])(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2,4})(?![\d.])/g)) { const c = canonicalAmount(`${m[1]}.${m[2]}`); if (c) out.push(c); }
  return out;
}

const WORDS_NOT_CLAIMS = /^(to|from|subject|cc|dear|hi|hello|thanks|regards)\b/i;
export function splitClaims(text: string): string[] {
  return text.split(/\n+/).map((l) => l.trim()).filter((l) => l.length > 25 && !WORDS_NOT_CLAIMS.test(l) && (/\d/.test(l) || extractIds(l).length > 0));
}
const CONTRACT_WORDS = /\b(amendment|order form|executed|overage rate|annual (platform )?(fee|rate)|platform fee|included runs|weighted allowance|allowance of \d|\$[\d,.]+\s*(\/|per)\s*(run|year|month)|\d[\d,]*\s+(included\s+)?runs\s+(per|\/)\s*(calendar\s+)?month)\b/i;

const href = (i: IdInfo, customers: Customer[]): string | undefined => {
  switch (i.kind) {
    case "finding": return `/findings/${i.id}`;
    case "invoice": return `/invoices?invoice=${i.id}`;
    case "control": return "/reconciliation/controls";
    case "journal_entry": return `/journal#${i.id}`;
    case "open_item": case "assumption": return "/reconciliation/assumptions";
    case "correction": return "/overview#findings";
    case "workspace": return "/reconciliation";
    default: return i.customerIds[0] && customers.find((c) => c.salesforce_account_id === i.customerIds[0]) ? `/reconciliation/customer?id=${i.customerIds[0]}` : undefined;
  }
};

// ---------- the pipeline ----------
export async function verifyAnswer(input: VerifyInput): Promise<Verification> {
  const base = (over: Partial<Verification>): Verification => ({ score: 0, band: "Low", blocked: false, dbConnected: false, checks: [], applied: [], queries: [], sources: [], runId: null, snapshotRunId: null, claims: 0, scope: { customers: [], global: false, unassigned: false }, ...over });
  const modelQueries: QueryRun[] = (input.toolsCalled ?? []).map((t) => ({ tool: t.tool, params: t.params, sql: t.sql, rows: t.rowCount, ms: t.ms, by: "model" as const }));
  const ids = [...new Set([...extractCitations(input.text), ...extractIds(input.text)])];
  const noDb = (why: string): Verification => {
    const s = scoreAnswer({ dbConnected: false, amountMismatches: [], unitMismatches: [], dateMismatches: [], uiDbDifferences: [], uncitedClaims: [], dependsOnContract: false, hasContractCitation: false, touchesNeedsInfoOrUnassigned: false, notLatestRun: false, recomputeDisagrees: false, modelLowered: input.modelLowered });
    return base({ ...s, dbConnected: false, queries: modelQueries, note: why, modelNote: input.modelLowered?.reason,
      checks: [{ id: "database", label: "Database cross-reference", status: "fail", detail: why, effect: "capped" }],
      sources: ids.map((id) => ({ id, kind: "unverified", label: id, verified: false, detail: "not checked: no database connection" })) });
  };
  if (!aiDbConfigured()) return noDb("The read-only database connection is not configured (AI_DB_URL is not set), so this answer could not be cross-referenced.");

  const queries: QueryRun[] = [...modelQueries];
  const track = async (r: Promise<ToolResult>): Promise<ToolResult> => { const t = await r; queries.push({ tool: t.tool, params: t.params, sql: t.sql, rows: t.rowCount, ms: t.ms, by: "verification" }); return t; };
  try {
    const customers = await listCustomers();
    const lookedUp = await lookupIds(ids); lookedUp.queries.forEach((q) => queries.push({ tool: "lookup_ids", params: {}, sql: q.sql, rows: q.rows, ms: 0, by: "verification" }));
    const info = lookedUp.info;

    // ---- scope: which customers is this answer about? ----
    const scopeIds = new Set<string>();
    for (const h of input.scopeHint ?? []) { const c = customers.find((x) => x.salesforce_account_id === h || x.customer.toLowerCase() === h.toLowerCase()); if (c) scopeIds.add(c.salesforce_account_id); }
    const hay = `${input.question}\n${input.text}`.toLowerCase();
    for (const c of customers) if (hay.includes(c.customer.toLowerCase())) scopeIds.add(c.salesforce_account_id);
    if (scopeIds.size === 0) for (const i of Object.values(info)) for (const c of i.customerIds) scopeIds.add(c);   // no customer named: the cited IDs decide
    const unassigned = /\bpa_[0-9a-f]{6,}\b|unassigned|unverified workspace/i.test(hay) || Object.values(info).some((i) => i.kind === "workspace" && i.global);
    const asksTotals = /\b(total|totals|all customers|overall|across (both )?(streams|customers)|should (we )?have billed)\b/i.test(input.question) || /\b(platform subscription|workflow-run usage)\b[^\n]*\bexpected\b/i.test(input.text);
    const global = asksTotals || scopeIds.size >= 3 || (scopeIds.size === 0 && !unassigned && extractDollarAmounts(input.text).length > 0);
    const scopeCustomers = customers.filter((c) => scopeIds.has(c.salesforce_account_id));
    const evalCustomers = global ? customers : scopeCustomers;

    // ---- independent database facts ----
    const runInfo = await track(get_run_info()); const run = runInfo.rows[0] ?? {};
    const facts = new FactSet(); facts.addRows("ai.v_run_info", [{ ...run, finished_at: null, git_commit: null }]);
    if (run.period_end_exclusive) { facts.addDate(addDays(String(run.period_end_exclusive), -1), "ai.v_run_info.period_end (inclusive)"); }
    const recon = new Map<string, any>(); const findings: any[] = []; const terms = new Map<string, any[]>(); const unitsByCustomer = new Map<string, any>();
    if (global) { const t = await track(get_totals()); facts.addRows("ai.v_totals", t.rows); }
    if (global) {   // "all customers": a few bulk reads instead of six queries per customer
      const [all, usage, allTerms] = await Promise.all([track(get_all_recon()), track(get_usage_by_customer({ period: String(run.period_start ?? "2026-10").slice(0, 7) })), track(get_all_contract_terms())]);
      facts.addRows("ai.v_customer_recon", all.rows); facts.addRows("ai.v_contract_terms", allTerms.rows);
      for (const r of all.rows) recon.set(r.salesforce_account_id, r);
      for (const t of allTerms.rows) terms.set(t.salesforce_account_id, [...(terms.get(t.salesforce_account_id) ?? []), t]);
      for (const u of usage.rows) unitsByCustomer.set(u.salesforce_account_id, u);
      for (const c of customers) if (!unitsByCustomer.has(c.salesforce_account_id)) unitsByCustomer.set(c.salesforce_account_id, { records: 0, units: 0, days: 0 });
    }
    for (const c of (global ? [] : evalCustomers)) {
      const [r, f, inv, gl, ct, us] = await Promise.all([track(get_customer_recon({ customer_id: c.salesforce_account_id })), track(get_findings({ customer_id: c.salesforce_account_id })), track(get_invoice_lines({ customer_id: c.salesforce_account_id })),
        track(get_gl_entries({ customer_id: c.salesforce_account_id })), track(get_contract_terms({ customer_id: c.salesforce_account_id })), track(get_usage_records({ customer_id: c.salesforce_account_id, period: String(run.period_start ?? "2026-10").slice(0, 7) }))]);
      recon.set(c.salesforce_account_id, r.rows[0]); findings.push(...f.rows); terms.set(c.salesforce_account_id, ct.rows); unitsByCustomer.set(c.salesforce_account_id, us.summary);
      facts.addRows("ai.v_customer_recon", r.rows); facts.addRows("ai.v_findings", f.rows); facts.addRows("ai.v_invoice_lines", inv.rows); facts.addRows("ai.v_gl_entries", gl.rows); facts.addRows("ai.v_contract_terms", ct.rows);
      facts.addRows("ai.v_usage_clean", us.rows); facts.addRows("ai.v_usage_clean (summary)", us.summary ? [us.summary] : []);
    }
    if (unassigned) { const u = await track(get_usage_records({ customer_id: "unassigned", period: String(run.period_start ?? "2026-10").slice(0, 7) })); facts.addRows("ai.v_usage_unassigned", u.rows); facts.addRows("ai.v_usage_unassigned (summary)", u.summary ? [u.summary] : []); }
    if (global || /\bcontrols?\b/i.test(hay)) { const c = await track(get_controls()); facts.addRows("ai.v_controls", c.rows); }
    if (global || unassigned) { const f = await track(get_findings({})); findings.splice(0, findings.length, ...f.rows); facts.addRows("ai.v_findings", f.rows); }   // the unassigned workspace finding has no customer, so all findings are read

    // ---- (a)+(b) stated figures vs database ----
    const statedAmounts = [...new Set([...extractDollarAmounts(input.text), ...bareAmounts(input.text)])];
    const statedUnits = [...new Set(extractRunCounts(input.text))]; const statedDates = extractDates(input.text);   // a bare figure like 4526.03 is checked as an amount even without a $ sign
    const cmpA: Compared[] = statedAmounts.map((a) => ({ what: "amount", stated: `$${a}`, ok: facts.amounts.has(a), db: facts.amounts.has(a) ? `$${a}` : undefined, source: facts.amounts.get(a)?.join(", ") }));
    const cmpU: Compared[] = statedUnits.map((u) => ({ what: "run count", stated: `${Number(u).toLocaleString("en-US")} runs`, ok: facts.units.has(u), db: facts.units.has(u) ? u : undefined, source: facts.units.get(u)?.join(", ") }));
    const cmpD: Compared[] = statedDates.map((d) => ({ what: "date", stated: d, ok: facts.dates.has(d), db: facts.dates.has(d) ? d : undefined, source: facts.dates.get(d)?.join(", ") }));

    // ---- (c) UI figure vs database figure ----
    const cmpUi: Compared[] = []; const uiDiffs: { field: string; ui: string; db: string }[] = [];
    const same = (a: unknown, b: unknown) => a != null && b != null && canonicalAmount(String(a)) === canonicalAmount(String(b));
    const pairs: [string, string][] = [["plat_exp_alloc", "platform_expected_alloc"], ["plat_bill_alloc", "platform_billed_alloc"], ["usage_exp", "expected_usage_net"], ["usage_bill", "billed_usage_net"], ["usage_under", "usage_under_billed"], ["usage_over", "usage_over_billed"]];
    for (const u of input.ui?.customers ?? []) {
      const d = recon.get(u.salesforce_account_id); if (!d) continue;
      for (const [uf, df] of pairs) { const ok = same(u[uf], d[df]); cmpUi.push({ what: `${u.customer} ${df}`, ui: String(u[uf]), db: String(d[df]), ok, source: `ui_customers.${uf} vs ai.v_customer_recon.${df}` }); if (!ok) uiDiffs.push({ field: `${u.customer} ${df}`, ui: String(u[uf]), db: String(d[df]) }); }
    }
    for (const u of input.ui?.findings ?? []) {
      const d = findings.find((f) => f.display_id === u.display_id); if (!d || u.amount == null) continue;
      const ok = same(u.amount, d.amount); cmpUi.push({ what: `${u.display_id} amount`, ui: String(u.amount), db: String(d.amount), ok, source: "ui_findings_list.amount vs ai.v_findings.amount" }); if (!ok) uiDiffs.push({ field: `${u.display_id} amount`, ui: String(u.amount), db: String(d.amount) });
    }
    if (global && input.ui?.q1) {
      const t = (await get_totals()).rows[0] ?? {}; const map: Record<string, [string, string][]> = { "Platform subscription": [["expected", "platform_expected_alloc"], ["billed", "platform_billed_alloc"], ["under_billed", "platform_under_billed"], ["over_billed", "platform_over_billed"]],
        "Workflow-run usage": [["expected", "usage_expected_net"], ["billed", "usage_billed_net"], ["under_billed", "usage_under_billed"], ["over_billed", "usage_over_billed"]] };
      for (const row of input.ui.q1) for (const [uf, df] of map[row.stream] ?? []) { const ok = same(row[uf], t[df]); cmpUi.push({ what: `${row.stream} ${df}`, ui: String(row[uf]), db: String(t[df]), ok, source: `ui_overview_q1.${uf} vs ai.v_totals.${df}` }); if (!ok) uiDiffs.push({ field: `${row.stream} ${df}`, ui: String(row[uf]), db: String(t[df]) }); }
    }

    // ---- independent recomputation from clean usage ----
    const cmpR: Compared[] = []; let recomputeDisagrees = false;
    for (const c of evalCustomers) {
      const d = recon.get(c.salesforce_account_id); const ts = terms.get(c.salesforce_account_id) ?? []; const us = unitsByCustomer.get(c.salesforce_account_id);
      if (!d || !us || !run.period_start) continue;
      const rc = recomputeUsage(us.units, ts, String(run.period_start), String(run.period_end_exclusive)); if (!rc) continue;
      const okG = same(rc.gross, d.expected_usage_gross), okA = Number(d.allowance_runs) === rc.allowance, okU = String(d.usage_verified_units ?? "0").split(".")[0] === String(us.units);
      cmpR.push({ what: `${c.customer} expected usage charge`, stated: `$${rc.gross} (recomputed: ${Number(us.units).toLocaleString("en-US")} runs, allowance ${rc.allowance.toLocaleString("en-US")}, ${rc.overageUnits.toLocaleString("en-US")} over)`, db: `$${canonicalAmount(String(d.expected_usage_gross))}`, ok: okG && okA && okU, source: "ai.v_usage_clean + ai.v_contract_terms vs ai.v_customer_recon" });
      if (!(okG && okA && okU)) recomputeDisagrees = true;
    }

    // ---- (d) cited IDs: exist, belong to the customer, support each claim ----
    const inScope = (i: IdInfo) => i.exists && (i.global || scopeIds.size === 0 || global || i.customerIds.some((c) => scopeIds.has(c)));
    const cmpId: Compared[] = Object.values(info).map((i) => ({ what: `${i.kind} ${i.id}`, ok: inScope(i), db: i.exists ? (i.customerIds.length ? `belongs to ${i.customerIds.map((c) => customers.find((x) => x.salesforce_account_id === c)?.customer ?? c).join(", ")}` : i.global ? "global record" : "exists") : "not found", source: i.citation }));
    const claims = splitClaims(input.text); const uncited: string[] = [];
    for (const line of claims) {
      const lineIds = [...new Set([...extractCitations(line), ...extractIds(line)])];
      if (!lineIds.some((id) => info[id] && inScope(info[id]))) uncited.push(line.slice(0, 80));
    }
    const dependsOnContract = claims.some((l) => CONTRACT_WORDS.test(l));
    const hasContractCitation = Object.values(info).some((i) => (i.kind === "contract_document" || i.kind === "contract") && inScope(i) && !!i.citation && /p\.?\s*\d/i.test(i.citation));

    // ---- other rules ----
    const needsInfo = findings.some((f) => f.class === "needs_info" && (global || scopeIds.has(f.salesforce_account_id)));
    const touches = unassigned || needsInfo;
    const notLatest = run.latest_run_id != null && run.snapshot_run_id != null && Number(run.latest_run_id) !== Number(run.snapshot_run_id);

    const f: Facts = { dbConnected: true, amountMismatches: cmpA.filter((c) => !c.ok).map((c) => c.stated!.replace("$", "")), unitMismatches: cmpU.filter((c) => !c.ok).map((c) => c.stated!.replace(" runs", "")), dateMismatches: cmpD.filter((c) => !c.ok).map((c) => c.stated!),
      uiDbDifferences: uiDiffs, uncitedClaims: uncited, dependsOnContract, hasContractCitation, touchesNeedsInfoOrUnassigned: touches, notLatestRun: notLatest, recomputeDisagrees, modelLowered: input.modelLowered };
    const s = scoreAnswer(f);

    const st = (bad: boolean, na = false): Check["status"] => (na ? "na" : bad ? "fail" : "pass");
    const checks: Check[] = [
      { id: "database", label: "Read-only database connection", status: "pass", detail: `${queries.filter((q) => q.by === "verification").length} verification queries, ${queries.filter((q) => q.by === "model").length} by the model` },
      { id: "amounts", label: "Stated amounts match the database", status: st(cmpA.some((c) => !c.ok), !cmpA.length), detail: cmpA.length ? `${cmpA.filter((c) => c.ok).length} of ${cmpA.length} matched${cmpA.some((c) => !c.ok) ? ": the answer is blocked" : ""}` : "No dollar amounts stated", compared: cmpA },
      { id: "units", label: "Stated run counts match the database", status: st(cmpU.some((c) => !c.ok), !cmpU.length), detail: cmpU.length ? `${cmpU.filter((c) => c.ok).length} of ${cmpU.length} matched` : "No run counts stated", compared: cmpU },
      { id: "dates", label: "Stated dates appear in the database rows", status: st(cmpD.some((c) => !c.ok), !cmpD.length), detail: cmpD.length ? `${cmpD.filter((c) => c.ok).length} of ${cmpD.length} found (−15 each if not)` : "No dates stated", compared: cmpD },
      { id: "ui_vs_db", label: "UI figures equal the database figures", status: st(uiDiffs.length > 0, !cmpUi.length), detail: cmpUi.length ? `${cmpUi.filter((c) => c.ok).length} of ${cmpUi.length} fields equal${uiDiffs.length ? " (−40)" : ""}` : "No UI figures were read for this answer", compared: cmpUi },
      { id: "citations", label: "Cited IDs exist and belong to the customer discussed", status: st(cmpId.some((c) => !c.ok), !cmpId.length), detail: cmpId.length ? `${cmpId.filter((c) => c.ok).length} of ${cmpId.length} valid` : "No IDs cited", compared: cmpId },
      { id: "claims", label: "Every claim has a valid cited ID", status: st(uncited.length > 0, !claims.length), detail: claims.length ? `${claims.length - uncited.length} of ${claims.length} claims cited${uncited.length ? ` (−15 each)` : ""}${uncited.length ? ": " + uncited.map((u) => `"${u}…"`).join("; ") : ""}` : "No claims to check" },
      { id: "contract", label: "Contract citation (file and page) where terms are used", status: st(dependsOnContract && !hasContractCitation, !dependsOnContract), detail: dependsOnContract ? (hasContractCitation ? "A contract document with file and page is cited" : "Contract terms are used but no contract file and page is cited (−15)") : "The answer does not depend on contract terms" },
      { id: "recompute", label: "Independent recomputation from clean usage", status: st(recomputeDisagrees, !cmpR.length), detail: cmpR.length ? `${cmpR.filter((c) => c.ok).length} of ${cmpR.length} customers agree${recomputeDisagrees ? " (−40)" : ""}` : "No customer usage to recompute", compared: cmpR },
      { id: "run", label: "Data is from the latest run", status: st(notLatest), detail: `Snapshots reflect run #${run.snapshot_run_id ?? "?"}; latest run is #${run.latest_run_id ?? "?"}${notLatest ? " (−20)" : ""}` },
      { id: "cap", label: "Needs-info or unassigned usage in scope", status: touches ? "info" : "pass", detail: touches ? `${unassigned ? "The answer touches the unassigned workspace. " : ""}${needsInfo ? "A customer in scope has a Needs-info finding. " : ""}Score capped at 75.` : "None in scope" },
    ];
    const sources: Source[] = Object.values(info).map((i) => ({ id: i.id, kind: i.kind, label: i.citation ? `${i.id}: ${i.citation.split(":")[0]}` : i.id, href: href(i, customers), verified: inScope(i), detail: i.exists ? (i.citation ?? undefined) : "not found in the database" }));
    return { ...s, dbConnected: true, checks, queries, sources, runId: run.latest_run_id != null ? Number(run.latest_run_id) : null, snapshotRunId: run.snapshot_run_id != null ? Number(run.snapshot_run_id) : null, claims: claims.length,
      scope: { customers: scopeCustomers.map((c) => ({ id: c.salesforce_account_id, name: c.customer })), global, unassigned }, modelNote: input.modelLowered?.reason, modelRaiseIgnored: input.modelRaiseIgnored };
  } catch (e) {
    return noDb(`The read-only database could not be queried: ${e instanceof Error ? e.message : "unknown error"}`);
  }
}
