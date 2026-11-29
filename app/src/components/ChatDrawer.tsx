"use client";
import { useState } from "react";
import { usePathname } from "next/navigation";
import ChatPanel from "./ChatPanel";

export default function ChatDrawer() {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  if (path === "/") return null;   // the landing page has the chat built in
  return (
    <>
      <button type="button" className="btn btn-p" onClick={() => setOpen((o) => !o)} aria-expanded={open} style={{ position: "fixed", right: 20, bottom: 52, zIndex: 20, boxShadow: "0 2px 8px rgba(0,0,0,.4)" }}>{open ? "Close chat" : "Ask the reconciliation"}</button>
      {open && (
        <div role="dialog" aria-label="Ask the reconciliation" style={{ position: "fixed", right: 20, bottom: 96, width: 380, maxWidth: "calc(100vw - 40px)", height: 480, maxHeight: "calc(100vh - 140px)", background: "var(--surface)", border: "1px solid var(--border-strong)", borderRadius: 10, boxShadow: "0 8px 24px rgba(0,0,0,.5)", zIndex: 20, display: "flex", flexDirection: "column" }}>
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", fontWeight: 700 }}>Ask the reconciliation</div>
          <div style={{ flex: 1, minHeight: 0, padding: 12 }}><ChatPanel /></div>
        </div>
      )}
    </>
  );
}
