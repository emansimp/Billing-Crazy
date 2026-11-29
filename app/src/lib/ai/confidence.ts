import { CONFIDENCE, type ConfidenceRule } from "./confidence.generated";

export type Band = "High" | "Medium" | "Low";

/** What the cross-reference found. The score is a pure function of this object and the rules in semantic/policies/confidence.yaml. */
export type Facts = {
  dbConnected: boolean;
  amountMismatches: string[];                                   // dollar amounts stated but not in the database
  unitMismatches: string[];                                     // run counts stated but not in the database
  dateMismatches: string[];                                     // dates stated but not in the database rows
  uiDbDifferences: { field: string; ui: string; db: string }[]; // a UI snapshot figure that differs from the database figure
  uncitedClaims: string[];                                      // claims with no valid cited row or document ID
  dependsOnContract: boolean;
  hasContractCitation: boolean;                                 // a contract document with file and page is cited
  touchesNeedsInfoOrUnassigned: boolean;
  notLatestRun: boolean;
  recomputeDisagrees: boolean;
  modelLowered?: { by: number; reason: string };                // the model may lower the score with a reason, never raise it
};

export type Applied = { rule: string; effect: string; points?: number; cap?: number; blocked?: boolean };
export type ScoreResult = { score: number; band: Band; blocked: boolean; applied: Applied[] };

export const bandFor = (score: number): Band => (score >= CONFIDENCE.bands.high ? "High" : score >= CONFIDENCE.bands.medium ? "Medium" : "Low");
const rule = (name: string): ConfidenceRule => { const r = CONFIDENCE.rules[name]; if (!r) throw new Error(`confidence.yaml has no rule ${name}`); return r; };

export function scoreAnswer(f: Facts): ScoreResult {
  let score: number = CONFIDENCE.start;
  const caps: number[] = [];
  const applied: Applied[] = [];
  let blocked = false;
  const take = (name: string, times: number, detail: string) => {
    const r = rule(name); const pts = (r.delta ?? 0) * times;
    score += pts; applied.push({ rule: name, effect: `${pts} (${detail})`, points: pts });
  };
  const cap = (name: string, detail: string) => { const r = rule(name); caps.push(r.cap!); applied.push({ rule: name, effect: `capped at ${r.cap} (${detail})`, cap: r.cap }); };

  if (!f.dbConnected) {
    cap("database_unavailable", "no read-only database connection, nothing could be cross-referenced");
  } else {
    if (f.amountMismatches.length) { blocked = true; applied.push({ rule: "amount_not_in_database", effect: `blocked (${f.amountMismatches.map((a) => "$" + a).join(", ")} not in the database)`, blocked: true }); }
    if (f.unitMismatches.length) { blocked = true; applied.push({ rule: "units_not_in_database", effect: `blocked (${f.unitMismatches.join(", ")} runs not in the database)`, blocked: true }); }
    if (f.uiDbDifferences.length) take("ui_figure_differs_from_database", 1, f.uiDbDifferences.map((d) => `${d.field}: UI ${d.ui} vs database ${d.db}`).join("; "));
    if (f.uncitedClaims.length) take("claim_without_valid_citation", f.uncitedClaims.length, `${f.uncitedClaims.length} claim(s)`);
    if (f.dependsOnContract && !f.hasContractCitation) take("missing_contract_citation", 1, "claim depends on contract terms");
    if (f.dateMismatches.length) take("date_not_in_database", f.dateMismatches.length, f.dateMismatches.join(", "));
    if (f.touchesNeedsInfoOrUnassigned) cap("needs_info_or_unassigned", "Needs-info finding or unassigned usage in scope");
    if (f.notLatestRun) take("not_latest_run", 1, "snapshots are not from the latest run");
    if (f.recomputeDisagrees) take("recomputation_disagrees", 1, "clean-usage recomputation differs from the view");
  }
  // the model may lower the score with a stated reason; it can never raise it
  if (f.modelLowered && CONFIDENCE.modelMayLower && f.modelLowered.by > 0) {
    const by = Math.min(50, Math.floor(f.modelLowered.by));
    score -= by; applied.push({ rule: "model_lowered", effect: `-${by} (the model stated: ${f.modelLowered.reason})`, points: -by });
  }
  for (const c of caps) score = Math.min(score, c);
  if (blocked) score = Math.min(score, CONFIDENCE.blockedScoreCap);
  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, band: blocked ? "Low" : bandFor(score), blocked, applied };
}

/**
 * The model may append one line `CONFIDENCE_LOWER: <points> | <reason>` to lower the score. Any other attempt to state or raise a
 * score ("CONFIDENCE: 95", "CONFIDENCE_RAISE: ...") is ignored and reported. The line is removed from the text shown to the user.
 */
export function parseModelAdjustment(text: string): { text: string; lowered?: { by: number; reason: string }; ignoredRaise: boolean } {
  let lowered: { by: number; reason: string } | undefined; let ignoredRaise = false;
  const kept: string[] = [];
  for (const line of text.split("\n")) {
    const lo = line.match(/^\s*CONFIDENCE_LOWER:\s*(\d{1,3})\s*\|\s*(.{3,200})$/i);
    if (lo) { if (!lowered) lowered = { by: Number(lo[1]), reason: lo[2].trim() }; continue; }
    if (/^\s*(CONFIDENCE(_RAISE|_SCORE)?|SCORE)\s*[:=]/i.test(line)) { ignoredRaise = true; continue; }
    kept.push(line);
  }
  return { text: kept.join("\n").trim(), lowered, ignoredRaise };
}
