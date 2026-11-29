import Link from "next/link";
import type { Verification } from "@/lib/ai/crossref";

const BAND: Record<string, { bg: string; fg: string; border: string }> = {
  High: { bg: "var(--ok-bg)", fg: "var(--ok-fg)", border: "#2C6B47" },
  Medium: { bg: "var(--warn-bg)", fg: "var(--warn-fg)", border: "var(--warn-border)" },
  Low: { bg: "var(--err-bg)", fg: "var(--err-fg)", border: "var(--err-border)" },
};
const STATUS: Record<string, { text: string; fg: string }> = { pass: { text: "Passed", fg: "var(--ok-fg)" }, fail: { text: "Failed", fg: "var(--err-fg)" }, info: { text: "Noted", fg: "var(--warn-fg)" }, na: { text: "n/a", fg: "var(--muted)" } };

/** Shows how much to trust an answer: the band and number, the checks behind it with the values compared, the queries run, and the cited sources. */
export default function ConfidencePanel({ v, compact = false }: { v: Verification; compact?: boolean }) {
  const b = BAND[v.band];
  return (
    <div style={{ border: `1px solid ${b.border}`, borderRadius: 8, marginTop: 8, background: "var(--surface)", fontSize: 12 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "8px 10px" }}>
        <span style={{ background: b.bg, color: b.fg, border: `1px solid ${b.border}`, borderRadius: 999, padding: "2px 10px", fontWeight: 700 }}>{v.band} confidence</span>
        <span style={{ fontWeight: 700, fontSize: 14 }}>{v.score}<span className="muted" style={{ fontWeight: 400 }}> / 100</span></span>
        <span className="muted">{v.blocked ? "Answer blocked: a stated figure is not in the database" : v.dbConnected ? `Cross-referenced with the database${v.runId ? ` · run #${v.runId}` : ""}` : "Not cross-referenced"}</span>
      </div>
      {v.band === "Low" && (
        <div role="alert" style={{ background: "var(--err-bg)", color: "var(--err-fg)", padding: "6px 10px", borderTop: "1px solid var(--err-border)", fontWeight: 600 }}>
          Verify before acting. {v.blocked ? "The figures in this answer do not match the database." : v.dbConnected ? "Several checks failed or the data is incomplete." : v.note}
        </div>
      )}
      {v.modelNote && <div className="muted" style={{ padding: "4px 10px" }}>The model lowered the score and said why: {v.modelNote}</div>}
      {v.modelRaiseIgnored && <div className="muted" style={{ padding: "4px 10px" }}>The model tried to state a higher score. Ignored: only code sets the score.</div>}
      <details open={!compact && v.band !== "High"} style={{ borderTop: "1px solid var(--border)" }}>
        <summary style={{ cursor: "pointer", padding: "6px 10px", fontWeight: 600 }}>Checks ({v.checks.filter((c) => c.status === "pass").length} passed, {v.checks.filter((c) => c.status === "fail").length} failed)</summary>
        <div style={{ padding: "0 10px 8px" }}>
          {v.checks.map((c) => (
            <details key={c.id} style={{ borderBottom: "1px solid var(--border-soft)", padding: "4px 0" }}>
              <summary style={{ cursor: c.compared?.length ? "pointer" : "default", listStyle: c.compared?.length ? undefined : "none" }}>
                <span style={{ color: STATUS[c.status].fg, fontWeight: 700, marginRight: 6 }}>{STATUS[c.status].text}</span><b>{c.label}</b> <span className="muted">· {c.detail}</span>
              </summary>
              {c.compared && c.compared.length > 0 && (
                <table className="t" style={{ marginTop: 4, fontSize: 11 }}>
                  <thead><tr><th>Compared</th><th>Stated or UI</th><th>Database</th><th>Source</th><th></th></tr></thead>
                  <tbody>{c.compared.map((x, i) => <tr key={i}><td>{x.what}</td><td className="mono">{x.stated ?? x.ui ?? ""}</td><td className="mono">{x.db ?? <span className="muted">not found</span>}</td><td className="muted">{x.source ?? ""}</td><td style={{ color: x.ok ? "var(--ok-fg)" : "var(--err-fg)", fontWeight: 700 }}>{x.ok ? "match" : "differs"}</td></tr>)}</tbody>
                </table>
              )}
            </details>
          ))}
        </div>
      </details>
      {v.applied.length > 0 && (
        <details style={{ borderTop: "1px solid var(--border)" }}>
          <summary style={{ cursor: "pointer", padding: "6px 10px", fontWeight: 600 }}>How the score was computed</summary>
          <ul style={{ margin: "0 0 8px 28px", padding: 0 }}>{v.applied.map((a, i) => <li key={i}><code>{a.rule}</code>: {a.effect}</li>)}</ul>
          <div className="muted" style={{ padding: "0 10px 8px" }}>Starts at 100 and applies the rules in semantic/policies/confidence.yaml. The model can explain the score and lower it with a reason; it can never raise it.</div>
        </details>
      )}
      <details style={{ borderTop: "1px solid var(--border)" }}>
        <summary style={{ cursor: "pointer", padding: "6px 10px", fontWeight: 600 }}>Queries run ({v.queries.length})</summary>
        <div style={{ padding: "0 10px 8px" }}>
          {v.queries.length === 0 && <div className="muted">No queries were run.</div>}
          {v.queries.map((q, i) => <div key={i} style={{ marginBottom: 4 }}><b>{q.tool}</b> <span className="muted">· {q.by === "model" ? "called by the model" : "server verification"} · {q.rows} rows · {q.ms} ms</span><div className="mono muted" style={{ fontSize: 11, wordBreak: "break-word" }}>{q.sql.slice(0, 260)}{q.sql.length > 260 ? "…" : ""}</div></div>)}
        </div>
      </details>
      {v.sources.length > 0 && (
        <div style={{ borderTop: "1px solid var(--border)", padding: "6px 10px" }}>
          <b>Sources</b>{" "}
          {v.sources.map((s) => (
            <span key={s.id} style={{ marginRight: 10, whiteSpace: "nowrap" }} title={s.detail}>
              {s.href ? <Link href={s.href}>{s.id}</Link> : <span>{s.id}</span>}
              <span style={{ color: s.verified ? "var(--ok-fg)" : "var(--err-fg)" }}> {s.verified ? "✓" : "✗"}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
