# Billing Review: RelayCloud October 2026 close

Submission for Numeric's Finance Engineer Cup II, "Billing Battle", Round 1. The app reconciles what RelayCloud should have billed for October 2026
service against what it billed, explains every difference, proposes billing corrections and October adjusting entries, and keeps every number traceable to a source row or contract page.

- **Live app:** https://billingcrazy.vercel.app (no sign-in; competition build). The home page answers the three review questions and has the Recon AI chat; the Close overview (a checklist of what is left to close October), Reconciliation, Journal entries and Invoices pages sit behind it.
- **Repo:** https://github.com/emansimp/Billing-Crazy
- The footer of every page reads "Numeric Billing Challenge". The last run time and engine commit are listed in the run history on the Journal entries page.

## Rules the build follows
1. **SQL computes every number.** Views and functions in Postgres produce all figures. The front end only formats them. The AI layer never calculates; it phrases SQL-produced figures and cites row or document IDs.
2. **No invented figures.** Every number traces to a source row (invoice line, usage record, GL line) or a contract page.
3. **Platform and usage stay separate. Under-billing and over-billing stay separate.** They are never netted against each other.
4. **A billing correction is not an automatic revenue adjustment.** Corrections (credit notes, supplemental invoices) and October accounting entries are separate proposals, each with its own approval.
5. **Unverified usage is isolated.** Workspace `pa_676b6b455e0887` (49,762 October runs) has no verified owner and is never assigned by elimination.
6. Out of scope: tax, FX, collections, processing fees, breakage.

## Results (October 2026, 30 customers)
| | Expected | Billed | Under-billed | Over-billed |
|---|---|---|---|---|
| Platform subscription (day-based allocation) | $93,060.17 | $92,534.14 | $526.03 | $0.00 |
| Workflow-run usage | $77,944.60 | $74,731.90 | $6,309.50 | $3,096.80 |

- 15 findings (F-01 to F-15): 6 Error, 3 Needs info, 6 Valid explanation, with 5 proposed billing corrections.
- Proposed October entries: 4 posting entries plus two concession lines that post nothing by default (Zephyr approved, Willow unapproved). Debits equal credits at **$10,358.36**. Net October revenue effect **+$3,638.73** (usage +$3,112.70, platform +$526.03).
- 19 controls: 18 pass, 1 open (usage mapped to a verified customer, because of the unassigned workspace).
- Nothing is approved. The Controller approves each entry and each billing correction; the export is gated on approval.

## How it is built
```
contest CSVs/PDFs --scripts/load_raw.py--> raw.*  (typed, with load batch + source file)
raw.* + ref.* (approved contract terms, parameters, treatments, approvals)
   --> stg.* (dedupe, attribution)  --> calc.* (expected vs billed, findings, adjustments, journal lines)
   --> public.ui_* (the only objects the browser can read)  --> Next.js app on Vercel
```
| Schema | Purpose |
|---|---|
| `raw` | Source files exactly as supplied, plus load provenance and the START_HERE manifest check |
| `ref` | Approved contract term versions, close parameters, chart-of-accounts mapping, finding labels, treatments, approvals |
| `stg` | Usage dedupe (one repeated `record_id` kept once) and attribution to verified customers only |
| `calc` | Expected platform and usage billing, billed amounts, findings matrix, corrections, adjustments, journal lines, controls |
| `ops` | Run records, finding decisions and their log |
| `public.ui_*` | Browser-readable snapshots and live views. Writes go only through server routes calling `SECURITY DEFINER` functions that only the service role can execute |

## Setup
Requirements: a Supabase project, Node 20+, Python 3.10+, and (for the optional PDF check) macOS with Xcode command line tools.

1. **Database.** Apply `supabase/migrations/0001` to `0037` in order (`python3 scripts/apply_sql.py <file>` with `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` set, or paste into the Supabase SQL editor).
2. **Load the contest files:** `python3 scripts/load_raw.py "<contestant folder>"`. It loads every CSV, records per-file row counts and exits 0 only if every START_HERE manifest check passes.
3. **Chart of accounts and treatments:** `python3 scripts/load_chart_of_accounts.py` (reads `semantic/chart_of_accounts.v1.yaml`) and `python3 scripts/load_treatments.py` (reads `semantic/policies/treatments.yaml`).
4. **First run:** `select ops.record_run('local');` in the SQL editor (about 25 seconds), or use the Run button in the app.
5. **App:** `cd app && npm install && npm run dev`. Environment variables (see `app/.env.example`):
   - `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`: read-only access to the `ui_*` views.
   - `SUPABASE_SERVICE_ROLE_KEY` (server only): needed for saving decisions, treatments, approvals and runs.
   - `ANTHROPIC_API_KEY` (server only, optional): switches the AI layer from the template provider to Claude Sonnet 5.5. No code change.
   - `AI_DB_URL` (server only): connection string for the read-only `ai_readonly` Postgres role, used by the AI cross-reference. Create the login with `python3 scripts/setup_ai_readonly.py` (writes the string to the gitignored file `AI_DB_URL.txt`; paste it into Vercel). Without it the app still runs; every AI answer is then marked "not cross-referenced" and scored Low.
