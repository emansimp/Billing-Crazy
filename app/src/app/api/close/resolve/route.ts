import { rpc, fail } from "@/lib/admin";

// Mark an open item resolved (a note is required) or reopen it. No sign-in in this build: the name is free text and is recorded with the action.
export async function POST(req: Request) {
  const { ref, by, note, reopen } = await req.json().catch(() => ({}));
  if (!/^[A-Z]-\d+$/.test(String(ref ?? ""))) return Response.json({ error: "An open item ref like O-7 is required" }, { status: 400 });
  try {
    if (reopen) await rpc("ui_reopen_open_item", { p_ref: ref, p_by: by ?? null });
    else {
      if (!String(note ?? "").trim()) return Response.json({ error: "A note stating how it was resolved is required." }, { status: 400 });
      await rpc("ui_resolve_open_item", { p_ref: ref, p_by: by ?? null, p_note: note });
    }
    return Response.json({ ok: true });
  } catch (e) { return fail(e); }
}
