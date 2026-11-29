import { rpc, fail } from "@/lib/admin";

// Accept a pending control as a visible exception (a reason is required) or revoke it. A failing control cannot be accepted (enforced in the database too).
export async function POST(req: Request) {
  const { control, by, reason, revoke } = await req.json().catch(() => ({}));
  if (!/^[ABC]\d{1,2}$/.test(String(control ?? ""))) return Response.json({ error: "A control id like B4 is required" }, { status: 400 });
  try {
    if (revoke) await rpc("ui_revoke_control_exception", { p_control: control, p_by: by ?? null });
    else {
      if (!String(reason ?? "").trim()) return Response.json({ error: "A reason is required to accept an exception." }, { status: 400 });
      await rpc("ui_accept_control_exception", { p_control: control, p_by: by ?? null, p_reason: reason });
    }
    return Response.json({ ok: true });
  } catch (e) { return fail(e); }
}
