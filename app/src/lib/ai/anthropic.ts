import type { AiProvider, AiRequest, AiResult } from "./types";
import { PROMPTS } from "./prompts.generated";
import { extractCitations } from "./ids";

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** Real provider (Anthropic Messages API). Active only when ANTHROPIC_API_KEY is set; nothing else changes. The model only phrases the supplied context. */
export class AnthropicProvider implements AiProvider {
  readonly name = "anthropic";
  constructor(private opts: { apiKey: string; model?: string; fetchImpl?: FetchLike }) {}
  get model() { return this.opts.model ?? "claude-sonnet-5-5"; }

  async generate(req: AiRequest): Promise<AiResult> {
    const p = PROMPTS[req.promptId];
    if (!p) throw new Error(`Unknown prompt template: ${req.promptId}`);
    const missing = p.required.filter((k) => !(k in req.context.fields));
    if (missing.length) throw new Error(`Prompt ${p.id} needs context fields: ${missing.join(", ")}`);
    const f = this.opts.fetchImpl ?? ((url, init) => fetch(url, init));
    const context = { fields: req.context.fields, allowed_ids: req.context.ids };
    const tools = req.tools;
    const system = tools ? `${p.system}\n\nYou can call the provided read-only database tools to check and add detail. Use tool results exactly as returned and cite the IDs they return in [brackets]. If the data looks conflicting or incomplete and your confidence in the answer is lower than the data suggests, add ONE final line: CONFIDENCE_LOWER: <points 1-50> | <short reason>. Never state a confidence score and never try to raise one; the score is computed by the server.` : p.system;
    const instructions = `Write the response now. Format rules: plain sentences only, no markdown (no headings, bullets, bold or tables). Put each fact on its own line and end EVERY line longer than a few words with the supporting ID in [brackets] taken from the context${tools ? " or a tool result" : ""} (for example [F-01]). Use only amounts and run counts that appear verbatim in the context${tools ? " or tool results" : ""}; do not add, subtract or total anything yourself.`;
    const messages: any[] = [{ role: "user", content: `Context (SQL-produced; the only source of facts, figures and IDs):\n${JSON.stringify(context, null, 2)}\n\n${req.question ? `Question: ${req.question}\n\n` : ""}${instructions}` }];
    const toolsCalled: any[] = []; const toolOutputs: string[] = []; let body: any;
    for (let turn = 0; turn < 7; turn++) {
      const res = await f("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": this.opts.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: this.model, max_tokens: 1200, system, messages, ...(tools ? { tools: tools.definitions } : {}) }),
      });
      const raw = await res.text();
      if (!res.ok) throw new Error(`AI provider error ${res.status}: ${raw.slice(0, 200)}`);
      body = JSON.parse(raw);
      const uses = (body.content ?? []).filter((b: { type: string }) => b.type === "tool_use");
      if (!tools || body.stop_reason !== "tool_use" || !uses.length) break;
      messages.push({ role: "assistant", content: body.content });
      const results: any[] = [];
      for (const u of uses) {
        let r: any;
        try { r = await tools.run(u.name, u.input ?? {}); } catch (e) { r = { tool: u.name, params: u.input ?? {}, sql: "", rowCount: 0, rows: [], ids: [], ms: 0, error: e instanceof Error ? e.message : "tool failed" }; }
        toolsCalled.push(r);
        const payload = JSON.stringify(r.error ? { error: r.error } : { rows: r.rows.slice(0, 120), row_count: r.rowCount, ids: r.ids.slice(0, 120), summary: r.summary }).slice(0, 14000);
        toolOutputs.push(payload);
        results.push({ type: "tool_result", tool_use_id: u.id, content: payload });
      }
      messages.push({ role: "user", content: results });
    }
    const text: string = (body.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n").trim();
    if (!text) throw new Error("AI provider returned no text");
    const toolIds = new Set<string>(toolsCalled.flatMap((t) => t.ids ?? []));
    const allowed = new Set([...req.context.ids, ...toolIds]);
    return { text, citedIds: [...new Set(extractCitations(text))].filter((id) => allowed.has(id)), toolsCalled, toolOutput: toolOutputs.join("\n") };
  }
}
