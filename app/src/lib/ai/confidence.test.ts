import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreAnswer, parseModelAdjustment, bandFor, type Facts } from "./confidence";
import { CONFIDENCE } from "./confidence.generated";
import { recomputeUsage, extractDates, splitClaims, bareAmounts } from "./crossref";
import { assertSafeSelect } from "./aidb";

const clean: Facts = { dbConnected: true, amountMismatches: [], unitMismatches: [], dateMismatches: [], uiDbDifferences: [], uncitedClaims: [], dependsOnContract: false, hasContractCitation: false, touchesNeedsInfoOrUnassigned: false, notLatestRun: false, recomputeDisagrees: false };

test("rules come from confidence.yaml", () => {
  assert.equal(CONFIDENCE.start, 100); assert.equal(CONFIDENCE.bands.high, 90); assert.equal(CONFIDENCE.bands.medium, 70);
  assert.equal(CONFIDENCE.rules.ui_figure_differs_from_database.delta, -40); assert.equal(CONFIDENCE.rules.claim_without_valid_citation.delta, -15);
  assert.equal(CONFIDENCE.rules.needs_info_or_unassigned.cap, 75); assert.equal(CONFIDENCE.rules.not_latest_run.delta, -20); assert.equal(CONFIDENCE.rules.recomputation_disagrees.delta, -40);
  assert.equal(CONFIDENCE.modelMayLower, true); assert.equal(CONFIDENCE.modelMayRaise, false);
});
test("a clean answer scores 100 (High)", () => { const r = scoreAnswer(clean); assert.equal(r.score, 100); assert.equal(r.band, "High"); assert.equal(r.blocked, false); });
test("a wrong amount in the output BLOCKS the answer and scores Low", () => {
  const r = scoreAnswer({ ...clean, amountMismatches: ["3096.81"] });
  assert.equal(r.blocked, true); assert.equal(r.band, "Low"); assert.ok(r.score < 70);
});
test("a wrong run count also blocks", () => { assert.equal(scoreAnswer({ ...clean, unitMismatches: ["20729"] }).blocked, true); });
test("a UI figure that differs from the database lowers the score by exactly 40", () => {
  const r = scoreAnswer({ ...clean, uiDbDifferences: [{ field: "usage_expected_net", ui: "8291.21", db: "8291.20" }] });
  assert.equal(100 - r.score, 40); assert.equal(r.band, "Low");
});
test("each claim without a valid citation takes 15", () => { assert.equal(scoreAnswer({ ...clean, uncitedClaims: ["a", "b"] }).score, 70); });
test("missing contract citation takes 15 only when the claim depends on contract terms", () => {
  assert.equal(scoreAnswer({ ...clean, dependsOnContract: true, hasContractCitation: false }).score, 85);
  assert.equal(scoreAnswer({ ...clean, dependsOnContract: true, hasContractCitation: true }).score, 100);
  assert.equal(scoreAnswer({ ...clean, dependsOnContract: false, hasContractCitation: false }).score, 100);
});
test("not the latest run takes 20; a disagreeing recomputation takes 40", () => {
  assert.equal(scoreAnswer({ ...clean, notLatestRun: true }).score, 80); assert.equal(scoreAnswer({ ...clean, recomputeDisagrees: true }).score, 60);
});
test("a customer with needs_info or unassigned usage is capped at 75", () => {
  const r = scoreAnswer({ ...clean, touchesNeedsInfoOrUnassigned: true }); assert.equal(r.score, 75); assert.equal(r.band, "Medium");
  assert.equal(scoreAnswer({ ...clean, touchesNeedsInfoOrUnassigned: true, notLatestRun: true }).score, 75);   // deductions give 80, the cap brings it to 75
  assert.equal(scoreAnswer({ ...clean, touchesNeedsInfoOrUnassigned: true, recomputeDisagrees: true }).score, 60);   // 60 is already under the cap
});
test("no database connection caps at 60 and nothing is claimed as checked", () => { const r = scoreAnswer({ ...clean, dbConnected: false }); assert.equal(r.score, 60); assert.equal(r.band, "Low"); });
test("bands: High 90+, Medium 70 to 89, Low under 70", () => { assert.equal(bandFor(90), "High"); assert.equal(bandFor(89), "Medium"); assert.equal(bandFor(70), "Medium"); assert.equal(bandFor(69), "Low"); });
test("the model may lower the score with a reason but can never raise it", () => {
  const p = parseModelAdjustment("Cedar was over-billed $3,096.80 [F-01].\nCONFIDENCE_LOWER: 10 | the credit note is not yet issued");
  assert.equal(p.text, "Cedar was over-billed $3,096.80 [F-01]."); assert.deepEqual(p.lowered, { by: 10, reason: "the credit note is not yet issued" });
  assert.equal(scoreAnswer({ ...clean, modelLowered: p.lowered }).score, 90);
  const r = parseModelAdjustment("Answer [F-01].\nCONFIDENCE: 99"); assert.equal(r.ignoredRaise, true); assert.equal(r.lowered, undefined); assert.equal(r.text, "Answer [F-01].");
  assert.ok(scoreAnswer({ ...clean, uiDbDifferences: [{ field: "x", ui: "1", db: "2" }], modelLowered: { by: -30, reason: "raise attempt" } }).score <= 60);   // a negative "lowering" cannot raise
});

