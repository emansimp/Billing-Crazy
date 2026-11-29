import { rpc, fail } from "@/lib/admin";

// Demo scenario: Product Ops records evidence that an unverified workspace belongs to a customer. This only records the input;
// attribution changes when the next run applies it.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  try {
    await rpc("ui_verify_workspace", { p_workspace: String(b.workspace ?? ""), p_customer: String(b.customer ?? ""), p_evidence_ref: String(b.evidence_ref ?? ""), p_evidence_note: String(b.evidence_note ?? "") });
    return Response.json({ ok: true });
  } catch (e) { return fail(e); }
}
