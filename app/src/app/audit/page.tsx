import { view } from "@/lib/db";
import { Chip } from "@/components/Chip";

export const dynamic = "force-dynamic";
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Denver", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " MT";
const tone: Record<string, "ok" | "info" | "err"> = { High: "ok", Medium: "info", Low: "err" };

export default async function Audit() {
  const rows: any[] = await view("ui_ai_answer_log", "select=*&order=id.desc&limit=20").catch(() => []);
  return (
    <div style={{ padding: "24px 32px 32px", display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700 }}>AI audit</h1>
        <div className="muted" style={{ marginTop: 4 }}>The last 20 AI answers: the question, the tools and queries used, the IDs of the rows returned (never their contents), the score and the checks. Written by the server only.</div>
      </div>
      <section className="card">
        {rows.length === 0 ? <div style={{ padding: 20 }} className="muted">No AI answers have been logged yet. Ask a question on the home page or open a finding.</div> : (
          <div style={{ overflowX: "auto" }}>
            <table className="t">
              <thead><tr><th>#</th><th>When</th><th>Run</th><th>Commit</th><th>Provider</th><th>Question</th><th>Score</th><th>Tools called</th><th>Rows returned (IDs)</th><th>Answer</th><th>Checks</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const failed = (r.checks_json ?? []).filter((c: any) => c.status === "fail");
                  return (
                    <tr key={r.id}>
                      <td>{r.id}</td><td style={{ whiteSpace: "nowrap" }}>{when(r.created_at)}</td><td>{r.run_id ? `#${r.run_id}` : ""}</td><td className="mono">{String(r.commit_sha ?? "").slice(0, 7)}</td><td>{r.provider}</td>
                      <td style={{ maxWidth: 220 }}>{r.question}</td>
                      <td style={{ whiteSpace: "nowrap" }}><Chip tone={tone[r.band] ?? "gray"}>{r.band} {r.score}</Chip>{r.blocked && <div style={{ color: "var(--err-fg)", fontSize: 11 }}>blocked</div>}</td>
                      <td style={{ maxWidth: 200, fontSize: 12 }}>{(r.tools_called ?? []).length} calls<div className="muted">{[...new Set((r.tools_called ?? []).map((t: any) => `${t.tool}${t.by === "model" ? " (model)" : ""}`))].slice(0, 6).join(", ")}</div></td>
                      <td style={{ maxWidth: 220, fontSize: 12 }}>{(r.rows_returned ?? []).length} IDs<div className="muted mono" style={{ wordBreak: "break-all" }}>{(r.rows_returned ?? []).slice(0, 6).join(", ")}{(r.rows_returned ?? []).length > 6 ? "…" : ""}</div></td>
                      <td style={{ maxWidth: 320, fontSize: 12 }}><details><summary style={{ cursor: "pointer" }}>{String(r.answer ?? "").slice(0, 70)}{String(r.answer ?? "").length > 70 ? "…" : ""}</summary><div style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{r.answer}</div></details></td>
                      <td style={{ fontSize: 12 }}>{failed.length ? <span style={{ color: "var(--err-fg)" }}>{failed.length} failed: {failed.map((c: any) => c.label).join("; ")}</span> : <span style={{ color: "var(--ok-fg)" }}>all passed or n/a</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
