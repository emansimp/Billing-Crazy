import { aiQuery, ROW_LIMIT } from "./aidb";

/**
 * Fixed tools the model can call (no free-form SQL). Each wraps one parameterized query over a view in schema ai
 * and returns its rows with the source row / document IDs. The server runs the same tools itself when it cross-references an answer.
 */
export type ToolResult = { tool: string; params: Record<string, unknown>; sql: string; rowCount: number; rows: any[]; ids: string[]; ms: number; summary?: any; error?: string };
export type Customer = { salesforce_account_id: string; customer: string; account_name: string; stripe_customer_id: string; netsuite_customer_internal_id: string; contract_ids: string | null };

const LIMIT = `limit ${ROW_LIMIT}`;
const uniq = (a: (string | null | undefined)[]) => [...new Set(a.filter((x): x is string => !!x))];
const iso = (d: any) => (d instanceof Date ? d.toISOString().slice(0, 10) : d == null ? null : String(d).slice(0, 10));

let customerCache: { at: number; rows: Customer[] } | null = null;
export async function listCustomers(): Promise<Customer[]> {
  if (customerCache && Date.now() - customerCache.at < 60_000) return customerCache.rows;
  const r = await aiQuery<Customer>(`select salesforce_account_id, customer, account_name, stripe_customer_id, netsuite_customer_internal_id, contract_ids from ai.v_customers order by customer ${LIMIT}`);
  customerCache = { at: Date.now(), rows: r.rows };
  return r.rows;
}
export function clearToolCache() { customerCache = null; }

/** Accepts the Salesforce account id, Stripe customer id, NetSuite id, contract id, or an unambiguous part of the customer name. */
export async function resolveCustomer(input: unknown): Promise<Customer | null> {
  const q = String(input ?? "").trim().toLowerCase(); if (!q) return null;
  const all = await listCustomers();
  const exact = all.find((c) => [c.salesforce_account_id, c.stripe_customer_id, c.netsuite_customer_internal_id].some((v) => v?.toLowerCase() === q) || (c.contract_ids ?? "").toLowerCase().split(", ").includes(q));
  if (exact) return exact;
  const byName = all.filter((c) => c.customer.toLowerCase() === q || c.account_name.toLowerCase().startsWith(q) || c.customer.toLowerCase().includes(q));
  return byName.length === 1 ? byName[0] : null;
}

/** Period as YYYY-MM (or "October 2026"); returns [start, end) ISO dates. Defaults to October 2026. */
export function periodRange(p?: unknown): { start: string; end: string; label: string } {
  const s = String(p ?? "2026-10").trim().toLowerCase();
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  let y = 2026, m = 10;
  const iso = s.match(/^(\d{4})-(\d{2})/);
  if (iso) { y = Number(iso[1]); m = Number(iso[2]); }
  else { const mi = months.findIndex((x) => s.startsWith(x)); const yy = s.match(/\b(20\d{2})\b/); if (mi >= 0) m = mi + 1; if (yy) y = Number(yy[1]); }
  const pad = (n: number) => String(n).padStart(2, "0");
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  return { start: `${y}-${pad(m)}-01`, end: `${ny}-${pad(nm)}-01`, label: `${y}-${pad(m)}` };
}

async function run(tool: string, params: Record<string, unknown>, sql: string, values: unknown[], idsOf: (rows: any[]) => string[], summary?: Promise<{ sql: string; row: any } | null>): Promise<ToolResult> {
  const r = await aiQuery(sql, values);
  const s = summary ? await summary : null;
  return { tool, params, sql: sql.replace(/\s+/g, " ").trim(), rowCount: r.rows.length, rows: r.rows, ids: idsOf(r.rows), ms: r.ms, summary: s?.row };
}
const unknownCustomer = (tool: string, params: Record<string, unknown>): ToolResult => ({ tool, params, sql: "", rowCount: 0, rows: [], ids: [], ms: 0, error: `unknown customer ${JSON.stringify(params.customer_id)}` });

