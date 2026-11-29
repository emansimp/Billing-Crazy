"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { money } from "@/lib/format";

// One option from ui_je_options (SQL view over ref.treatment_options, loaded from semantic/policies/treatments.yaml).
type Opt = {
  option_treatment: string; option_label: string; period: "oct" | "nov" | "none"; use_when: string; requires: string[]; is_policy_default: boolean; requires_reason: boolean;
  debit_label: string | null; credit_label: string | null; uses_placeholder_account: boolean; warning: string | null;
};
const PERIOD: Record<string, { text: string; cls: string }> = { oct: { text: "Oct 2026", cls: "c-blue" }, nov: { text: "Nov 2026", cls: "c-info" }, none: { text: "No entry", cls: "c-gray" } };
const input = { padding: "7px 9px", border: "1px solid var(--border-strong)", borderRadius: 6, fontFamily: "inherit", fontSize: 13, boxSizing: "border-box" as const };

export default function TreatmentRow({ line, options }: { line: any; options: Opt[] }) {
  const router = useRouter();
  const [sel, setSel] = useState<string>(line.selected_treatment);
  const [reason, setReason] = useState<string>(line.override_reason ?? "");
  const [ref, setRef] = useState<string>(line.treatment_overridden ? line.approval_ref ?? "" : "");
  const [amount, setAmount] = useState<string>(line.treatment_overridden && line.override_amount ? String(line.override_amount) : "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [by, setBy] = useState("");
  useEffect(() => { setSel(line.selected_treatment); setReason(line.override_reason ?? ""); setRef(line.treatment_overridden ? line.approval_ref ?? "" : ""); setAmount(line.treatment_overridden && line.override_amount ? String(line.override_amount) : ""); },
    [line.selected_treatment, line.override_reason, line.approval_ref, line.override_amount, line.treatment_overridden]);
  useEffect(() => { try { setBy(localStorage.getItem("reviewer") ?? ""); } catch { /* optional */ } }, []);

  const fixed = line.fixed_by_policy;
  const chosen = options.find((o) => o.option_treatment === sel);
  const def = options.find((o) => o.is_policy_default);
  const isOverride = !!chosen && !!def && chosen.option_treatment !== def.option_treatment;
  const needsRef = !!chosen?.requires.includes("approval_ref"), needsAmount = !!chosen?.requires.includes("amount");
  const amt = Number(amount), lineAmt = Number(line.amount);
  const amountOk = !needsAmount || (amt > 0 && amt < lineAmt);
  const complete = reason.trim() && (!needsRef || ref.trim()) && amountOk;
  const dirty = sel !== line.selected_treatment || reason !== (line.override_reason ?? "") || ref !== (line.approval_ref ?? "") || (needsAmount && Number(line.override_amount ?? 0) !== amt);
  const onlyOption = options.length === 1;

  async function call(body: Record<string, unknown>) {
    setBusy(true); setMsg(null);
    try { localStorage.setItem("reviewer", by); } catch { /* optional */ }
    const res = await fetch("/api/journal/treatment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ line_id: line.line_id, by, ...body }) });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setMsg(j.error ?? "Could not save"); else { setMsg("Saved"); router.refresh(); }
  }
  function onChange(v: string) {
    setSel(v); setMsg(null);
    if (def && v === def.option_treatment && line.treatment_overridden) call({ clear: true });   // back to the policy default: no reason needed
  }

  // what the row shows: the applied entry, or a preview of the chosen option while it is not applied yet
  const showing = fixed ? null : chosen;
  const debit = fixed ? line.debit_label : showing?.debit_label, credit = fixed ? line.credit_label : showing?.credit_label;
  const period = fixed ? (line.posts_entry ? line.period : "none") : showing?.period ?? "none";
  const noEntry = !debit;
  return (
    <>
      <tr>
        <td style={{ minWidth: 220 }}>
          <div style={{ fontWeight: 600 }}>{line.adjustment_label}</div>
          <div className="muted" style={{ fontSize: 12 }}>{line.calc_basis}</div>
          {line.approval_ref && !isOverride && line.adjustment_kind === "concession_already_reflected" && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>Approval reference {line.approval_ref}</div>}
        </td>
        <td style={{ minWidth: 250 }}>
          {fixed ? <span className="chip c-gray">Fixed by policy</span> : (
            <select aria-label={`Treatment for ${line.external_id}`} value={sel} disabled={busy || onlyOption} onChange={(e) => onChange(e.target.value)} style={{ ...input, width: "100%", maxWidth: 340 }}>
              {options.map((o) => <option key={o.option_treatment} value={o.option_treatment}>{o.option_label}{o.is_policy_default ? " (default)" : ""}</option>)}
            </select>
          )}
          {fixed && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{line.posts_entry ? "Posts with the contract asset treatment." : "Not used with the selected treatment."}</div>}
          {!fixed && chosen && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{chosen.is_policy_default ? "Policy default. " : ""}{chosen.use_when}</div>}
        </td>
        <td>{noEntry ? <span className="muted">No entry</span> : debit}</td>
        <td>{noEntry ? <span className="muted">No entry</span> : credit}</td>
        <td><span className={`chip ${PERIOD[period]?.cls ?? "c-gray"}`}>{PERIOD[period]?.text ?? period}</span></td>
        <td className="num">{noEntry ? <span className="muted">{money(line.amount)} reference</span> : money(sel === line.selected_treatment || fixed ? line.posted_amount : needsAmount && amountOk && amount ? amt : line.amount)}</td>
      </tr>
      {(line.followup_note || (!fixed && showing?.period === "nov")) && !fixed && (
        <tr><td colSpan={6} className="muted" style={{ fontSize: 12, paddingTop: 0 }}>
          {showing?.period === "nov" && <span><b>Separate November entry:</b> dated in November and excluded from the October entry total. </span>}
          {sel === line.selected_treatment && line.followup_note}
        </td></tr>
      )}
      {line.placeholder_warning && sel === line.selected_treatment && line.posts_entry && (
        <tr><td colSpan={6} style={{ fontSize: 12, color: "var(--warn-fg)", paddingTop: 0 }}>PLACEHOLDER account: {line.placeholder_warning}</td></tr>
      )}
      {!fixed && (isOverride || line.treatment_overridden) && (
        <tr><td colSpan={6} style={{ background: "var(--warn-bg)" }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Override of policy default</div>
          {chosen?.warning && <div style={{ color: "var(--err-fg)", marginBottom: 6 }}>{chosen.warning}</div>}
          {chosen?.uses_placeholder_account && <div style={{ color: "var(--warn-fg)", marginBottom: 6 }}>This treatment uses a PLACEHOLDER account (not in the supplied chart of accounts). Map it to a real NetSuite account before import.</div>}
          {sel !== line.selected_treatment && <div className="muted" style={{ marginBottom: 6, fontSize: 12 }}>Preview only. The entry and the totals change when you apply the override.</div>}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
            {needsRef && (
              <label style={{ flex: "1 1 200px" }}><div className="lbl">Approval reference (required)</div>
                <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. MSG-2026-123" maxLength={80} style={{ ...input, width: "100%", marginTop: 4, borderColor: ref.trim() ? undefined : "var(--err-border)" }} /></label>
            )}
            {needsAmount && (
              <label style={{ flex: "1 1 200px" }}><div className="lbl">Amount to accrue (required)</div>
                <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" placeholder={`more than 0, less than ${money(line.amount)}`} style={{ ...input, width: "100%", marginTop: 4, borderColor: amountOk ? undefined : "var(--err-border)" }} /></label>
            )}
          </div>
          <label className="lbl" htmlFor={`why-${line.line_id}`} style={{ display: "block", marginTop: 8 }}>Reason (required)</label>
          <textarea id={`why-${line.line_id}`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Why is the policy default not right for this line?" style={{ ...input, display: "block", width: "100%", marginTop: 4, borderColor: reason.trim() ? undefined : "var(--err-border)" }} />
          <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button className="btn btn-p" type="button" disabled={busy || !complete || !dirty} onClick={() => call({ treatment: sel, reason, approval_ref: needsRef ? ref : undefined, amount: needsAmount ? amt : undefined })}>Apply override</button>
            {line.treatment_overridden && <button className="btn" type="button" disabled={busy} onClick={() => { setSel(def!.option_treatment); call({ clear: true }); }}>Return to policy default</button>}
            {!complete && <span className="muted" style={{ fontSize: 12 }}>The override is not applied until {[!reason.trim() && "a reason", needsRef && !ref.trim() && "an approval reference", needsAmount && !amountOk && "a valid amount"].filter(Boolean).join(", ")} {[!reason.trim(), needsRef && !ref.trim(), needsAmount && !amountOk].filter(Boolean).length > 1 ? "are" : "is"} entered.</span>}
          </div>
        </td></tr>
      )}
      {msg && <tr><td colSpan={6} className="muted" style={{ fontSize: 12 }} role="status">{msg}</td></tr>}
    </>
  );
}
