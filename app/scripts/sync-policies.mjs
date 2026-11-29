// Generates src/lib/ai/confidence.generated.ts from ../semantic/policies/confidence.yaml so the score rules live in one file.
// The YAML is small and regular (2-space nesting, scalars), so it is parsed here without a library. No-op if ../semantic is missing (keeps the committed file).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "..", "semantic", "policies", "confidence.yaml");
const out = join(here, "..", "src", "lib", "ai", "confidence.generated.ts");
if (!existsSync(src)) { console.log("sync-policies: ../semantic not found, keeping the committed confidence.generated.ts"); process.exit(0); }

const scalar = (v) => { v = v.trim(); if (v === "true") return true; if (v === "false") return false; if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v); return v.replace(/^"|"$/g, ""); };
const root = {}; const stack = [{ indent: -1, node: root }];
for (const raw of readFileSync(src, "utf8").split("\n")) {
  if (!raw.trim() || raw.trim().startsWith("#")) continue;
  const m = raw.match(/^(\s*)([a-z_]+):\s*(.*)$/);
  if (!m) throw new Error(`cannot parse: ${raw}`);
  const indent = m[1].length;
  while (stack[stack.length - 1].indent >= indent) stack.pop();
  const parent = stack[stack.length - 1].node;
  if (m[3] === "") { parent[m[2]] = {}; stack.push({ indent, node: parent[m[2]] }); } else parent[m[2]] = scalar(m[3].replace(/\s+#.*$/, ""));
}
const rules = root.rules;
for (const [k, r] of Object.entries(rules)) if (!("delta" in r || "cap" in r || "block" in r)) throw new Error(`rule ${k} needs delta, cap or block`);
const body = { version: root.version, start: root.start, bands: root.bands, blockedScoreCap: root.blocked_score_cap, rules, modelMayLower: root.model_may_lower, modelMayRaise: root.model_may_raise };
writeFileSync(out, `// GENERATED from semantic/policies/confidence.yaml by scripts/sync-policies.mjs. Do not edit.\nexport type ConfidenceRule = { description: string; delta?: number; cap?: number; block?: boolean; per?: string };\nexport const CONFIDENCE = ${JSON.stringify(body, null, 2)} as const as { version: number; start: number; bands: { high: number; medium: number }; blockedScoreCap: number; rules: Record<string, ConfidenceRule>; modelMayLower: boolean; modelMayRaise: boolean };\n`);
console.log(`sync-policies: wrote ${Object.keys(rules).length} confidence rules`);
