"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
const items = [["/", "Home"], ["/overview", "Close overview"], ["/reconciliation", "Reconciliation"], ["/journal", "Journal entries"], ["/invoices", "Invoices"], ["/rerun", "Rerun & scenario"]] as const;
export default function Nav() {
  const p = usePathname();
  const active = (href: string) => (href === "/" ? p === "/" : href === "/overview" ? p.startsWith("/overview") || p.startsWith("/findings") : p.startsWith(href));
  return (
    <nav className="side">
      <div style={{ padding: "4px 12px 18px" }}>
        <div style={{ fontWeight: 700, fontSize: 16, color: "var(--text)", display: "flex", alignItems: "center" }}><span className="logo" aria-hidden="true">B</span>Billing Review</div>
        <div style={{ fontSize: 12, color: "var(--muted)" }}>RelayCloud · October 2026 close</div>
      </div>
      {items.map(([href, label]) => <Link key={href} href={href} className={`nav${active(href) ? " active" : ""}`}>{label}</Link>)}
    </nav>
  );
}
