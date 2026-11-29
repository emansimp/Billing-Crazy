import { providerStatus } from "@/lib/ai/provider";
import { aiDbConfigured } from "@/lib/ai/aidb";

// Tells the UI whether a real provider and the read-only database connection are configured. No key or URL is ever exposed.
export async function GET() {
  return Response.json({ ...providerStatus(), database: aiDbConfigured() });
}
