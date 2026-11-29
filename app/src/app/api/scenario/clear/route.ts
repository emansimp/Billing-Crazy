import { rpc, fail } from "@/lib/admin";

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  try { await rpc("ui_clear_workspace_verification", { p_workspace: String(b.workspace ?? "") }); return Response.json({ ok: true }); }
  catch (e) { return fail(e); }
}