6. **Deploy:** import the repo in Vercel with Root Directory `app` and set the same variables.

## Run and rerun
- **Run reconciliation** (Journal entries page) recomputes every snapshot from the loaded data and records a run: timestamp, commit, input row counts, output totals, and a findings snapshot.
- Each run is listed in the run history on the Journal entries page (timestamp, commit, input row counts, output totals).
- **Reset demo state** clears decisions, treatment overrides, approvals, resolved open items and accepted exceptions. Source data and run history are untouched.

## Semantic folder map (`/semantic`)
| Folder | Contents |
|---|---|
| `policies/` | Contract-term, accounting-entry and AI-guardrail policies the SQL and app cite, and `treatments.yaml` (accounting treatment options per line type) |
| `entities/` | Customer crosswalk, reviewed contract terms (`contract_terms_review.csv`), unassigned workspaces |
| `findings/` | Taxonomy and the October findings and customer classification exports |
| `playbooks/` | What to do for Error, Needs info, Valid explanation, and next-month controls |
| `metrics/` | Metric definitions |
| `prompts/` | AI prompt templates with required context fields |
| `golden/` | 444 SQL tests with expected values computed independently from the source files |
| `chart_of_accounts.v1.yaml` | Accounts used by the proposed entries (2250, 4090 and 6900 are **placeholders**, flagged everywhere) |

## Tests
- `python3 -I scripts/run_golden.py` runs every golden SQL test against the database (444 pass).
- `python3 scripts/test_close_actions.py` runs the whole path to "Ready to close" through in-app actions (decide findings, approve entries, resolve open items with a note, accept the open control as an exception with a reason) inside a rolled-back transaction and checks the rules.
- `python3 scripts/test_treatment_scenarios.py` applies every treatment option to every journal line inside a rolled-back transaction and checks balance, accounts, periods, required inputs and Cedar's 1150 netting to zero (159 checks).
- `cd app && npm test` runs the AI guardrail tests, including the test that fails on a wrong number.
- `python3 -I scripts/verify_contract_terms.py "<contestant folder>/contracts"` re-checks the reviewed contract terms against the contract PDFs (217 of 217 found). PDF text comes from `scripts/pdf2txt.swift` (PDFKit).

## AI layer
Three features, server routes only: explain a finding, draft a billing correction request or a Controller note, and ask Recon, the AI assistant (home page chat, and an "Ask Recon" drawer on every other page). With no `ANTHROPIC_API_KEY` the buttons show "AI not configured" and render deterministic template text. With the key set, Claude Sonnet 5.5 phrases the answer. SQL still produces every number; the AI only explains and cites.

