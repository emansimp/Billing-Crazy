import { answerQuestion } from "@/lib/ai/answer";

export const maxDuration = 60;

// Ask Recon (the in-app AI assistant). The answer is built from the read-only UI views (and, with a provider key, fixed read-only database tools), then the server
// cross-references every stated figure against the database and returns a deterministic confidence score with the checks behind it.
export async function POST(req: Request) {
  const { question } = await req.json().catch(() => ({ question: "" }));
  const q = String(question ?? "").trim().slice(0, 300);
  if (!q) return Response.json({ error: "Ask a question" }, { status: 400 });
  return Response.json(await answerQuestion(q));
}
