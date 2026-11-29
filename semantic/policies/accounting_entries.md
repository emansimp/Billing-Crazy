# October accounting entries: policy and rules (v1)

Source: START_HERE.pdf p2-3 (ACCOUNTING, CREDITS, APPROVAL AND DATES) and the Journal entries mockups. Proposals only; nothing is posted or sent to NetSuite.

## When an entry exists
A billing correction is **not** an automatic revenue adjustment. An October entry is proposed only where the October **accrual or recognition itself**
differs from the contract-supported amount (`calc.usage_accrual_comparison`, `calc.platform_recognition_oct`):
| Situation | October entry | November billing document |
|---|---|---|
| Usage over-billed **and** accrued (Cedar Harbor) | reduce the accrual: Dr 4010 / Cr 1150 | linked credit note |
| Usage under-billed and under-accrued (Juniper Signal, Yarrow) | accrue missed revenue: Dr 1150 / Cr 4010 | supplemental invoice |
| Usage under-billed but accrual already right (Beacon Marsh) | **none** | supplemental invoice |
| Platform under-billed from an amendment (Meridian) | recognize the October true-up: Dr 2200 / Cr 4000, plus **incremental** reclass Dr 1160 / Cr 2200 | supplemental invoice |
| Approved concession already in the accrual (Zephyr Grove) | **none** (an entry would reduce revenue twice) | credit note already issued |
| Unapproved concession request (Willow Passage) | **none** (authorizes nothing) | none |
Under-billing and over-billing are always separate lines; they are never netted.

## Treatments (per adjustment line)
**Source of truth: [`treatments.yaml`](treatments.yaml)** (loaded into `ref.treatment_options` by `scripts/load_treatments.py`; the Journal entries screen, the pre-export checks and the NetSuite CSV all read the table).
Each line has a **line type** and shows only that type's options. It starts on the option marked default. Changing it changes the accounts, the period and the totals, and requires a non-blank reason;
`requires` adds an approval reference and/or an amount where listed (`calc.set_treatment` enforces all of it in the database).
| Line type (example) | Option | Dr / Cr | Period | Use when / requires |
|---|---|---|---|---|
| usage_over_accrual (Cedar) | **correct_accrual (default)** | 4010 / 1150 | Oct | October is open; the accrual was an error |
| | out_of_period | 4010 / 1100 (credit note) | Nov | October closed, amount immaterial |
| | refund_liability | 4010 / 2250 | Oct | customer already paid the excess |
| usage_missed_accrual (Juniper, Yarrow) | **accrue_oct (default)** | 1150 / 4010 | Oct | |
| | accrue_net_of_waiver | 1150 / 4010, reduced amount | Oct | requires amount + approval reference |
| | record_when_billed | 1100 / 4010, out of period | Nov | October closed, amount immaterial |
| | waive_no_entry | no entry | none | requires approval reference; never contra revenue |
| | hold_no_accrual | no entry | none | disputed or unverified usage; creates an open item |
| platform_modification_increment (Meridian) | **contract_asset (default)** | 2200 / 4000 + fixed reclass 1160 / 2200 (incremental only) | Oct | amendment approved by Oct 31 |
| | unbilled_receivable | 1150 / 4000 | Oct | right to payment depends only on invoicing |
| | recognize_on_approval | 1100 / 4000 | Nov | amendment signed after Oct 31 |
| | hold_no_entry | no entry | none | amendment unapproved or unclear; creates an open item |
| concession_approved (Zephyr) | **no_entry (default)** | none | none | GL accrual already equals expected net |
| | contra_presentation | 4090 / 4010 | Oct | presentation only; net revenue unchanged |
| | reduce_accrual | 4010 / 1150 | Oct | accrual booked gross and the concession existed at Oct 31 (double-count warning when already reflected) |
| | november_concession | 4090 / 1100 (credit note) | Nov | decision after Oct 31 (double-count warning when already reflected) |
A concession **without an approval reference** (Willow Passage, $250 request) defaults to `no_entry` and offers no other option, so it cannot generate an entry.
**Write-off is not offered on any line type.** It is a credit-loss concept (ASC 326), not a fix for billing errors or concessions; a table constraint rejects any option that uses 6900.
Missed revenue can only be accrued or recorded when billed; it is never presented as contra revenue.
**2250 (Refund liability), 4090 (Contra revenue) and 6900 (Write-off) are PLACEHOLDER accounts** (not in the supplied chart of accounts): every output that uses them carries the warning
"map to a real NetSuite account before import" (journal screen, export preview, the `Placeholder accounts used` pre-export check and the CSV script).
If `correct_accrual` is booked in October, the November credit note posts **Dr 1150 / Cr 1100** and does not hit revenue again (golden test: 1150 nets to 0.00). The November under-billing on
Meridian's later-service invoice is a billing follow-up with no October entry. Dr/Cr pairs for the November billing document under the other options are shown on each line as a note.

## Contract-asset reclass
A customer platform net debit in 2200 moves to 1160. The supplied October GL already contains its baseline reclass; the engine reverses and recalculates
(required 1160 = net debit in 2200 after corrected recognition) and proposes **only the incremental change** (Meridian +$526.03).

## Dates
Billing documents (supplemental invoices, credit notes) are dated in November (`ref.close_params.proposed_billing_issue_date`, a proposal for the Controller to confirm).
October-service accounting adjustments stay in the October posting period (journal date 2026-10-31). October is open per MSG-2026-125; September is finalized.
Options whose period is **Nov** are exported as a **separate November entry** (`BR-NOV26-JEnn`, posting period Nov 2026, dated `ref.close_params.journal_date_nov`, which follows the proposed billing issue date)
and are excluded from the October entry total, the October revenue effect and the October run totals.

## NetSuite journal CSV
`scripts/export_journal_csv.py`: External ID repeated on every row; Date, Posting Period, Account ("number name"), Debit, Credit (one per line, the other blank), Memo, Name (NetSuite customer ID);
no total row; each entry balances. A closed posting period, an unbalanced entry, a November entry that is not kept separate, or an override missing its reason, approval reference or amount blocks the file; placeholder accounts warn; Controller approval is
required unless `--allow-draft` is used (the file is then a DRAFT).

## Concession lines (Zephyr and Willow)
Zephyr's approved $100 concession (approval reference MSG-2026-109, read from `ref.approvals`) has a line that defaults to **no_entry** (posts nothing; the accrual is already $852.60 = expected net).
`contra_presentation` is net-neutral; `reduce_accrual` and `november_concession` are overrides that carry a DOUBLE-COUNT WARNING because they reduce revenue a second time.
Willow Passage's $250 request has no approval, so its line offers only `no_entry`. Use `calc.v_treatment_options`, `calc.set_treatment(line_id, option, reason, by, approval_ref, amount)` and `calc.clear_treatment(line_id)`.

## Mockup vs data
The mockup's sample JE-03 (Zephyr, Dr 4090 / Cr 1150 $100) is **not generated by default**: Zephyr's October accrual is already net ($852.60 = expected net), so the entry would double-count. The treatment dropdown in the mockup (Accrual / Contra revenue / Write-off) was replaced by the line-type options above.