**Database cross-reference and confidence score.** Every answer, template or model, is checked by the server before it is shown:
1. **Read-only database access.** The server connects as the Postgres role `ai_readonly` (`AI_DB_URL`, server side only). The role can `SELECT` only from the 16 approved views in schema `ai` (recon, findings, controls, clean and unassigned usage, invoice lines, GL, contract terms with file and page, approvals, run info), has a 5 second statement timeout, read-only transactions and no access to raw, staging, calc, ref, ops or UI objects. Every query is a single `SELECT` with a `LIMIT` of 500 or less, enforced again in code.
2. **Fixed tools, no free-form SQL.** `get_customer_recon`, `get_findings`, `get_usage_records`, `get_invoice_lines`, `get_gl_entries`, `get_contract_terms`, `get_controls`, `get_run_info` (plus `get_totals`), each a parameterized query that returns rows with their source row or document IDs. With a provider key the model can call them; the server runs the same queries itself to verify the answer.
3. **Cross-reference.** The server collects the amounts, run counts and dates the answer states and compares each with the database (exact match for amounts); compares the UI snapshot figure the answer was read from with the database value for the same field; checks that every cited ID exists and belongs to the customer discussed; and recomputes the expected usage charge from the clean usage records and contract terms.
4. **Confidence score (0 to 100), computed in code** from `semantic/policies/confidence.yaml`: a stated amount not in the database blocks the answer (Low); a UI figure that differs from the database takes 40; each claim without a valid cited ID takes 15; missing contract file and page takes 15; a customer with a Needs-info finding or the unassigned workspace caps the score at 75; data not from the latest run takes 20; a recomputation that disagrees takes 40. Bands: High 90+, Medium 70 to 89, Low under 70. The model may explain the score and lower it with a reason; it can never raise it.
5. **UI.** Each answer shows the band and number, a checklist with the values compared, the queries run, and the cited sources as links. Low scores show "verify before acting" and turn off "Draft request to Billing".
6. **Audit.** Every answer is written to `ops.ai_answer_log` (question, tools called, IDs of the rows returned, answer, score, checks, run id, commit, provider). The last 20 are on the **AI audit** page.

Three additions to the owner's rule list, each in `confidence.yaml` and removable: stated run counts must match the database (blocks), stated dates must appear in the database rows (-15 each), and with no database connection the score is capped at 60. Setup: migration 0035, then `python3 scripts/setup_ai_readonly.py`. Tests: `semantic/golden/phase9_ai_readonly.sql` (role and views) and `npm test` in `app/` (scoring and cross-reference). See `semantic/policies/ai_guardrail.md`.

## Assumptions and open items
The app lists these on **Reconciliation, Assumptions and open items**. Main ones:
- Platform expected for the Close overview uses day-based allocation. Usage is shown net of approved credit.
- Proposed billing issue date for corrections is **2026-11-12** (a parameter; owner to confirm).
- Meridian's $526.03 platform catch-up is treated as required. Its journal treatment (default accrual) needs owner confirmation.
- Zephyr's concession: default is no entry. The other options (contra presentation, reduce the accrual, November credit note) are overrides; the last two carry a double-count warning. Willow's unapproved $250 request offers only no entry.
- Each journal line offers only the treatment options valid for its type (Cedar over-accrual, Juniper/Yarrow missed accrual, Meridian platform increment, concessions), defined in `semantic/policies/treatments.yaml`. Options that post in November become a separate November entry. Write-off is not offered.
- The Controller has not approved any entry or correction.
- Workspace `pa_676b6b455e0887` has no verified owner and no Product Ops evidence in the files.
- Chart-of-accounts 2250 (refund liability), 4090 (contra revenue) and 6900 (write-off) are placeholders pending the owner's account mapping; no default entry uses them.

## Known limits
- October 2026 only. Month handling is limited in four places: `calc.months` lists September and October, the invoice schedule window is fixed, `ref.close_params` is a single row, and opening balances come from one file.
- Browser CSV upload is not built (the button is disabled). Files load through `scripts/load_raw.py`.
- No sign-in. Decisions and approvals go through server routes with a service key; the deciding name is optional free text. A production system needs real identity and roles.
- Migrations 0001 to 0038 were applied in order to the live project; a from-scratch apply on an empty database has not been run.
- The cross-reference checks that a cited ID exists, belongs to the customer discussed and is cited on each claim; it does not judge whether the ID is the best support for the sentence. Answers about all customers are capped at 75, because the totals include customers with Needs-info findings.
- The AI database connection is the pooler in transaction mode; the first request after idle can take a second or two.
- The duplicate-record check and a customer header date still read the loaded mapping file directly, so a workspace verification does not change them.

## Roadmap
1. Month-agnostic engine: replace the single-row close parameters with a period table, extend `calc.months` and the invoice window, load opening balances per month.
2. Upload and validate files in the browser, with the same manifest checks as `load_raw.py`.
3. Sign-in, roles (Billing, Product Ops, Controller) and an audit trail tied to people.
4. Posting the approved export to NetSuite and writing correction requests to the billing system.
5. AI contract-term extraction with owner review, feeding `ref.contract_term_versions`.
6. Multi-month trend and forecast views, using clearly labelled synthetic data if real history is unavailable.

## Repo layout
`app/` Next.js app · `supabase/migrations/` schema, views and functions · `scripts/` load, export, test and PDF tools · `semantic/` business meaning and tests · `exports/` draft NetSuite journal CSV (not sent anywhere)
