import Link from "next/link";
import { view, one } from "@/lib/db";
import { money, cutoffLabel } from "@/lib/format";
import { Chip } from "@/components/Chip";
import ChatPanel from "@/components/ChatPanel";
import ReconAvatar from "@/components/ReconAvatar";
import ResetDemo from "@/components/ResetDemo";

export const dynamic = "force-dynamic";

// The eight monthly checks from semantic/playbooks/next_month_controls.md. `match` picks which of THIS month's findings each check would have caught (IDs come from SQL).
type F = { display_id: string; check_code: string; what_we_found: string; has_october_adjustment: boolean };
const CHECKS: { title: string; how: string; match: (f: F) => boolean }[] = [
  { title: "Amendment load check", how: "Flag any signed amendment with no billing load date before the invoice run.", match: (f) => /not loaded|not reflected/i.test(f.what_we_found) },
  { title: "Expected vs billed, by customer", how: "Compare platform and usage separately for every customer, not totals against last month.", match: (f) => ["platform_variance", "usage_variance"].includes(f.check_code) },
  { title: "Invoice existence", how: "Overage with no invoice is an error; no overage and no invoice is valid.", match: (f) => f.check_code === "missing_usage_invoice" },
  { title: "Rate and quantity vs contract", how: "Check every usage invoice line against the contract rate and the metered overage.", match: (f) => /per run, contract rate|overage runs, metering/i.test(f.what_we_found) },
  { title: "Usage control reconciliation", how: "Reconcile usage rows to the batch controls by date after removing repeated records.", match: () => false },
  { title: "Unverified-usage queue", how: "Keep unowned workspaces isolated, with an owner and a due date for the evidence.", match: (f) => f.check_code === "unassigned_usage" },
  { title: "Accrual vs contract before close", how: "Compare the accrual with the contract so billing corrections and accounting adjustments are decided separately.", match: (f) => f.has_october_adjustment },
  { title: "Later-service invoices", how: "Treat invoices for later service periods as follow-ups, not October differences.", match: (f) => f.check_code === "later_service_platform" },
];

function Section({ n, question, children }: { n: number; question: string; children: React.ReactNode }) {
  return (
    <section className="card" style={{ padding: 24 }}>
      <div className="lbl">Question {n}</div>
      <h2 style={{ margin: "6px 0 16px", fontSize: 22, fontWeight: 600, lineHeight: 1.25 }}>{question}</h2>
      {children}
    </section>
  );
}
const Big = ({ label, value, tone, note }: { label: string; value: string; tone?: string; note?: string }) => (
  <div style={{ border: "1px solid var(--border-soft)", borderRadius: 8, padding: 14, flex: "1 1 140px", minWidth: 0 }}>
    <div className="muted" style={{ fontSize: 12 }}>{label}</div>
    <div style={{ fontSize: 24, fontWeight: 700, color: tone ?? "var(--text)", marginTop: 2 }}>{value}</div>
    {note && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{note}</div>}
  </div>
);


