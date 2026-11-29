# AI guardrail policy

The AI layer never computes numbers. SQL views produce every figure; the AI only phrases them.

1. Context only: prompts receive a context object built server-side from the read-only `ui_*` views (figures, text, row/document IDs). Nothing else.
2. Post-generation check on every output (including the deterministic template):
   - every dollar amount must equal an amount in the context (string comparison on canonical values, no floats);
   - every run count must be an integer present in the context;
   - every `[ID]` citation must be an ID present in the context;
   - every substantive paragraph (over 40 characters) must carry a citation.
3. On any mismatch the text is blocked, a warning lists each issue, and the guard-checked template text is shown instead.
4. Provider is chosen by environment: `ANTHROPIC_API_KEY` set (and `AI_PROVIDER` not `template`) uses the real provider; otherwise the template provider.
5. Routes are server-only (`/api/ai/*`); the key is never sent to the browser.
6. Tests: `npm test` in `app/` (see `app/src/lib/ai/ai.test.ts`); the wrong-number test fails the guardrail on `$3,096.81`.

## Database cross-reference and confidence (migration 0035)
Layered on top of the checks above. SQL still produces every number.
- **Role `ai_readonly`**: SELECT on the views in schema `ai` only (approved views), `statement_timeout` 5s, `default_transaction_read_only` on, connection limit 10, no access to raw / stg / calc / ref / ops / public objects. Login password is set by `scripts/setup_ai_readonly.py` and lives only in `AI_DB_URL` (server environment).
- **Tools** (fixed, parameterized, 500-row limit, rows returned with source IDs): get_customer_recon, get_findings, get_usage_records, get_invoice_lines, get_gl_entries, get_contract_terms, get_controls, get_run_info, get_totals. No free-form SQL; `aidb.ts` additionally refuses anything but one SELECT with LIMIT <= 500.
- **Cross-reference** per answer: (a) collect stated amounts, run counts and dates; (b) re-query the database and compare (exact match for amounts); (c) compare the UI snapshot figure the answer was read from with the database value for the same field; (d) check each cited ID exists in the database and belongs to the customer discussed, and that each claim cites at least one valid ID; (e) recompute the expected usage charge from clean usage and contract terms.
- **Score**: `semantic/policies/confidence.yaml` (start 100; deductions, caps and blocks; bands High 90+, Medium 70-89, Low <70). Computed in `app/src/lib/ai/confidence.ts`, never by the model. The model may add `CONFIDENCE_LOWER: <points> | <reason>`; any other statement of a score is ignored.
- **Low** shows "verify before acting" and disables "Draft request to Billing" (the screen and the route both enforce it). A blocked answer (a stated amount or run count not in the database) is withheld with the reasons.
- **Log**: `ops.ai_answer_log` through the service-role RPC `ui_log_ai_answer`; IDs only, never row contents; last 20 on the AI audit page.
