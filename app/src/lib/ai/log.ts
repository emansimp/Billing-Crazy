import { rpc } from "../admin";
import type { Verification } from "./crossref";

/** Writes one row to ops.ai_answer_log through the service-role RPC (server only). Never throws: logging must not break an answer. */
export async function logAnswer(a: { question: string; answer: string | null; provider: string; verification: Verification; toolsCalled?: { tool: string; params: Record<string, unknown>; ids: string[]; rowCount: number }[]; blocked: boolean }): Promise<number | null> {
  try {
    const v = a.verification;
    const ids = [...new Set([...(a.toolsCalled ?? []).flatMap((t) => t.ids), ...v.sources.map((s) => s.id)])].slice(0, 300);        // IDs only, never row contents
    return await rpc<number>("ui_log_ai_answer", { p: {
      run_id: v.runId, commit_sha: process.env.VERCEL_GIT_COMMIT_SHA ?? "local build", question: a.question,
      tools_called: [...(a.toolsCalled ?? []).map((t) => ({ tool: t.tool, params: t.params, rows: t.rowCount, by: "model" })), ...v.queries.filter((q) => q.by === "verification").map((q) => ({ tool: q.tool, params: q.params, rows: q.rows, by: "verification" }))],
      rows_returned: ids, answer: a.answer, score: v.score, band: v.band, blocked: a.blocked,
      checks_json: v.checks.map((c) => ({ id: c.id, label: c.label, status: c.status, detail: c.detail })), provider: a.provider } });
  } catch { return null; }
}
