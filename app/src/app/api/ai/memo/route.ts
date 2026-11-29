import { answerFinding } from "@/lib/ai/answer";

export const maxDuration = 60;

// Draft a request to Billing or a note to the Controller for one finding. Draft text only; nothing is created or sent.
// A Low confidence score disables the billing request (the screen also disables the button); the server enforces it too.
export async function POST(req: Request) {
  const { finding, kind } = await req.json().catch(() => ({ finding: "", kind: "" }));
  if (!/^F-\d{2}$/.test(String(finding))) return Response.json({ error: "A finding id like F-01 is required" }, { status: 400 });
  if (!["billing", "controller"].includes(kind)) return Response.json({ error: "kind must be billing or controller" }, { status: 400 });
  const r = await answerFinding(kind === "controller" ? "draft_controller_note" : "draft_billing_request", String(finding));
  if (!r) return Response.json({ error: "Unknown finding" }, { status: 404 });
  if (kind === "billing" && !r.draftAllowed) return Response.json({ ...r, text: null, fallbackText: null, error: "Confidence is Low for this finding. Verify the figures before drafting a correction request." }, { status: 200 });
  return Response.json(r);
}
