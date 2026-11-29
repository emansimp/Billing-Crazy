"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

type Opt = { id: string; label: string };
export default function ScenarioForm({ workspaces, customers, active }: { workspaces: Opt[]; customers: Opt[]; active: { product_account_id: string; customer: string; evidence_ref: string; evidence_note: string }[] }) {
  const router = useRouter();
  const willow = customers.find((c) => c.label.startsWith("Willow"))?.id ?? customers[0]?.id ?? "";
  const [ws, setWs] = useState(workspaces[0]?.id ?? "");
  const [cust, setCust] = useState(willow);
  const [ref, setRef] = useState("DEMO-PO-001");
  const [note, setNote] = useState("Product Ops confirms this workspace belongs to Willow Passage (scenario input typed in the demo; not from the contest source files).");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const field = { padding: "8px 10px", border: "1px solid var(--border-strong)", borderRadius: 6, fontFamily: "inherit", fontSize: 13, width: "100%", boxSizing: "border-box" as const };
  async function post(path: string, body: unknown, ok: string) {
    setBusy(true); setMsg(null);
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setMsg({ ok: false, text: j.error ?? "Could not save" }); else { setMsg({ ok: true, text: ok }); router.refresh(); }
  }
  if (!workspaces.length && !active.length) return <div className="muted">No unverified workspaces in the loaded data.</div>;
  return (
    <div>
      {active.map((a) => (
        <div key={a.product_account_id} style={{ background: "var(--warn-bg)", border: "1px solid var(--warn-border)", borderRadius: 8, padding: 12, marginBottom: 12 }}>
          <b>Scenario input recorded:</b> workspace <code>{a.product_account_id}</code> verified as {a.customer}. Evidence {a.evidence_ref}: {a.evidence_note}
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Not applied yet. Run the reconciliation to apply it; the diff below then shows what changed.</div>
          <button className="btn" type="button" disabled={busy} style={{ marginTop: 8 }} onClick={() => post("/api/scenario/clear", { workspace: a.product_account_id }, "Scenario input removed. Run the reconciliation to return to the loaded data.")}>Remove input</button>
        </div>
      ))}
      {workspaces.length > 0 && (
        <form onSubmit={(e) => { e.preventDefault(); post("/api/scenario/verify", { workspace: ws, customer: cust, evidence_ref: ref, evidence_note: note }, "Saved. Now run the reconciliation to apply it."); }}
          style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <label><div className="lbl">Unverified workspace</div><select value={ws} onChange={(e) => setWs(e.target.value)} style={field}>{workspaces.map((w) => <option key={w.id} value={w.id}>{w.id} · {w.label}</option>)}</select></label>
          <label><div className="lbl">Verified as customer</div><select value={cust} onChange={(e) => setCust(e.target.value)} style={field}>{customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
          <label><div className="lbl">Evidence reference (required)</div><input value={ref} onChange={(e) => setRef(e.target.value)} style={field} maxLength={80} /></label>
          <label style={{ gridColumn: "1 / -1" }}><div className="lbl">Evidence note (required)</div><textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} style={field} maxLength={400} /></label>
          <div><button className="btn btn-p" type="submit" disabled={busy || !ref.trim() || !note.trim()}>{busy ? "Saving…" : "Record verification"}</button></div>
        </form>
      )}
      {msg && <div role="status" style={{ marginTop: 10, color: msg.ok ? "var(--ok-fg)" : "var(--err-fg)" }}>{msg.text}</div>}
    </div>
  );
}