export async function get_customer_recon(p: { customer_id: string }): Promise<ToolResult> {
  const c = await resolveCustomer(p.customer_id); if (!c) return unknownCustomer("get_customer_recon", p);
  return run("get_customer_recon", { customer_id: c.salesforce_account_id }, `select * from ai.v_customer_recon where salesforce_account_id = $1 ${LIMIT}`, [c.salesforce_account_id],
    (rows) => uniq([c.salesforce_account_id, c.stripe_customer_id, ...(c.contract_ids ?? "").split(", "), ...rows.flatMap((r) => [...String(r.usage_invoice_numbers ?? "").split(", "), ...String(r.platform_invoice_numbers ?? "").split(", ")])]));
}
export async function get_findings(p: { customer_id?: string }): Promise<ToolResult> {
  let id: string | null = null;
  if (p.customer_id) { const c = await resolveCustomer(p.customer_id); if (!c) return unknownCustomer("get_findings", p); id = c.salesforce_account_id; }
  return run("get_findings", { customer_id: id }, `select finding_id, display_id, check_code, salesforce_account_id, customer, stream, class, direction, amount, contract_citation, detail, recommended_action from ai.v_findings where ($1::text is null or salesforce_account_id = $1) order by display_id nulls last, finding_id ${LIMIT}`, [id],
    (rows) => uniq(rows.flatMap((r) => [r.display_id, r.finding_id])));
}
export async function get_usage_records(p: { customer_id: string; period?: string }): Promise<ToolResult> {
  const per = periodRange(p.period);
  const unassigned = String(p.customer_id).toLowerCase() === "unassigned";
  const c = unassigned ? null : await resolveCustomer(p.customer_id); if (!unassigned && !c) return unknownCustomer("get_usage_records", p);
  const view = unassigned ? "ai.v_usage_unassigned" : "ai.v_usage_clean";
  const where = unassigned ? "service_date >= $1 and service_date < $2" : "salesforce_account_id = $3 and attribution = 'verified' and service_date >= $1 and service_date < $2";
  const values = unassigned ? [per.start, per.end] : [per.start, per.end, c!.salesforce_account_id];
  const sumSql = `select count(*) as records, coalesce(sum(units), 0) as units, count(distinct service_date) as days from ${view} where ${where} ${LIMIT}`;
  const summary = aiQuery(sumSql, values).then((r) => ({ sql: sumSql, row: r.rows[0] }));
  return run("get_usage_records", { customer_id: unassigned ? "unassigned" : c!.salesforce_account_id, period: per.label },
    `select record_id, product_account_id, service_date, units from ${view} where ${where} order by service_date, record_id ${LIMIT}`, values, (rows) => rows.map((r) => r.record_id), summary);
}
export async function get_invoice_lines(p: { customer_id: string }): Promise<ToolResult> {
  const c = await resolveCustomer(p.customer_id); if (!c) return unknownCustomer("get_invoice_lines", p);
  return run("get_invoice_lines", { customer_id: c.salesforce_account_id }, `select invoice_number, invoice_id, invoice_status, invoice_date, line_id, description, stream, quantity, unit_price_usd, amount_usd, period_start, period_end from ai.v_invoice_lines where salesforce_account_id = $1 order by invoice_date, invoice_number, line_id ${LIMIT}`, [c.salesforce_account_id],
    (rows) => uniq(rows.flatMap((r) => [r.invoice_number, r.line_id])));
}
export async function get_gl_entries(p: { customer_id: string; account?: string }): Promise<ToolResult> {
  const c = await resolveCustomer(p.customer_id); if (!c) return unknownCustomer("get_gl_entries", p);
  const acct = p.account ? String(p.account) : null;
  return run("get_gl_entries", { customer_id: c.salesforce_account_id, account: acct }, `select internal_id, line_id, transaction_type, document_number, txn_date, posting_period, account_number, debit, credit, memo, created_date from ai.v_gl_entries where salesforce_account_id = $1 and ($2::text is null or account_number = $2) order by txn_date, internal_id, line_id ${LIMIT}`, [c.salesforce_account_id, acct],
    (rows) => uniq(rows.map((r) => r.internal_id)));
}
export async function get_contract_terms(p: { customer_id: string; as_of?: string }): Promise<ToolResult> {
  const c = await resolveCustomer(p.customer_id); if (!c) return unknownCustomer("get_contract_terms", p);
  const asOf = p.as_of && /^\d{4}-\d{2}-\d{2}$/.test(p.as_of) ? p.as_of : null;
  return run("get_contract_terms", { customer_id: c.salesforce_account_id, as_of: asOf }, `select version_id, contract_id, source_document_id, document_filename, version_no, version_type, effective_from, effective_to_exclusive, billing_frequency, platform_fee_annual, platform_billing_amount, included_runs_per_month, overage_rate_per_run, source_citation, signed_date, billing_loaded_date, approval_reference, annual_fee_change from ai.v_contract_terms where salesforce_account_id = $1 and ($2::date is null or (effective_from <= $2::date and $2::date < effective_to_exclusive)) order by version_no ${LIMIT}`, [c.salesforce_account_id, asOf],
    (rows) => uniq(rows.flatMap((r) => [r.source_document_id, r.contract_id])));
}
export async function get_controls(): Promise<ToolResult> {
  return run("get_controls", {}, `select control_id, control_group, control_name, expected, found, status, source, detail from ai.v_controls order by control_id ${LIMIT}`, [], (rows) => rows.map((r) => r.control_id));
}
export async function get_run_info(): Promise<ToolResult> {
  return run("get_run_info", {}, `select latest_run_id, finished_at, git_commit, period, snapshot_run_id, period_start, period_end_exclusive, cutoff_date, proposed_billing_issue_date, journal_date, journal_date_nov from ai.v_run_info ${LIMIT}`, [], (rows) => rows.map((r) => `run #${r.latest_run_id}`));
}
export async function get_totals(): Promise<ToolResult> {
  return run("get_totals", {}, `select * from ai.v_totals ${LIMIT}`, [], () => []);
}