test("recomputation from clean usage reproduces Cedar Harbor (amendment mid-month)", () => {
  const terms = [{ effective_from: "2026-09-01", effective_to_exclusive: "2026-10-16", included_runs_per_month: 30000, overage_rate_per_run: "0.4000" }, { effective_from: "2026-10-16", effective_to_exclusive: "2027-09-01", included_runs_per_month: 45000, overage_rate_per_run: "0.4000" }];
  assert.deepEqual(recomputeUsage(58470, terms, "2026-10-01", "2026-11-01"), { allowance: 37742, overageUnits: 20728, gross: "8291.20" });
});
test("recomputation refuses a rate change inside the month", () => {
  const terms = [{ effective_from: "2026-09-01", effective_to_exclusive: "2026-10-16", included_runs_per_month: 30000, overage_rate_per_run: "0.40" }, { effective_from: "2026-10-16", effective_to_exclusive: "2027-09-01", included_runs_per_month: 30000, overage_rate_per_run: "0.50" }];
  assert.equal(recomputeUsage(40000, terms, "2026-10-01", "2026-11-01"), null);
});
test("dates and claims are extracted", () => {
  assert.deepEqual(extractDates("Signed Oct 14, effective Oct 16; issue 2026-11-12; Nov 2026 close").sort(), ["2026-10-14", "2026-10-16", "2026-11-12"]);
  assert.equal(splitClaims("To: Billing\nCedar was over-billed $3,096.80 on October usage [F-01].\nThanks").length, 1);
});
test("the AI database module refuses anything but one SELECT with a LIMIT of 500 or less", () => {
  assert.doesNotThrow(() => assertSafeSelect("select * from ai.v_findings limit 500"));
  assert.throws(() => assertSafeSelect("insert into ref.close_params values (1)"));
  assert.throws(() => assertSafeSelect("select 1 limit 500; delete from ops.runs where true"));
  assert.throws(() => assertSafeSelect("select * from ai.v_findings"));
  assert.throws(() => assertSafeSelect("select * from ai.v_findings limit 5000"));
  assert.throws(() => assertSafeSelect("with x as (delete from ops.runs where true returning *) select * from x limit 5"));
});

test("bare figures: 4526.03 is found, but the tail of $11,388.00, versions, IDs and dates are not", () => {
  assert.deepEqual(bareAmounts("should have been billed 4526.03 and was billed 4000.00"), ["4526.03", "4000.00"]);
  assert.deepEqual(bareAmounts("billed $11,388.00 against $8,291.20 on 2026-11-12 invoice RC-261101-639373-U il_b62fbf2f78fbad"), []);
  assert.deepEqual(bareAmounts("rate 0.4000 per run"), ["0.40"]);
});