export default async function Landing() {
  const [header, q1, q2, q3, q3s, counts, findings, corrections, ready, ws, gap] = await Promise.all([
    one("ui_close_header"), view("ui_overview_q1", "select=*&order=sort_no"), one("ui_overview_q2"), view("ui_overview_q3", "select=*&order=sort_no"), one("ui_overview_q3_summary"),
    one("ui_findings_counts"), view("ui_findings_list", "select=*&order=sort_no"), view("ui_billing_corrections", "select=*&order=ref"), one("ui_readiness"), one("ui_unassigned_workspace"), one("ui_billing_gap"),
  ]);
  const total = q1.find((r: any) => r.stream === "Total");
  const newCorrections = corrections.filter((c: any) => c.status !== "Already issued");
  const investigate = findings.filter((f: any) => f.class === "needs_info");
  const examples = ["What should we have billed for October?", "Which findings need a billing correction?", "Explain F-01", "What is the unassigned workspace?", "Which controls are open?", "What changes October's books?"];
  return (
    <div style={{ padding: "28px 32px 40px", display: "flex", flexDirection: "column", gap: 24, maxWidth: 1240, width: "100%", boxSizing: "border-box", margin: "0 auto" }}>
      {/* Hero + chat */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 24, alignItems: "stretch" }}>
        <div style={{ flex: "1 1 460px", display: "flex", flexDirection: "column", justifyContent: "center", gap: 16, padding: "12px 0" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Chip tone="gray">RelayCloud · October 2026 close</Chip>
            <Chip tone="info">{header?.status_label}</Chip>
          </div>
          <h1 style={{ margin: 0, fontSize: 44, lineHeight: 1.08, fontWeight: 700, letterSpacing: "-0.01em" }}>Did we bill October correctly? <span style={{ color: "var(--accent)" }}>Here is what we found.</span></h1>
          <p className="muted" style={{ margin: 0, fontSize: 16, maxWidth: 560 }}>
            {header?.customers} customers reconciled to source documents. Every figure on this page is computed in SQL and traces to a source row or contract page. Close cutoff {header && cutoffLabel(header.cutoff)}.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Link className="btn btn-p" href="/overview" style={{ padding: "11px 20px", fontSize: 14 }}>Open close overview</Link>
            <Link className="btn" href="/journal" style={{ padding: "11px 20px", fontSize: 14 }}>Review journal entries</Link>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
            <Big label="Should have billed" value={money(total?.expected)} />
            <Big label="Actually billed" value={money(total?.billed)} />
            <Big label="Under-billed overall" value={money(gap?.billing_gap)} tone="var(--warn-fg)" note="Should have billed minus billed" />
          </div>
          <div style={{ border: "1px solid var(--accent)", borderRadius: 8, padding: 14, background: "var(--accent-bg)" }}>
            <div className="lbl">October revenue adjustment needed</div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginTop: 2 }}>
              <span style={{ fontSize: 28, fontWeight: 700, color: "var(--accent)" }}>{money(q3s?.net_revenue_effect, { sign: true })}</span>
              <span style={{ fontWeight: 600 }}>increases October revenue</span>
              <Chip tone="info">proposed, not yet approved</Chip>
            </div>
            <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
              Revenue was understated because we under-billed and under-accrued. The proposed entries add {money(q3.find((r: any) => r.sort_no === 2)?.amount)} of missed usage and {money(q3.find((r: any) => r.sort_no === 3)?.amount)} of platform revenue, and remove {money(q3.find((r: any) => r.sort_no === 1)?.amount)} where Cedar Harbor was over-billed.
            </div>
            <div style={{ fontSize: 13, marginTop: 8 }}>
              <b>Why it is not the same as the gap:</b> {money(gap?.billing_gap)} under-billed overall{Number(gap?.no_october_entry_amount) !== 0 ? <>, less {money(gap?.no_october_entry_amount)} ({gap?.no_october_entry_customers}) that needs no October entry because the accrual was already right and is fixed by a November invoice</> : null}, equals {money(q3s?.net_revenue_effect)}.
            </div>
          </div>
        </div>
        <section className="card" style={{ flex: "1 1 420px", padding: 20, display: "flex", flexDirection: "column", height: 470, boxSizing: "border-box" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}><ReconAvatar size={26} />Ask Recon</h2>
          </div>
          <div style={{ flex: 1, minHeight: 0 }}><ChatPanel examples={examples} /></div>
        </section>
      </div>

      {/* Question 1 */}
      <Section n={1} question="What should we have billed for October's service, and how does that compare with actual billing?">
        <table className="t">
          <thead><tr><th></th><th className="num">Should have billed</th><th className="num">Actually billed</th><th className="num">Under-billed</th><th className="num">Over-billed</th></tr></thead>
          <tbody>
            {q1.map((r: any) => (
              <tr key={r.stream} style={r.stream === "Total" ? { fontWeight: 700 } : undefined}>
                <td>{r.stream}</td><td className="num">{money(r.expected)}</td><td className="num">{money(r.billed)}</td>
                <td className="num" style={{ color: Number(r.under_billed) > 0 ? "var(--warn-fg)" : undefined }}>{money(r.under_billed)}</td>
                <td className="num" style={{ color: Number(r.over_billed) > 0 ? "var(--err-fg)" : undefined }}>{money(r.over_billed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted" style={{ margin: "12px 0 0", fontSize: 13 }}>Platform and usage stay separate. Under-billing and over-billing are never netted against each other, across customers or across streams. Platform uses a day-based allocation to October; usage is net of issued credits.</p>
        <div style={{ marginTop: 10 }}><Link href="/reconciliation">See every customer</Link></div>
      </Section>

      {/* Question 2 */}
      <Section n={2} question="Which differences require a billing correction, an October accounting adjustment, or more investigation?">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          <Big label="Billing corrections proposed" value={String(newCorrections.length)} tone="var(--accent)" />
          <Big label="October accounting adjustments" value={String(q2?.october_accounting_adjustments)} tone="var(--accent)" />
          <Big label="Need more investigation" value={String(q2?.need_more_information)} tone="var(--warn-fg)" />
          <Big label="Valid explanations, no action" value={String(q2?.valid_explanations)} />
        </div>
        <p className="muted" style={{ margin: "12px 0 18px", fontSize: 13 }}>A billing correction (credit note or supplemental invoice) is not an automatic revenue adjustment. Each has its own approval, and a difference is not an error until the evidence says so.</p>

        <h3 style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 600 }}>Billing corrections</h3>
        <table className="t">
          <thead><tr><th>Ref</th><th>Customer</th><th>Document</th><th>Linked to</th><th className="num">Amount</th><th>Status</th></tr></thead>
          <tbody>{newCorrections.map((c: any) => <tr key={c.ref}><td>{c.ref}</td><td>{c.customer}</td><td>{c.document}</td><td>{c.linked_to}</td><td className="num">{money(c.amount)}</td><td>{c.status}</td></tr>)}</tbody>
        </table>

        <h3 style={{ margin: "20px 0 8px", fontSize: 15, fontWeight: 600 }}>October accounting adjustments</h3>
        <table className="t"><tbody>
          {q3.map((r: any) => <tr key={r.label}><td>{r.label}</td><td className="num">{money(r.amount)}</td></tr>)}
          <tr><td style={{ fontWeight: 600 }}>Revenue adjustment needed, increases October revenue ({q3s?.proposed_entries} proposed entries)</td><td className="num" style={{ fontWeight: 600 }}>{money(q3s?.net_revenue_effect, { sign: true })}</td></tr>
        </tbody></table>
        <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Credit notes reduce AR in November and do not reduce revenue a second time. Nothing is posted from this app; the Controller approves each entry first.</div>

        <h3 style={{ margin: "20px 0 8px", fontSize: 15, fontWeight: 600 }}>Needs more investigation</h3>
        <table className="t">
          <thead><tr><th>ID</th><th>Customer</th><th>What we found</th><th>Next step</th><th>Owner</th></tr></thead>
          <tbody>{investigate.map((f: any) => {
            const unowned = f.check_code === "unassigned_usage";   // plain-language wording for the unowned workspace; the figure is the SQL value
            return (
              <tr key={f.display_id}>
                <td><Link href={`/findings/${f.display_id}`}>{f.display_id}</Link></td>
                <td>{unowned ? <>A workspace we can&apos;t match to a customer<div className="muted" style={{ fontSize: 12 }}>{ws?.product_account_id}</div></> : f.customer}</td>
                <td>{unowned ? `Someone is using the product (${Number(ws?.october_runs).toLocaleString("en-US")} runs in October), but nothing in our records says which customer it belongs to. We have not billed it to anyone.` : f.what_we_found}</td>
                <td>{unowned ? "Ask Product Ops to confirm who owns it. Until we have proof, we leave it out of every customer's numbers rather than guess." : f.next_step}</td>
                <td>{f.owner}</td>
              </tr>
            );
          })}</tbody>
        </table>
        <div style={{ marginTop: 12, display: "flex", gap: 14, flexWrap: "wrap" }}>
          <Link href="/overview#findings">All {counts?.total} findings ({counts?.errors} errors)</Link><Link href="/journal">Journal entries</Link>
        </div>
      </Section>

      {/* Question 3 */}
      <Section n={3} question="How can the team catch these issues next month?">
        <p className="muted" style={{ margin: "0 0 14px" }}>Run these eight checks before each close. Each one is a view that records a result per customer. Under each check are the October findings it raised.</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
          {CHECKS.map((c, i) => {
            const hits = (findings as F[]).filter(c.match);
            return (
              <div key={c.title} style={{ border: "1px solid var(--border-soft)", borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}><span className="stepn">{i + 1}</span><b>{c.title}</b></div>
                <div className="muted" style={{ fontSize: 13 }}>{c.how}</div>
                <div style={{ fontSize: 12, marginTop: "auto", paddingTop: 4 }}>
                  {hits.length ? <><span className="muted">Raised in October: </span>{hits.map((h) => <Link key={h.display_id} href={`/findings/${h.display_id}`} style={{ marginRight: 8, fontWeight: 600 }}>{h.display_id}</Link>)}</> : <span className="muted">No issue found in October</span>}
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ marginTop: 16, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <Chip tone={Number(ready?.pending) + Number(ready?.failed) === 0 ? "ok" : "info"}>{ready?.verified} of {ready?.total} controls verified</Chip>
          {ready?.pending_names && <span className="muted" style={{ fontSize: 13 }}>Open: {ready.pending_names}</span>}
          <Link href="/reconciliation/controls">See all controls</Link>
        </div>
      </Section>
      <section className="card" style={{ padding: 20, display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ flex: "1 1 360px" }}>
          <div className="lbl">Demo</div>
          <div className="muted" style={{ marginTop: 4, fontSize: 13 }}>Clears finding decisions and their history, accounting treatment overrides and entry approvals, so the app returns to its starting state. Source data and run history are untouched.</div>
        </div>
        <ResetDemo />
      </section>
    </div>
  );
}