// internal bulk reads used only by the cross-reference for "all customers" answers (not offered to the model)
export async function get_all_recon(): Promise<ToolResult> {
  return run("get_all_recon", {}, `select * from ai.v_customer_recon order by customer ${LIMIT}`, [], (rows) => rows.map((r) => r.salesforce_account_id));
}
export async function get_usage_by_customer(p: { period?: string }): Promise<ToolResult> {
  const per = periodRange(p.period);
  return run("get_usage_by_customer", { period: per.label }, `select salesforce_account_id, count(*) as records, coalesce(sum(units), 0) as units, count(distinct service_date) as days from ai.v_usage_clean where attribution = 'verified' and service_date >= $1 and service_date < $2 group by salesforce_account_id ${LIMIT}`, [per.start, per.end], () => []);
}
export async function get_all_contract_terms(): Promise<ToolResult> {
  return run("get_all_contract_terms", {}, `select version_id, salesforce_account_id, contract_id, source_document_id, version_no, effective_from, effective_to_exclusive, platform_fee_annual, platform_billing_amount, included_runs_per_month, overage_rate_per_run, source_citation from ai.v_contract_terms order by salesforce_account_id, version_no ${LIMIT}`, [], (rows) => uniq(rows.map((r) => r.source_document_id)));
}

