import { verifyFinding } from "@/lib/ai/answer";

export const maxDuration = 60;

// Confidence for a finding's own plain-language text; the screen uses it to decide whether "Draft request to Billing" is enabled.
export async function GET(req: Request) {
  const finding = new URL(req.url).searchParams.get("finding") ?? "";
  if (!/^F-\d{2}$/.test(finding)) return Response.json({ error: "A finding id like F-01 is required" }, { status: 400 });
  const r = await verifyFinding(finding);
  return r ? Response.json(r) : Response.json({ error: "Unknown finding" }, { status: 404 });
}
