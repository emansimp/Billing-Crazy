import { view } from "../db";
import { buildChatContext, buildFindingContext } from "./context";
import { runAi, type AiResponse } from "./run";
import { getProvider } from "./provider";
import { TemplateProvider } from "./template";
import { verifyAnswer, type UiRow, type Verification } from "./crossref";
import { aiDbConfigured } from "./aidb";
import { TOOLS, toolByName } from "./tools";
import { logAnswer } from "./log";
import type { ToolRunner } from "./types";

/** An answer plus everything the server checked: the score band, the checklist, the queries run and the cited sources. */
export type VerifiedResponse = AiResponse & { verification: Verification; logId: number | null; draftAllowed: boolean };

const toolRunner = (): ToolRunner => ({
  definitions: TOOLS.map(({ name, description, input_schema }) => ({ name, description, input_schema })),
  run: async (name, input) => { const t = toolByName(name); if (!t) throw new Error(`unknown tool ${name}`); return t.run(input); },
});

/** Rows the UI shows (public ui_* snapshots, read with the browser key): the "UI figures" the answer was built from. */
async function uiRows(): Promise<UiRow> {
  const [customers, findings, q1] = await Promise.all([view("ui_customers", "select=*"), view("ui_findings_list", "select=display_id,amount,salesforce_account_id"), view("ui_overview_q1", "select=*")]);
  return { customers, findings, q1 } as UiRow;
}

async function finish(question: string, ai: AiResponse, scopeHint: string[], providerName: string): Promise<VerifiedResponse> {
  const shown = ai.text ?? ai.fallbackText;
  const ui = await uiRows().catch(() => undefined);
  const verification = shown
    ? await verifyAnswer({ question, text: shown, provider: providerName, scopeHint, toolsCalled: ai.toolsCalled, ui, modelLowered: ai.text ? ai.modelLowered : undefined, modelRaiseIgnored: ai.modelRaiseIgnored })
    : await verifyAnswer({ question, text: "", provider: providerName, scopeHint, ui });
  let out: AiResponse = ai;
  if (verification.blocked) {
    // a stated figure is not in the database: the text is withheld, with the reasons
    const why = verification.checks.filter((c) => c.status === "fail" && c.compared).flatMap((c) => c.compared!.filter((x) => !x.ok).map((x) => `${x.what} ${x.stated} is not in the database`));
    out = { ...ai, blocked: true, text: null, fallbackText: null, warnings: [...ai.warnings, ...why] };
  }
  const logId = await logAnswer({ question, answer: out.text ?? out.fallbackText, provider: ai.text ? providerName : ai.fallbackText ? `${providerName} (template fallback)` : providerName, verification, toolsCalled: ai.toolsCalled, blocked: verification.blocked });
  return { ...out, verification, logId, draftAllowed: verification.band !== "Low" };
}

export async function answerQuestion(question: string): Promise<VerifiedResponse> {
  const provider = getProvider();
  const ctx = await buildChatContext(question);
  const ai = await runAi("reconciliation_chat", ctx, question, provider, provider.name !== "template" && aiDbConfigured() ? toolRunner() : undefined);
  return finish(question, ai, [], provider.name);
}

/** Explain a finding or draft a note/request about it. The finding's customer is the scope; the shown text is cross-referenced like any answer. */
export async function answerFinding(promptId: string, displayId: string): Promise<VerifiedResponse | null> {
  const ctx = await buildFindingContext(displayId); if (!ctx) return null;
  const provider = getProvider();
  const ai = await runAi(promptId, ctx, undefined, provider);
  const d: any = await view("ui_findings_list", `select=customer&display_id=eq.${displayId}`).then((r: any) => r[0]);
  return finish(`${promptId} ${displayId}`, ai, d?.customer ? [d.customer] : [], provider.name);
}

/** Confidence for the finding's own plain-language text (the deterministic template), used on page load to decide whether a draft may be generated. */
export async function verifyFinding(displayId: string): Promise<{ verification: Verification; draftAllowed: boolean } | null> {
  const ctx = await buildFindingContext(displayId); if (!ctx) return null;
  const t = await new TemplateProvider().generate({ promptId: "explain_finding", context: ctx });
  const d: any = await view("ui_findings_list", `select=customer&display_id=eq.${displayId}`).then((r: any) => r[0]);
  const ui = await uiRows().catch(() => undefined);
  const verification = await verifyAnswer({ question: `confidence for ${displayId}`, text: t.text, provider: "template", scopeHint: d?.customer ? [d.customer] : [], ui });
  return { verification, draftAllowed: verification.band !== "Low" };
}