type Tool = { name: string; description: string; input_schema: Record<string, unknown>; run: (p: any) => Promise<ToolResult> };
const cust = { type: "string", description: "Customer: Salesforce account id, Stripe customer id, contract id, or the customer name (for example \"Cedar Harbor Labs\")." };
export const TOOLS: Tool[] = [
  { name: "get_customer_recon", description: "Expected vs billed for one customer for the review period: platform and usage separately, with under- and over-billing, allowance, overage and invoice numbers.", input_schema: { type: "object", properties: { customer_id: cust }, required: ["customer_id"] }, run: get_customer_recon },
  { name: "get_findings", description: "Reconciliation findings (F-nn) with class, amount, direction and contract citation. Optionally for one customer.", input_schema: { type: "object", properties: { customer_id: cust } } , run: get_findings },
  { name: "get_usage_records", description: "Verified usage records (one row per record id) for a customer and month, with a records/units/days summary. Pass customer_id \"unassigned\" for the unverified workspace.", input_schema: { type: "object", properties: { customer_id: cust, period: { type: "string", description: "YYYY-MM, default 2026-10" } }, required: ["customer_id"] }, run: get_usage_records },
  { name: "get_invoice_lines", description: "Stripe invoice lines for a customer (invoice number, line id, quantity, unit price, amount, service period).", input_schema: { type: "object", properties: { customer_id: cust }, required: ["customer_id"] }, run: get_invoice_lines },
  { name: "get_gl_entries", description: "NetSuite GL lines for a customer, optionally one account (for example 4010 or 1150).", input_schema: { type: "object", properties: { customer_id: cust, account: { type: "string" } }, required: ["customer_id"] }, run: get_gl_entries },
  { name: "get_contract_terms", description: "Approved contract term versions for a customer (order form and amendment) with the source file and page. Optionally the version in effect on a date.", input_schema: { type: "object", properties: { customer_id: cust, as_of: { type: "string", description: "YYYY-MM-DD" } }, required: ["customer_id"] }, run: get_contract_terms },
  { name: "get_controls", description: "The 19 controls with status.", input_schema: { type: "object", properties: {} }, run: get_controls },
  { name: "get_run_info", description: "The latest run (id, time, commit), the run the UI snapshots reflect, and the close parameters.", input_schema: { type: "object", properties: {} }, run: get_run_info },
  { name: "get_totals", description: "Totals across all customers: expected, billed, under-billed and over-billed for platform and usage.", input_schema: { type: "object", properties: {} }, run: get_totals },
];
export const toolByName = (n: string) => TOOLS.find((t) => t.name === n);

// ---------- ID lookup: does a cited ID exist in the database, and which customer does it belong to? ----------
export type IdInfo = { id: string; kind: string; exists: boolean; customerIds: string[]; global: boolean; file?: string; citation?: string };
const KIND: [RegExp, string][] = [
  [/^F-\d{2}$/, "finding"], [/^RC-\d{6}-\d{5,6}-[PU]$/, "invoice"], [/^in_/, "invoice"], [/^il_/, "invoice_line"], [/^CN-/, "credit_note"], [/^cn_/, "credit_note"], [/^JE-/, "gl_entry"],
  [/^BR-(OCT|NOV)26-JE\d{2}$/, "journal_entry"], [/^ur_/, "usage_record"], [/^pa_/, "workspace"], [/^cus_/, "stripe_customer"], [/^CT-\d+$/, "contract"], [/^(AM-)?OF-\d{4}-\d+$/, "contract_document"],
  [/^MSG-\d{4}-\d+$/, "message"], [/^[ABC]\d{1,2}$/, "control"], [/^CORR-\d+$/, "correction"], [/^O-\d+$/, "open_item"], [/^A-\d+$/, "assumption"], [/^cus?_[0-9a-f]+$/, "stripe_customer"],
];
export const kindOf = (id: string) => KIND.find(([re]) => re.test(id))?.[1] ?? "unknown";

