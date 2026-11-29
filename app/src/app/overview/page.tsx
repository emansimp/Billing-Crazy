import Link from "next/link";
import { view, one } from "@/lib/db";
import { money, cutoffLabel } from "@/lib/format";
import { Chip, ClassChip } from "@/components/Chip";

export const dynamic = "force-dynamic";

const STEP: Record<string, { tone: "ok" | "info" | "err"; label: string }> = { done: { tone: "ok", label: "Done" }, open: { tone: "info", label: "Open" }, blocked: { tone: "err", label: "Blocked" } };
const DECISION: Record<string, { tone: "ok" | "info" | "gray"; label: string }> = { draft: { tone: "gray", label: "Draft" }, more_info_requested: { tone: "info", label: "More info requested" }, valid_explanation_marked: { tone: "ok", label: "Marked valid" }, approved: { tone: "ok", label: "Approved" } };

export default async function CloseOverview({ searchParams }: { searchParams: Promise<{ class?: string }> }) {
  const { class: filter } = await searchParams;
  const [header, steps, summary, dates, counts, findings, corrections, decisionRows, tasks] = await Promise.all([
    one("ui_close_header"), view("ui_close_checklist", "select=*&order=sort_no"), one("ui_close_summary"), view("ui_close_dates", "select=*&order=sort_no"), one("ui_findings_counts"),
    view("ui_findings_list", `select=*&order=sort_no${filter ? `&class=eq.${filter}` : ""}`), view("ui_billing_corrections", "select=*&order=ref"), view("ui_finding_decisions", "select=finding_id,decision"), view("ui_close_tasks", "select=*&order=step_no,seq"),
  ]);
  // decisions are live; the snapshot rows are overlaid with the latest decision (display only)
  const decisions: Record<string, string> = Object.fromEntries(decisionRows.map((d: any) => [d.finding_id, d.decision]));
  const corrStatus = (c: any) => (c.finding_id && decisions[c.finding_id] === "approved" ? "Approved" : c.status);
  const ready = !!summary?.ready_to_close;
  const byStep: Record<number, any[]> = {}; for (const t of tasks) (byStep[t.step_no] ??= []).push(t);
  const next = tasks.filter((t: any) => !t.done).slice(0, 6);
  return (
    <>
      <div style={{ padding: "24px 32px 0", display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-end", justifyContent: "space-between" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700 }}>Close overview</h1>
          <div className="muted" style={{ marginTop: 4 }}>October 2026 close · {header?.customers} customers · Evidence cutoff {header && cutoffLabel(header.cutoff)}</div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Chip tone={ready ? "ok" : "info"}>{ready ? (Number(summary?.exceptions) > 0 ? "Ready to close, with an exception" : "Ready to close") : header?.status_label}</Chip>
          <Link className="btn btn-p" href="/journal">Go to journal entries</Link>
        </div>
      </div>

      <div style={{ padding: "20px 32px 32px", display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
          <section className="card" style={{ flex: "2 1 460px", padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="lbl">Close readiness</div>
            <div><span style={{ fontSize: 34, fontWeight: 700 }}>{summary?.done_steps} of {summary?.total_steps}</span> <span className="muted">steps complete</span></div>
            <div style={{ height: 10, borderRadius: 999, background: "var(--border)", overflow: "hidden" }}><div style={{ width: `${summary?.pct_done ?? 0}%`, height: "100%", background: "var(--accent)" }} /></div>
            <div>{ready ? "Every step is complete. The period can be closed." : <><b>Left to do:</b> <span className="muted">{summary?.left_to_do}.</span></>}</div>
            {Number(summary?.exceptions) > 0 && <div style={{ fontSize: 13 }}><Chip tone="blue">{summary?.exceptions} accepted exception{Number(summary?.exceptions) > 1 ? "s" : ""}</Chip> <span className="muted">{summary?.exception_note}</span></div>}
            <div className="muted" style={{ fontSize: 12 }}>The bar counts finished steps out of {summary?.total_steps}. A step is finished when all of its tasks below are done. Decide findings on their own pages, approve entries on Journal entries, and resolve open items or accept a control exception on the Reconciliation pages.</div>
            {!ready && next.length > 0 && (
              <div style={{ borderTop: "1px solid var(--border-soft)", paddingTop: 10 }}>
                <div className="lbl">Next actions · {summary?.open_tasks} tasks left</div>
                <ul style={{ margin: "8px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
                  {next.map((t: any, i: number) => (
                    <li key={i} style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                      <span className="chip c-gray" style={{ flex: "0 0 auto" }}>{t.owner}</span>
                      <Link href={t.href} style={{ color: "var(--text)", textDecoration: "none" }}>{t.task}</Link>
                    </li>
                  ))}
                </ul>
                <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>The full list is under each step in the checklist below.</div>
              </div>
            )}
            {Number(summary?.blocked_steps) > 0 && <div style={{ color: "var(--err-fg)", fontWeight: 600 }}>{summary?.blocked_steps} step(s) are blocked and need attention first.</div>}
            <div className="muted" style={{ fontSize: 12 }}>Nothing is posted from this app. The Controller approves corrections and entries; the NetSuite file is only a draft until then.</div>
          </section>
          <section className="card" style={{ flex: "1 1 320px", padding: 20 }}>
            <div className="lbl">Key dates</div>
            <table className="t" style={{ marginTop: 8 }}><tbody>
              {dates.map((d: any) => <tr key={d.label}><td><div style={{ fontWeight: 600 }}>{d.label}</div><div className="muted" style={{ fontSize: 12 }}>{d.note}</div></td><td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{d.value}</td></tr>)}
            </tbody></table>
          </section>
        </div>

        <section className="card">
          <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border)" }}>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Close checklist</h2>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>What has to be true before October is closed, who owns it, and what is still open. It updates as decisions and approvals are recorded.</div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="t">
              <thead><tr><th>#</th><th>Step</th><th>Status</th><th>Progress</th><th>What is left</th><th>Owner</th><th></th></tr></thead>
              <tbody>
                {steps.map((s: any) => (
                  <tr key={s.sort_no}>
                    <td>{s.sort_no}</td><td style={{ fontWeight: 600 }}>{s.step}</td>
                    <td><Chip tone={STEP[s.status]?.tone ?? "gray"}>{STEP[s.status]?.label ?? s.status}</Chip></td>
                    <td style={{ whiteSpace: "nowrap" }}>{s.progress}</td><td style={{ maxWidth: 460 }}>
                      <div className="muted">{s.detail}</div>
                      {byStep[s.sort_no]?.length > 0 && (
                        <details style={{ marginTop: 4 }}>
                          <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 600 }}>{byStep[s.sort_no].filter((t: any) => !t.done).length} of {byStep[s.sort_no].length} tasks open</summary>
                          <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                            {byStep[s.sort_no].map((t: any, i: number) => (
                              <li key={i} style={{ display: "flex", gap: 8 }}>
                                <span style={{ color: t.done ? "var(--ok-fg)" : "var(--muted)", flex: "0 0 auto", fontWeight: 700 }}>{t.done ? "✓" : "○"}</span>
                                <span><Link href={t.href} style={{ color: t.done ? "var(--muted)" : "var(--text)", textDecoration: t.done ? "line-through" : "none" }}>{t.task}</Link> <span className="muted">· {t.owner}</span></span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </td><td>{s.owner}</td>
                    <td><Link href={s.href}>Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card" id="findings">
          <div style={{ padding: "16px 20px", display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border)" }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Findings to decide</h2>
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>Open a finding to request more information, mark it valid or approve the recommendation.</div>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <Link href="/overview#findings" style={{ textDecoration: "none" }}><span className="chip c-gray">All {counts?.total}</span></Link>
              <Link href="/overview?class=error#findings" style={{ textDecoration: "none" }}><span className="chip c-err">Error {counts?.errors}</span></Link>
              <Link href="/overview?class=needs_info#findings" style={{ textDecoration: "none" }}><span className="chip c-info">Needs info {counts?.needs_info}</span></Link>
              <Link href="/overview?class=valid_explanation#findings" style={{ textDecoration: "none" }}><span className="chip c-ok">Valid explanation {counts?.valid_explanations}</span></Link>
            </div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="t">
              <thead><tr><th>ID</th><th>Customer</th><th>What we found</th><th>Type</th><th className="num">Amount</th><th>Next step</th><th>Owner</th><th>Decision</th></tr></thead>
              <tbody>
                {findings.map((f: any) => {
                  const d = DECISION[decisions[f.finding_id] ?? "draft"] ?? DECISION.draft;
                  return (
                    <tr key={f.finding_id}>
                      <td><Link href={`/findings/${f.display_id}`}>{f.display_id}</Link></td>
                      <td>{f.customer.startsWith("UNASSIGNED") ? "Unassigned workspace" : f.customer}</td>
                      <td>{f.what_we_found}</td>
                      <td><ClassChip cls={f.class} label={f.class_label} /> {f.direction_label && <span className="chip c-gray">{f.direction_label}</span>}</td>
                      <td className="num">{f.amount_display}</td>
                      <td>{f.next_step}</td><td>{f.owner}</td>
                      <td><Chip tone={d.tone}>{d.label}</Chip></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card" id="corrections">
          <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Billing corrections awaiting approval</h2>
            <span className="muted" style={{ fontSize: 12 }}>Proposed documents carry November issue dates and need Controller approval.</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="t">
              <thead><tr><th>Ref</th><th>Customer</th><th>Document</th><th>Linked to</th><th className="num">Amount</th><th>Status</th></tr></thead>
              <tbody>
                {corrections.map((c: any) => (
                  <tr key={c.ref}><td>{c.ref}</td><td>{c.customer}</td><td>{c.document}</td><td>{c.linked_to}</td><td className="num">{money(c.amount)}</td>
                    <td><Chip tone={["Already issued", "Approved"].includes(corrStatus(c)) ? "ok" : "info"}>{corrStatus(c)}</Chip></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
