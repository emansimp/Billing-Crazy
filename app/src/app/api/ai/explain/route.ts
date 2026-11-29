import { answerFinding } from "@/lib/ai/answer";

export const maxDuration = 60;

// Explain a finding. Server-side only; the text is cross-referenced against the database and scored before it reaches the browser.
export async function POST(req: Request) {
  const { finding } = await req.json().catch(() => ({ finding: "" }));
  if (!/^F-\d{2}$/.test(String(finding))) return Response.json({ error: "A finding id like F-01 is required" }, { status: 400 });
  const r = await answerFinding("explain_finding", String(finding));
  return r ? Response.json(r) : Response.json({ error: "Unknown finding" }, { status: 404 });
}
