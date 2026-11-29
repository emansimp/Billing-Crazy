import { after } from "next/server";
import { rpc, fail } from "@/lib/admin";
import { view } from "@/lib/db";

export const maxDuration = 60;

// Demo reset: clears finding decisions (and their history), treatment overrides, entry approvals and any scenario input (then reruns). Source data and run history are untouched.
export async function POST() {
  try {
    const hadScenario = (await view("ui_workspace_verifications", "select=product_account_id").catch(() => [])).length > 0;
    await rpc("ui_reset_demo");
    // A recorded scenario input changes attribution, so resetting it needs a run to put every screen back on the loaded data.
    after(async () => { try { await rpc(hadScenario ? "ui_record_run" : "ui_refresh_snapshots", hadScenario ? { p_commit: process.env.VERCEL_GIT_COMMIT_SHA ?? "local build" } : { p_scope: "journal" }); } catch { /* best-effort */ } });
    return Response.json({ ok: true });
  } catch (e) { return fail(e); }
}