export async function lookupIds(ids: string[]): Promise<{ info: Record<string, IdInfo>; queries: { sql: string; rows: number }[] }> {
  const unique = uniq(ids).slice(0, 60);
  const info: Record<string, IdInfo> = {}; const queries: { sql: string; rows: number }[] = [];
  for (const id of unique) info[id] = { id, kind: kindOf(id), exists: false, customerIds: [], global: false };
  const of = (...kinds: string[]) => unique.filter((i) => kinds.includes(info[i].kind));
  const q = async (sql: string, arr: string[], each: (row: any) => void) => {
    if (!arr.length) return; const r = await aiQuery(sql, [arr]); queries.push({ sql: sql.replace(/\s+/g, " ").trim(), rows: r.rows.length }); r.rows.forEach(each);
  };
  const hit = (id: string | null | undefined, c?: string | null, extra?: Partial<IdInfo>) => { if (!id || !info[id]) return; info[id].exists = true; if (c && !info[id].customerIds.includes(c)) info[id].customerIds.push(c); Object.assign(info[id], extra ?? {}); };
  await q(`select display_id, salesforce_account_id from ai.v_findings where display_id = any($1) ${LIMIT}`, of("finding"), (r) => hit(r.display_id, r.salesforce_account_id));
  await q(`select invoice_number, invoice_id, line_id, salesforce_account_id from ai.v_invoice_lines where invoice_number = any($1) or invoice_id = any($1) or line_id = any($1) ${LIMIT}`, of("invoice", "invoice_line"),
    (r) => { hit(r.invoice_number, r.salesforce_account_id); hit(r.invoice_id, r.salesforce_account_id); hit(r.line_id, r.salesforce_account_id); });
  await q(`select credit_note_number, credit_note_id, salesforce_account_id from ai.v_credit_notes where credit_note_number = any($1) or credit_note_id = any($1) ${LIMIT}`, of("credit_note"), (r) => { hit(r.credit_note_number, r.salesforce_account_id); hit(r.credit_note_id, r.salesforce_account_id); });
  await q(`select internal_id, salesforce_account_id from ai.v_gl_entries where internal_id = any($1) ${LIMIT}`, of("gl_entry"), (r) => hit(r.internal_id, r.salesforce_account_id));
  await q(`select external_id, salesforce_account_id from ai.v_journal_entries where external_id = any($1) ${LIMIT}`, of("journal_entry"), (r) => hit(r.external_id, r.salesforce_account_id));
  await q(`select record_id, salesforce_account_id from ai.v_usage_clean where record_id = any($1) ${LIMIT}`, of("usage_record"), (r) => hit(r.record_id, r.salesforce_account_id));
  await q(`select record_id, null::text as salesforce_account_id from ai.v_usage_unassigned where record_id = any($1) ${LIMIT}`, of("usage_record"), (r) => hit(r.record_id, null, { global: true }));
  await q(`select product_account_id, max(salesforce_account_id) as salesforce_account_id from ai.v_usage_clean where product_account_id = any($1) group by product_account_id ${LIMIT}`, of("workspace"), (r) => hit(r.product_account_id, r.salesforce_account_id, { global: !r.salesforce_account_id }));
  await q(`select stripe_customer_id, salesforce_account_id from ai.v_customers where stripe_customer_id = any($1) ${LIMIT}`, of("stripe_customer"), (r) => hit(r.stripe_customer_id, r.salesforce_account_id));
  await q(`select contract_id, source_document_id, salesforce_account_id, source_citation, document_filename from ai.v_contract_terms where contract_id = any($1) or source_document_id = any($1) ${LIMIT}`, of("contract", "contract_document"),
    (r) => { const e = { file: r.document_filename ?? undefined, citation: r.source_citation ?? undefined }; hit(r.contract_id, r.salesforce_account_id, e); hit(r.source_document_id, r.salesforce_account_id, e); });
  await q(`select msg_id, salesforce_account_id from ai.v_approvals where msg_id = any($1) ${LIMIT}`, of("message"), (r) => hit(r.msg_id, r.salesforce_account_id));
  await q(`select approval_reference as msg_id, salesforce_account_id from ai.v_contract_terms where approval_reference = any($1) ${LIMIT}`, of("message"), (r) => hit(r.msg_id, r.salesforce_account_id));
  const msgLeft = of("message").filter((i) => !info[i].exists);
  await q(`select distinct m.id as msg_id, f.salesforce_account_id from unnest($1::text[]) as m(id) join ai.v_findings f on f.evidence like '%' || m.id || '%' ${LIMIT}`, msgLeft, (r) => hit(r.msg_id, r.salesforce_account_id));
  await q(`select control_id from ai.v_controls where control_id = any($1) ${LIMIT}`, of("control"), (r) => hit(r.control_id, null, { global: true }));
  await q(`select ref, salesforce_account_id from ai.v_corrections where ref = any($1) ${LIMIT}`, of("correction"), (r) => hit(r.ref, r.salesforce_account_id));
  await q(`select ref from ai.v_open_items where ref = any($1) ${LIMIT}`, of("open_item"), (r) => hit(r.ref, null, { global: true }));
  for (const id of of("assumption")) { info[id].exists = true; info[id].global = true; }   // the assumptions register is a UI list (A-n); no database view
  return { info, queries };
}
