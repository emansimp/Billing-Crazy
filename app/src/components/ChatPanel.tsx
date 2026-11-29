"use client";
import { useEffect, useRef, useState } from "react";
import ConfidencePanel from "./ConfidencePanel";
import ReconAvatar from "./ReconAvatar";
import type { Verification } from "@/lib/ai/crossref";

type Msg = { role: "user" | "ai"; text: string; meta?: string; warn?: string[]; v?: Verification };
const DEFAULT_EXAMPLES = ["What is wrong with Cedar Harbor Labs?", "Explain F-02", "What are the totals expected vs billed?", "Which controls are open?", "What is the unassigned workspace?", "Show invoice RC-261101-639373-U"];

/** Conversation UI shared by the landing page (inline) and the floating drawer. Answers come from /api/ai/chat, which reads only the read-only views. */
export default function ChatPanel({ examples = DEFAULT_EXAMPLES, height = "100%" }: { examples?: string[]; height?: number | string }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [configured, setConfigured] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { fetch("/api/ai/status").then((r) => r.json()).then((s) => setConfigured(!!s.configured)).catch(() => undefined); }, []);
  useEffect(() => { if (msgs.length || busy) end.current?.scrollIntoView({ block: "end" }); }, [msgs, busy]);

  async function ask(text: string) {
    const question = text.trim(); if (!question || busy) return;
    setMsgs((m) => [...m, { role: "user", text: question }]); setQ(""); setBusy(true);
    try {
      const res = await fetch("/api/ai/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) });
      const r = await res.json();
      const body = r.text ?? r.fallbackText ?? r.error ?? (r.blocked ? "This answer was blocked because a figure in it is not in the database." : "No answer");
      const meta = r.blocked ? "Output blocked by the amount check; showing the guard-checked template answer" : r.provider === "template" ? "AI not configured: answered from fixed lookups of the app's data" : `Answered by ${r.provider}`;
      setMsgs((m) => [...m, { role: "ai", text: body, meta: `${meta}${r.checks ? ` · ${r.checks.amounts} amounts and ${r.checks.citations} citations checked` : ""}`, warn: r.blocked ? r.warnings : undefined, v: r.verification }]);
    } catch { setMsgs((m) => [...m, { role: "ai", text: "Recon could not answer that question." }]); }
    setBusy(false);
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", height, minHeight: 0 }}>
      <div className="muted" style={{ fontSize: 12, padding: "0 0 8px" }}>Limited to the app&apos;s data. {configured ? "A real AI provider phrases the answer." : "AI not configured: answers come from fixed lookups."} Figures always come from the calculation.</div>
      <div style={{ flex: 1, overflowY: "auto", padding: "4px 2px", display: "flex", flexDirection: "column", gap: 10, minHeight: 0 }}>
        {msgs.length === 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{examples.map((e) => <button key={e} className="btn" type="button" style={{ fontSize: 12, padding: "5px 8px" }} onClick={() => ask(e)}>{e}</button>)}</div>}
        {msgs.map((m, i) => (
          <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: m.role === "ai" ? "100%" : "92%", background: m.role === "user" ? "var(--accent-bg)" : "var(--surface-2)", borderRadius: 8, padding: "8px 10px", whiteSpace: "pre-wrap", fontSize: 13 }}>
            {m.role === "ai" && <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4, fontWeight: 700, fontSize: 12 }}><ReconAvatar size={18} />Recon</div>}
            {m.text}
            {m.warn && <ul style={{ color: "var(--err-fg)", margin: "6px 0 0 16px" }}>{m.warn.map((w, k) => <li key={k}>{w}</li>)}</ul>}
            {m.meta && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{m.meta}</div>}
            {m.v && <ConfidencePanel v={m.v} compact={m.v.band === "High"} />}
          </div>
        ))}
        {busy && <div className="muted" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}><ReconAvatar size={16} />Recon is looking up the data…</div>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} style={{ display: "flex", gap: 6, paddingTop: 10 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask Recon about a customer, finding, invoice…" aria-label="Ask Recon a question" maxLength={300} style={{ flex: 1, padding: "8px 10px", border: "1px solid var(--border-strong)", borderRadius: 6, fontFamily: "inherit", fontSize: 13 }} />
        <button className="btn btn-p" type="submit" disabled={busy || !q.trim()}>Ask</button>
      </form>
    </div>
  );
}
