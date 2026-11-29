"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * One small control used on two pages:
 *  - kind "open_item": Mark resolved (note required) / Reopen
 *  - kind "control":   Accept as exception (reason required) / Revoke
 * The name is optional free text (no sign-in in this build) and is remembered in this browser.
 */
export default function CloseAction({ kind, id, state, actedBy, note }: { kind: "open_item" | "control"; id: string; state: "open" | "done"; actedBy?: string | null; note?: string | null }) {
  const router = useRouter();
  const [show, setShow] = useState(false);
  const [by, setBy] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { try { setBy(localStorage.getItem("reviewer") ?? ""); } catch { /* optional */ } }, []);
  const isItem = kind === "open_item";
  const path = isItem ? "/api/close/resolve" : "/api/close/exception";
  const label = isItem ? { go: "Mark resolved", field: "How was it resolved? (required)", done: "Resolved", undo: "Reopen" } : { go: "Accept as exception", field: "Reason for accepting it as an open exception (required)", done: "Accepted as an exception", undo: "Revoke exception" };

  async function send(body: Record<string, unknown>) {
    setBusy(true); setMsg(null);
    try { localStorage.setItem("reviewer", by); } catch { /* optional */ }
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ by, ...body }) });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setMsg(j.error ?? "Could not save"); else { setShow(false); setText(""); router.refresh(); }
  }
  const idKey = isItem ? "ref" : "control";
  if (state === "done") {
    return (
      <div style={{ fontSize: 12 }}>
        <div style={{ color: "var(--ok-fg)", fontWeight: 600 }}>{label.done}{actedBy ? ` by ${actedBy}` : ""}</div>
        {note && <div className="muted">{note}</div>}
        {actedBy && <button className="btn" type="button" disabled={busy} style={{ marginTop: 4, fontSize: 12, padding: "3px 8px" }} onClick={() => send({ [idKey]: id, [isItem ? "reopen" : "revoke"]: true })}>{label.undo}</button>}
        {msg && <div style={{ color: "var(--err-fg)" }}>{msg}</div>}
      </div>
    );
  }
  return (
    <div style={{ fontSize: 12, minWidth: 200 }}>
      {!show && <button className="btn" type="button" style={{ fontSize: 12, padding: "4px 9px" }} onClick={() => setShow(true)}>{label.go}</button>}
      {show && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <input value={by} onChange={(e) => setBy(e.target.value)} placeholder="Your name (optional)" aria-label="Your name" style={{ padding: "6px 8px", border: "1px solid var(--border-strong)", borderRadius: 6, fontFamily: "inherit", fontSize: 12 }} />
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder={label.field} aria-label={label.field} maxLength={400} style={{ padding: "6px 8px", border: `1px solid ${text.trim() ? "var(--border-strong)" : "var(--err-border)"}`, borderRadius: 6, fontFamily: "inherit", fontSize: 12 }} />
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn btn-p" type="button" disabled={busy || !text.trim()} style={{ fontSize: 12, padding: "4px 9px" }} onClick={() => send({ [idKey]: id, [isItem ? "note" : "reason"]: text })}>{busy ? "Saving…" : "Save"}</button>
            <button className="btn" type="button" disabled={busy} style={{ fontSize: 12, padding: "4px 9px" }} onClick={() => { setShow(false); setMsg(null); }}>Cancel</button>
          </div>
        </div>
      )}
      {msg && <div style={{ color: "var(--err-fg)", marginTop: 4 }}>{msg}</div>}
    </div>
  );
}
