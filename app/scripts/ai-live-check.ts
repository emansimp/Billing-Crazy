// Local check of the cross-reference pipeline against the real database WITHOUT the ai_readonly login: queries go through the Supabase
// Management API (as the project owner) instead of AI_DB_URL. Same SQL, same views, same code path otherwise. Not used in production.
// Usage (from app/): SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... npx tsx scripts/ai-live-check.ts [F-01 ...]
import { setAiQuery } from "../src/lib/ai/aidb";
import { verifyAnswer } from "../src/lib/ai/crossref";
import { buildFindingContext, buildChatContext } from "../src/lib/ai/context";
import { TemplateProvider } from "../src/lib/ai/template";
import { view } from "../src/lib/db";

const REF = process.env.SUPABASE_PROJECT_REF!, TOKEN = process.env.SUPABASE_ACCESS_TOKEN!;
const lit = (v: unknown): string => v === null || v === undefined ? "null" : Array.isArray(v) ? `array[${v.map(lit).join(",")}]::text[]` : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const inline = (sql: string, params: unknown[]) => sql.replace(/\$(\d+)/g, (_m, n) => lit(params[Number(n) - 1]));
const useMgmt = process.env.LIVE_VIA !== "pool";   // LIVE_VIA=pool tests the real AI_DB_URL connection instead
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
if (useMgmt) setAiQuery(async (sql, params) => {
  const t0 = Date.now();
  for (let attempt = 0; attempt < 8; attempt++) {
    await sleep(700);   // the Management API is rate limited; the production path (AI_DB_URL through the pooler) is not
    const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "billing-crazy" }, body: JSON.stringify({ query: inline(sql, params) }) });
    const body: any = await r.json();
    if (r.status === 429 || JSON.stringify(body).includes("Throttler")) { await sleep(4000 * (attempt + 1)); continue; }
    if (!r.ok) throw new Error(JSON.stringify(body).slice(0, 300));
    return { rows: body, ms: Date.now() - t0 };
  }
  throw new Error("rate limited");
});
const _unused = async (sql: string, params: unknown[]) => {
  const t0 = Date.now();
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "billing-crazy" }, body: JSON.stringify({ query: inline(sql, params) }) });
  const body: any = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(body).slice(0, 300));
  return { rows: body, ms: Date.now() - t0 };
};
void _unused;

async function uiRows() {
  const [customers, findings, q1] = await Promise.all([view("ui_customers", "select=*"), view("ui_findings_list", "select=display_id,amount,salesforce_account_id"), view("ui_overview_q1", "select=*")]);
  return { customers, findings, q1 } as any;
}
const ids = process.argv.slice(2).filter((a) => /^F-\d\d$/.test(a));
const wanted = ids.length ? ids : Array.from({ length: 15 }, (_, i) => `F-${String(i + 1).padStart(2, "0")}`);
(async () => {
  const ui = await uiRows();
  for (const f of wanted) {
    const ctx = await buildFindingContext(f); if (!ctx) { console.log(f, "no context"); continue; }
    const t = await new TemplateProvider().generate({ promptId: "explain_finding", context: ctx });
    const cust = (ui.findings.find((x: any) => x.display_id === f) as any)?.customer;
    const v = await verifyAnswer({ question: `explain ${f}`, text: t.text, provider: "template", scopeHint: [String(ctx.fields.customer)], ui });
    console.log(`${f} ${ctx.fields.customer}: ${v.band} ${v.score}${v.blocked ? " BLOCKED" : ""} | ${v.applied.map((a) => `${a.rule}:${a.effect}`).join(" | ") || "no deductions"}`);
    for (const c of v.checks) if (c.status === "fail") console.log(`   FAIL ${c.label}: ${c.detail}${c.compared ? " :: " + c.compared.filter((x) => !x.ok).map((x) => `${x.what} ${x.stated ?? x.ui}->${x.db ?? "none"}`).join("; ") : ""}`);
  }
  for (const q of ["What should we have billed for October?", "What is wrong with Cedar Harbor Labs?", "What is the unassigned workspace?", "Which controls are open?", "Explain F-02"]) {
    const ctx = await buildChatContext(q);
    const text = ctx.fields.answer_lines;
    const v = await verifyAnswer({ question: q, text, provider: "template", ui });
    console.log(`CHAT "${q}": ${v.band} ${v.score}${v.blocked ? " BLOCKED" : ""} | scope ${v.scope.global ? "all" : v.scope.customers.map((c) => c.name).join(",") || (v.scope.unassigned ? "unassigned" : "none")} | ${v.applied.map((a) => `${a.rule}:${a.effect}`).join(" | ") || "no deductions"}`);
    for (const c of v.checks) if (c.status === "fail") console.log(`   FAIL ${c.label}: ${c.detail}${c.compared ? " :: " + c.compared.filter((x) => !x.ok).map((x) => `${x.what} ${x.stated ?? x.ui}->${x.db ?? "none"}`).join("; ") : ""}`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
if (process.env.DEBUG_FINDING) {
  (async () => {
    const f = process.env.DEBUG_FINDING!; const ctx = await buildFindingContext(f); const t = await new TemplateProvider().generate({ promptId: "explain_finding", context: ctx! });
    const v = await verifyAnswer({ question: `explain ${f}`, text: t.text, provider: "template", scopeHint: [String(ctx!.fields.customer)], ui: await uiRows() });
    console.log(t.text.slice(0, 1800)); console.log("SCOPE", JSON.stringify(v.scope)); console.log(v.checks.filter((c) => c.id === "cap" || c.id === "claims" || c.id === "contract").map((c) => `${c.id}: ${c.detail}`).join("\n"));
  })();
}
