import { view, one } from "@/lib/db";
import RunPanel from "@/components/RunPanel";
import ScenarioForm from "@/components/ScenarioForm";
import ResetDemo from "@/components/ResetDemo";
import { money } from "@/lib/format";

export const dynamic = "force-dynamic";

const LABELS: Record<string, string> = {
  platform_expected_alloc: "Platform expected (October)", platform_billed_alloc: "Platform billed (October)", usage_expected_net: "Usage expected", usage_billed_net: "Usage billed",
  under_billed_usage: "Usage under-billed", over_billed_usage: "Usage over-billed", under_billed_platform: "Platform under-billed", findings: "Findings", entries: "Journal entries",
  journal_debits: "Journal debits", controls_pass: "Controls passing", verified_usage_runs: "Verified usage (runs)", unassigned_usage_runs: "Unassigned usage (runs)",
};
const COUNTS = new Set(["findings", "entries", "controls_pass", "verified_usage_runs", "unassigned_usage_runs"]);
const fmt = (k: string, v: string | null) => (v == null ? "n/a" : COUNTS.has(k) ? Number(v).toLocaleString("en-US") : money(v));
const tone: Record<string, string> = { added: "var(--ok-fg)", removed: "var(--err-fg)", changed: "var(--warn-fg)" };

export default async function Rerun() {
  const [runs, diff, verifs, cands] = await Promise.all([
    view("ui_run_history", "select=*&order=run_id.desc&limit=8"), view("ui_run_diff", "select=*"), view("ui_workspace_verifications", "select=*"), view("ui_scenario_candidates", "select=*&order=label"),
  ]);
  const last = runs[0];
  const lastRun = last ? `Last run #${last.run_id} · ${new Date(last.finished_at).toLocaleString("en-US", { timeZone: "America/Denver", dateStyle: "medium", timeStyle: "short" })} MT · commit ${String(last.git_commit ?? "").slice(0, 7)}` : "No run recorded";
  const metrics = diff.filter((d: any) => d.kind === "metric"), findings = diff.filter((d: any) => d.kind === "finding" && d.change !== "unchanged");
  const changedMetrics = metrics.filter((d: any) => d.change !== "unchanged");
  const workspaces = cands.filter((c: any) => c.kind === "workspace" && !verifs.some((v: any) => v.product_account_id === c.id)).map((c: any) => ({ id: c.id, label: c.label }));
  const customers = cands.filter((c: any) => c.kind === "customer").map((c: any) => ({ id: c.id, label: c.label }));
  const prev = diff[0]?.prev_run, curr = diff[0]?.curr_run;
  return (
    <div style={{ padding: "24px 32px 32px", display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <div><h1 style={{ margin: 0, fontSize: 26, fontWeight: 700 }}>Rerun &amp; scenario</h1>
          <div className="muted" style={{ marginTop: 4 }}>Change an input, rerun, and see exactly what moved against the previous run.</div></div>
        <ResetDemo />
      </div>

      <section className="card" style={{ padding: 20 }}>
        <div className="lbl">Step 1 · Demo scenario</div>
        <h2 style={{ margin: "4px 0 6px", fontSize: 17, fontWeight: 600 }}>Product Ops verifies an unassigned workspace</h2>
        <div className="muted" style={{ marginBottom: 12 }}>Today the workspace is isolated and never assigned by elimination. Recording evidence makes it an input; the next run applies it.</div>
        <ScenarioForm workspaces={workspaces} customers={customers} active={verifs.map((v: any) => ({ product_account_id: v.product_account_id, customer: v.customer, evidence_ref: v.evidence_ref, evidence_note: v.evidence_note }))} />
      </section>

      <section className="card" style={{ padding: 20 }}>
        <div className="lbl">Step 2 · Rerun</div>
        <RunPanel lastRun={lastRun} />
      </section>

      <section className="card">
        <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border)" }}>
          <div className="lbl">Step 3 · What changed</div>
          <h2 style={{ margin: "4px 0 0", fontSize: 16, fontWeight: 600 }}>{curr ? `Run #${curr} compared with run #${prev}` : "Nothing to compare yet (a second run is needed)"}</h2>
          {last?.inputs_applied?.length > 0 && <div style={{ marginTop: 6, fontSize: 13 }}>Inputs applied in run #{last.run_id}: {last.inputs_applied.map((a: any) => `${a.workspace} verified as ${a.customer} (${a.evidence_ref})`).join("; ")}</div>}
        </div>
        {curr && (
          <>
            <table className="t">
              <thead><tr><th>Measure</th><th className="num">Run #{prev}</th><th className="num">Run #{curr}</th><th>Change</th></tr></thead>
              <tbody>
                {(changedMetrics.length ? changedMetrics : []).map((d: any) => <tr key={d.item}><td>{LABELS[d.item] ?? d.item}</td><td className="num">{fmt(d.item, d.prev_value)}</td><td className="num">{fmt(d.item, d.curr_value)}</td><td style={{ color: tone.changed }}>changed</td></tr>)}
                {!changedMetrics.length && <tr><td colSpan={4} className="muted">No total changed between these two runs.</td></tr>}
              </tbody>
            </table>
            <div style={{ padding: "12px 20px", borderTop: "1px solid var(--border)", fontWeight: 600 }}>Findings</div>
            <table className="t">
              <thead><tr><th>Finding</th><th>Before</th><th>After</th><th>Change</th></tr></thead>
              <tbody>
                {findings.map((d: any) => <tr key={d.item + d.detail}><td>{d.item}<div className="muted" style={{ fontSize: 12 }}>{d.detail}</div></td><td>{d.prev_value ?? "none"}</td><td>{d.curr_value ?? "none"}</td><td style={{ color: tone[d.change] }}>{d.change}</td></tr>)}
                {!findings.length && <tr><td colSpan={4} className="muted">No finding was added, removed or changed.</td></tr>}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section className="card">
        <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border)" }}><h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Run history</h2></div>
        <table className="t">
          <thead><tr><th>Run</th><th>Finished (MT)</th><th>Commit</th><th>Inputs applied</th><th>Result</th></tr></thead>
          <tbody>{runs.map((r: any) => <tr key={r.run_id}><td>#{r.run_id}</td><td>{new Date(r.finished_at).toLocaleString("en-US", { timeZone: "America/Denver", dateStyle: "medium", timeStyle: "short" })}</td><td><code>{String(r.git_commit ?? "").slice(0, 7)}</code></td><td>{r.inputs_applied?.length ? r.inputs_applied.map((a: any) => `${a.workspace} → ${a.customer}`).join("; ") : "Loaded files only"}</td><td>{r.result}</td></tr>)}</tbody>
        </table>
      </section>
    </div>
  );
}
