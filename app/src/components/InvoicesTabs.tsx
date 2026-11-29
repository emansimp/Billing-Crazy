"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
const tabs = [["/invoices", "Register"], ["/invoices/coverage", "Service-period coverage"]] as const;
export default function InvoicesTabs() {
  const p = usePathname();
  const active = (h: string) => (h === "/invoices" ? p === h : p.startsWith(h));
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 14, borderBottom: "1px solid var(--border)" }}>
      {tabs.map(([h, l]) => (
        <Link key={h} href={h} style={{ padding: "9px 14px", textDecoration: "none", fontWeight: 600, fontSize: 13, color: active(h) ? "var(--accent)" : "var(--muted)", borderBottom: active(h) ? "2px solid var(--accent)" : "2px solid transparent", marginBottom: -1 }}>{l}</Link>
      ))}
    </div>
  );
}
