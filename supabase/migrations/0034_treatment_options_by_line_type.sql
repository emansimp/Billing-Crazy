-- 0034: line-type-specific accounting treatment options (replaces the Accrual / Contra / Write-off dropdown).
-- Source of truth: semantic/policies/treatments.yaml (loaded by scripts/load_treatments.py; the INSERTs below are generated from it).
-- Write-off (6900) is a credit-loss concept, not a fix for billing errors or concessions, so no option uses it.
-- Nov-period options are exported as a separate November entry and excluded from the October entry totals.

-- ---------- tables ----------
create table ref.treatment_line_types (line_type text primary key, sort_no int not null, label text not null, applies_to text not null);
create table ref.treatment_options (
  line_type text not null references ref.treatment_line_types, option_id text not null, sort_no int not null, label text not null,
  debit_account text, credit_account text, period text not null check (period in ('oct', 'nov', 'none')),
  use_when text not null, requires text[] not null default '{}', is_default boolean not null,
  warn_when_reflected boolean not null default false, companion_debit text, companion_credit text, companion_label text,
  primary key (line_type, option_id),
  check ((period = 'none') = (debit_account is null and credit_account is null)),
  check (requires <@ array['approval_ref', 'amount']),
  check (coalesce(debit_account, '') <> '6900' and coalesce(credit_account, '') <> '6900')      -- no write-off option, ever
);
create unique index treatment_one_default on ref.treatment_options (line_type) where is_default;
alter table ref.treatment_line_types enable row level security; alter table ref.treatment_options enable row level security;
revoke all on ref.treatment_line_types, ref.treatment_options from anon, authenticated;

-- ---------- chart of accounts: 2250 Refund liability (PLACEHOLDER); 4090 and 6900 stay PLACEHOLDER ----------
insert into ref.chart_of_accounts (account_number, account_name, account_type, placeholder, coa_version) values ('2250', 'Refund liability', 'liability', true, 1)
on conflict (account_number) do update set account_name = excluded.account_name, account_type = excluded.account_type, placeholder = true;

-- ---------- November entry date and posting period (the billing issue date is the proposed November date) ----------
alter table ref.close_params add column journal_date_nov date, add column journal_posting_period_nov text;
update ref.close_params set journal_date_nov = proposed_billing_issue_date, journal_posting_period_nov = 'Nov 2026' where id;

-- ---------- overrides now store an option id, plus an optional approval reference and reduced amount ----------
delete from ref.adjustment_treatments where true;
alter table ref.adjustment_treatments drop constraint if exists adjustment_treatments_treatment_check;
alter table ref.adjustment_treatments add column approval_ref text, add column override_amount numeric(14, 2);

-- ---------- seed (generated from semantic/policies/treatments.yaml) ----------
delete from ref.treatment_options where true;
delete from ref.treatment_line_types where true;
insert into ref.treatment_line_types (line_type, sort_no, label, applies_to) values
  ('usage_over_accrual', 1, 'Usage over-accrual', 'October usage accrual is higher than the contract-supported amount (amount = posted accrual minus expected). Example, Cedar Harbor Labs.'),
  ('usage_missed_accrual', 2, 'Usage missed accrual', 'Verified October usage earned revenue that is missing from the October accrual. Examples, Juniper Signal Works and Yarrow Ridge.'),
  ('platform_modification_increment', 3, 'Platform modification increment', 'A signed platform amendment raises October recognition. Example, Meridian Process Systems. The November under-billing is a billing follow-up with no October entry.'),
  ('concession_approved', 4, 'Concession', 'A customer concession. Approved and already in the accrual, example Zephyr Grove. A concession with no approval reference (Willow Passage) offers only no entry and cannot generate an entry.');
insert into ref.treatment_options (line_type, option_id, sort_no, label, debit_account, credit_account, period, use_when, requires, is_default, warn_when_reflected, companion_debit, companion_credit, companion_label) values
  ('usage_over_accrual', 'correct_accrual', 1, 'Correct the accrual in October', '4010', '1150', 'oct', 'October is open. The accrual was an error, so it is corrected in October. If booked in October, the November credit note must be Dr 1150 / Cr 1100 and must not hit revenue again.', array[]::text[], true, false, null, null, null),
  ('usage_over_accrual', 'out_of_period', 2, 'Book in November (out of period)', '4010', '1100', 'nov', 'October is closed and the amount is immaterial. The credit note is the entry, dated in November.', array[]::text[], false, false, null, null, null),
  ('usage_over_accrual', 'refund_liability', 3, 'Record a refund liability', '4010', '2250', 'oct', 'The customer already paid the excess, so the amount is owed back.', array[]::text[], false, false, null, null, null),
  ('usage_missed_accrual', 'accrue_oct', 1, 'Accrue in October', '1150', '4010', 'oct', 'Usage was delivered in October and October is open. Missed revenue can only be accrued.', array[]::text[], true, false, null, null, null),
  ('usage_missed_accrual', 'accrue_net_of_waiver', 2, 'Accrue net of an approved waiver', '1150', '4010', 'oct', 'Part of the usage will not be billed. Accrue the reduced amount; the waiver needs an approval reference.', array['amount','approval_ref']::text[], false, false, null, null, null),
  ('usage_missed_accrual', 'record_when_billed', 3, 'Record when billed (out of period)', '1100', '4010', 'nov', 'October is closed and the amount is immaterial. Flagged out-of-period and dated in November.', array[]::text[], false, false, null, null, null),
  ('usage_missed_accrual', 'waive_no_entry', 4, 'Waive, no entry', null, null, 'none', 'The business decides not to bill. Needs an approval reference. Never contra revenue here, because the revenue was never recorded.', array['approval_ref']::text[], false, false, null, null, null),
  ('usage_missed_accrual', 'hold_no_accrual', 5, 'Hold, no accrual', null, null, 'none', 'Usage is disputed or unverified. No entry; this creates or keeps an open item.', array[]::text[], false, false, null, null, null),
  ('platform_modification_increment', 'contract_asset', 1, 'Contract asset (policy)', '2200', '4000', 'oct', 'The amendment was approved by Oct 31. Posts the true-up plus the fixed reclass Dr 1160 / Cr 2200 for the incremental net debit only.', array[]::text[], true, false, '1160', '2200', 'Contract asset reclass (incremental change only)'),
  ('platform_modification_increment', 'unbilled_receivable', 2, 'Unbilled receivable', '1150', '4000', 'oct', 'The right to payment depends only on invoicing.', array[]::text[], false, false, null, null, null),
  ('platform_modification_increment', 'recognize_on_approval', 3, 'Recognize on approval (November)', '1100', '4000', 'nov', 'The amendment was signed after Oct 31, so revenue is recognized in November.', array[]::text[], false, false, null, null, null),
  ('platform_modification_increment', 'hold_no_entry', 4, 'Hold, no entry', null, null, 'none', 'The amendment is unapproved or its terms are unclear. No entry; this creates or keeps an open item.', array[]::text[], false, false, null, null, null),
  ('concession_approved', 'no_entry', 1, 'No entry', null, null, 'none', 'The GL accrual already equals the expected net, or there is no approval. Nothing to post.', array[]::text[], true, false, null, null, null),
  ('concession_approved', 'contra_presentation', 2, 'Contra-revenue presentation', '4090', '4010', 'oct', 'Presentation only. Gross usage revenue and contra revenue move together, so net revenue is unchanged.', array[]::text[], false, false, null, null, null),
  ('concession_approved', 'reduce_accrual', 3, 'Reduce the accrual', '4010', '1150', 'oct', 'The accrual was booked gross and the concession existed at Oct 31. Show the debit in 4090 instead of 4010 if the concession is presented as contra revenue.', array[]::text[], false, true, null, null, null),
  ('concession_approved', 'november_concession', 4, 'November concession (credit note)', '4090', '1100', 'nov', 'The decision came after Oct 31 and there is no October service issue. The credit note is the entry, dated in November.', array[]::text[], false, true, null, null, null);



-- ---------- the adjustment lines, now driven by ref.treatment_options ----------
-- Existing columns keep their names and order (other views read them); new columns are appended.
create or replace view calc.v_adjustment_lines as
with lines as (
  select 'ADJ:' || b.finding_check || ':' || b.salesforce_account_id as line_id, b.salesforce_account_id, b.account_name, b.netsuite_customer_internal_id,
         b.stream, b.adjustment_kind, b.amount, b.direction, b.finding_check, b.calc_basis, 1 as line_order
  from calc.mv_adjustment_base b
  union all
  -- an UNAPPROVED concession request: shown so the reviewer sees it, but it offers only "no entry" and can never generate an entry
  select 'ADJ:concession:' || f.salesforce_account_id, f.salesforce_account_id, c.account_name, c.netsuite_customer_internal_id, 'usage', 'concession_unapproved', f.amount, null::text, 'concession',
         'requested ' || to_char(f.amount, 'FM999,990.00') || ', approved 0.00: no Controller approval on file'
           || coalesce(' (' || (select a.msg_id from ref.approvals a where a.salesforce_account_id = f.salesforce_account_id and a.status = 'requested_unapproved' limit 1) || ' is a request only)', ''), 1
  from calc.v_findings f join stg.customers c using (salesforce_account_id) where f.check_code = 'concession' and f.class = 'needs_info'
  union all
  select 'ADJ:reclass:' || r.salesforce_account_id, r.salesforce_account_id, c.account_name, r.netsuite_customer_internal_id, 'platform', 'contract_asset_reclass',
         r.incremental_reclass, 'under', 'platform_variance',
         'required 1160 ' || round(r.required_1160, 2) || ' (net debit in 2200 after corrected recognition) minus existing 1160 ' || round(r.existing_1160, 2), 2
  from calc.mv_reclass_incremental r join stg.customers c using (salesforce_account_id) where r.incremental_reclass <> 0
), numbered as (
  -- entry numbers keep the order Cedar, Juniper, Meridian, Yarrow, Zephyr; a customer whose only line is an unapproved request is numbered last
  select l.*, dense_rank() over (order by l.unapproved_only, l.account_name) as entry_no
  from (select x.*, bool_and(x.adjustment_kind = 'concession_unapproved') over (partition by x.salesforce_account_id) as unapproved_only from lines x) l
), typed as (
  select n.*,
         case n.adjustment_kind when 'usage_reduce' then 'usage_over_accrual' when 'concession_credit' then 'usage_over_accrual' when 'usage_increase' then 'usage_missed_accrual'
              when 'platform_increase' then 'platform_modification_increment' when 'contract_asset_reclass' then 'platform_modification_increment'
              else 'concession_approved' end as line_type,
         case when n.adjustment_kind = 'contract_asset_reclass' then 'ADJ:platform_variance:' || n.salesforce_account_id else n.line_id end as treat_key
  from numbered n
), chosen as (
  select t.*, o.reason as o_reason, o.approval_ref as o_approval_ref, o.override_amount as o_amount, d.option_id as default_option,
         coalesce((select x.option_id from ref.treatment_options x where x.line_type = t.line_type and x.option_id = o.treatment
                   and not (t.adjustment_kind = 'concession_unapproved' and not x.is_default)), d.option_id) as selected_option
  from typed t
  left join ref.adjustment_treatments o on o.line_id = t.treat_key
  join ref.treatment_options d on d.line_type = t.line_type and d.is_default
), pick as (
  select c.*, so.label as so_label, so.period as so_period, so.use_when as so_use_when, so.requires as so_requires, so.warn_when_reflected as so_warn,
         case when c.adjustment_kind = 'contract_asset_reclass' then so.companion_debit else so.debit_account end as dr,
         case when c.adjustment_kind = 'contract_asset_reclass' then so.companion_credit else so.credit_account end as cr,
         so.companion_label as so_companion_label
  from chosen c join ref.treatment_options so on so.line_type = c.line_type and so.option_id = c.selected_option
)
select p.line_id,
       'BR-' || case when p.adjustment_kind <> 'contract_asset_reclass' and p.so_period = 'nov' then 'NOV26' else 'OCT26' end || '-JE' || lpad(p.entry_no::text, 2, '0') as external_id,
       p.salesforce_account_id, p.account_name as customer, p.netsuite_customer_internal_id, p.stream, p.adjustment_kind, p.direction, round(p.amount, 2) as amount, p.line_order,
       case when p.adjustment_kind = 'contract_asset_reclass' then 'policy' else p.default_option end as policy_default_treatment,
       case when p.adjustment_kind = 'contract_asset_reclass' then 'policy' else p.selected_option end as selected_treatment,
       (p.adjustment_kind <> 'contract_asset_reclass' and p.selected_option <> p.default_option) as treatment_overridden,
       case when p.adjustment_kind <> 'contract_asset_reclass' and p.selected_option <> p.default_option then p.o_reason end as override_reason,
       case when p.adjustment_kind = 'contract_asset_reclass' then array['policy']
            else (select array_agg(x.option_id order by x.sort_no) from ref.treatment_options x where x.line_type = p.line_type and not (p.adjustment_kind = 'concession_unapproved' and not x.is_default)) end as allowed_treatments,
       p.dr as debit_account, p.cr as credit_account,
       true as treatment_valid,
       exists (select 1 from ref.chart_of_accounts a where a.account_number in (p.dr, p.cr) and a.placeholder) as uses_placeholder_account,
       (select string_agg(a.account_number || ' ' || a.account_name || ' is a PLACEHOLDER account (not in the supplied chart of accounts): map it to a real NetSuite account before import', '; ')
          from ref.chart_of_accounts a where a.account_number in (p.dr, p.cr) and a.placeholder) as placeholder_warning,
       (select f.finding_id from calc.v_findings f where f.check_code = p.finding_check and f.salesforce_account_id = p.salesforce_account_id) as finding_id,
       p.finding_check, p.calc_basis,
       case when p.adjustment_kind = 'contract_asset_reclass' then p.so_companion_label else p.so_use_when end as treatment_note,
       case when p.adjustment_kind <> 'contract_asset_reclass' and p.so_period = 'nov' then (select journal_posting_period_nov from ref.close_params) else (select journal_posting_period from ref.close_params) end as posting_period,
       case when p.adjustment_kind <> 'contract_asset_reclass' and p.so_period = 'nov' then (select journal_date_nov from ref.close_params) else (select journal_date from ref.close_params) end as entry_date,
       (p.dr is not null) as posts_entry,
       case when p.adjustment_kind = 'concession_already_reflected' and p.so_warn
            then 'DOUBLE-COUNT WARNING: ' || p.calc_basis || '. Posting this entry reduces revenue a second time.' end as double_count_warning,
       -- appended columns
       p.line_type,
       case when p.adjustment_kind = 'contract_asset_reclass' then p.so_companion_label else p.so_label end as option_label,
       case when p.dr is null then 'none' else p.so_period end as period,
       case when p.adjustment_kind <> 'contract_asset_reclass' and 'amount' = any(p.so_requires) and p.o_amount is not null then p.o_amount else round(p.amount, 2) end as posted_amount,
       case when p.adjustment_kind = 'concession_already_reflected'
            then (select a.msg_id from ref.approvals a where a.salesforce_account_id = p.salesforce_account_id and a.status = 'approved' and a.item = 'usage_concession' limit 1)
            when p.adjustment_kind = 'contract_asset_reclass' then null else p.o_approval_ref end as approval_ref,
       p.so_use_when as use_when, p.so_requires as requires,
       (p.dr is not null and (p.adjustment_kind = 'contract_asset_reclass' or p.so_period = 'oct')) as posts_october,
       case when p.adjustment_kind = 'contract_asset_reclass' then null
            when p.line_type = 'usage_over_accrual' then case p.selected_option
                 when 'correct_accrual' then 'The November credit note posts Dr 1150 / Cr 1100. It does not hit revenue again.'
                 when 'out_of_period' then 'The November credit note is this entry (Dr 4010 / Cr 1100); there is no separate October entry.'
                 when 'refund_liability' then 'The refund or credit note later settles 2250 (Dr 2250 / Cr 1100).' end
            when p.line_type = 'usage_missed_accrual' then case p.selected_option
                 when 'accrue_oct' then 'The November supplemental invoice posts Dr 1100 / Cr 1150.'
                 when 'accrue_net_of_waiver' then 'The November supplemental invoice posts Dr 1100 / Cr 1150 for the accrued amount.'
                 when 'record_when_billed' then 'The supplemental invoice is this entry (Dr 1100 / Cr 4010).'
                 when 'waive_no_entry' then 'No invoice is raised.' when 'hold_no_accrual' then 'No invoice until the usage is verified.' end
            when p.line_type = 'platform_modification_increment' then case p.selected_option
                 when 'contract_asset' then 'The November catch-up invoice posts Dr 1100 / Cr 2200.'
                 when 'unbilled_receivable' then 'The November catch-up invoice posts Dr 1100 / Cr 1150.'
                 when 'recognize_on_approval' then 'The invoice is this entry (Dr 1100 / Cr 4000).'
                 else 'No entry until the amendment is approved.' end
                 || ' The November under-billing is a billing follow-up with no October entry.' end as followup_note,
       p.o_amount as override_amount,
       (select tl.label from ref.treatment_line_types tl where tl.line_type = p.line_type) as line_type_label,
       p.o_approval_ref as entered_approval_ref
from pick p;

-- ---------- selector options per line (what the dropdown shows) ----------
create or replace view calc.v_treatment_options as
select l.line_id, l.external_id, l.customer, l.adjustment_kind, l.amount as line_amount, t.option_id as option_treatment, t.debit_account, t.credit_account,
       (t.option_id = l.policy_default_treatment) as is_policy_default, (t.option_id = l.selected_treatment) as is_selected,
       (t.option_id <> l.policy_default_treatment) as requires_reason,
       exists (select 1 from ref.chart_of_accounts a where a.account_number in (t.debit_account, t.credit_account, t.companion_debit, t.companion_credit) and a.placeholder) as uses_placeholder_account,
       case when l.adjustment_kind = 'concession_already_reflected' and t.warn_when_reflected then 'DOUBLE-COUNT WARNING: the accrual is already net of this concession; this reduces revenue a second time' end as warning,
       t.use_when as note,
       -- appended
       t.label as option_label, t.period, t.use_when, t.requires, t.sort_no, t.companion_debit, t.companion_credit, t.companion_label
from calc.v_adjustment_lines l
join ref.treatment_options t on t.line_type = l.line_type
where l.adjustment_kind <> 'contract_asset_reclass' and not (l.adjustment_kind = 'concession_unapproved' and not t.is_default);

-- ---------- journal lines: posted amount, own period and date ----------
create or replace view calc.v_journal_lines as
select l.external_id, l.entry_date as date, l.posting_period, x.account_number,
       a.account_number || ' ' || a.account_name as account_label, a.placeholder as account_is_placeholder,
       x.debit, x.credit,
       replace(l.finding_check, '_', ' ') || ' - ' || l.customer || ': ' || l.line_type_label || ', ' || lower(l.option_label)
         || case when l.period = 'nov' then ' (OUT-OF-PERIOD: November entry)' else '' end
         || ' [treatment: ' || l.selected_treatment || '] basis: ' || l.calc_basis as memo,
       l.netsuite_customer_internal_id as name, l.line_id, l.line_order, x.side_order
from calc.v_adjustment_lines l
cross join lateral (values (l.debit_account, l.posted_amount, null::numeric, 1), (l.credit_account, null::numeric, l.posted_amount, 2)) as x(account_number, debit, credit, side_order)
join ref.chart_of_accounts a on a.account_number = x.account_number
where l.treatment_valid and l.posts_entry;

-- net effect on OCTOBER revenue: only October-period lines; contra revenue (4090) nets against revenue
create or replace view calc.v_revenue_effect as
select a.account_number, a.account_name, a.placeholder as placeholder_account,
       coalesce(sum(j.credit), 0) - coalesce(sum(j.debit), 0) as credit_minus_debit
from ref.chart_of_accounts a
left join calc.v_journal_lines j on j.account_number = a.account_number and j.posting_period = (select journal_posting_period from ref.close_params)
where a.account_type in ('revenue', 'contra_revenue', 'expense') group by 1, 2, 3;

-- rollforward after the proposed OCTOBER entries only
create or replace view calc.v_rollforward_after_proposed as
select r.netsuite_customer_internal_id, r.salesforce_account_id, r.account_name, r.account_number, r.opening, r.oct_debits, r.oct_credits, r.closing_gl,
       coalesce(p.net, 0) as proposed_adjustment, r.closing_gl + coalesce(p.net, 0) as closing_after_proposed
from calc.v_rollforward r
left join (select name, account_number, sum(coalesce(debit, 0) - coalesce(credit, 0)) as net from calc.v_journal_lines
           where posting_period = (select journal_posting_period from ref.close_params) group by 1, 2) p
  on p.name = r.netsuite_customer_internal_id and p.account_number = r.account_number;

-- billing corrections: the October revenue effect counts only October-period lines and the amount actually posted
create or replace view calc.v_billing_corrections as
select f.finding_id, f.salesforce_account_id, f.customer, f.stream, f.direction,
       case f.direction when 'under' then 'supplemental invoice' else 'linked credit note' end as document_type,
       f.amount,
       (select proposed_billing_issue_date from ref.close_params) as proposed_issue_date, 'Nov 2026'::text as posting_period,
       (select period_start from ref.close_params) as service_period_start, (select period_end_exclusive from ref.close_params) as service_period_end_exclusive,
       case f.direction when 'under' then f.amount else -f.amount end as ar_effect,
       case when f.stream = 'platform' then case f.direction when 'under' then 'Dr 1100 / Cr 2200' end
            else case f.direction when 'under' then 'Dr 1100 / Cr 1150' else 'Dr 1150 / Cr 1100' end end as november_posting_pair,
       coalesce((select sum(case when l.line_type = 'usage_over_accrual' then -l.posted_amount else l.posted_amount end)
                 from calc.v_adjustment_lines l where l.salesforce_account_id = f.salesforce_account_id and l.stream = f.stream and l.adjustment_kind <> 'contract_asset_reclass' and l.posts_october
                   and l.line_type in ('usage_over_accrual', 'usage_missed_accrual', 'platform_modification_increment')), 0) as october_revenue_effect,
       'Controller approval required; not created in any live system' as status
from calc.v_findings f where f.in_variance_total and f.class = 'error';

-- reviewed items that need no October entry (wording updated for the new concession options)
create or replace view calc.v_adjustments_considered as
select f.finding_id, f.customer, f.check_code, f.class, f.amount,
       case
         when f.check_code = 'concession' and f.class = 'valid_explanation' then
           'No October entry: the approved concession is already in the October accrual (' || f.detail || '). Reducing the accrual again would reduce revenue twice. The November credit note reduces AR and releases unbilled usage only. (Other options are on the Journal entries page.)'
         when f.check_code = 'concession' and f.class = 'needs_info' then 'No entry: request is not approved by the Controller; it authorizes no credit and no revenue reduction.'
         when f.check_code = 'usage_variance' then 'No October entry: the October accrual already equals the contract-supported amount, so only the November billing correction applies.'
         when f.check_code = 'void_credit_note' then 'No entry: void credit note has no current effect and nothing was posted.'
         when f.check_code = 'unassigned_usage' then 'No entry: unverified usage is not accrued or assigned until Product Operations verifies ownership.'
         when f.check_code = 'missing_usage_invoice' then 'No separate entry: covered by the usage accrual line / not billable (see finding).'
         else 'No entry: diagnosis or timing item only (see finding).' end as reason
from calc.v_findings f
where not exists (select 1 from calc.v_adjustment_lines l where l.salesforce_account_id = f.salesforce_account_id and l.finding_check = f.check_code and l.posts_entry)
  and (f.salesforce_account_id is null or f.check_code in ('concession','usage_variance','void_credit_note','missing_usage_invoice','unassigned_usage'));

-- ---------- pre-export checks ----------
create or replace view calc.v_journal_export_checks as
with jl as materialized (select * from calc.v_journal_lines),
     al as materialized (select * from calc.v_adjustment_lines),
     bal as (select external_id, sum(coalesce(debit, 0)) d, sum(coalesce(credit, 0)) c from jl group by 1),
     ap as (select count(*) n from ref.journal_approvals a where exists (select 1 from jl where jl.external_id = a.external_id))
select 'Each journal balances' as check_name,
       case when exists (select 1 from bal where d <> c) then 'fail' else 'pass' end as status,
       (select count(*) || ' entries, ' || (select count(*) from jl) || ' lines, debits ' || sum(d) || ' = credits ' || sum(c) from bal) as detail
union all select 'Posting period is open',
       case when exists (select 1 from jl join ref.accounting_periods p on p.period = jl.posting_period where p.status = 'closed') then 'fail'
            when exists (select 1 from jl left join ref.accounting_periods p on p.period = jl.posting_period where p.period is null) then 'warning' else 'pass' end,
       (select string_agg(distinct jl.posting_period || ' is ' || p.status || ' (' || p.source || ')', '; ') from jl join ref.accounting_periods p on p.period = jl.posting_period)
union all select 'Placeholder accounts used',
       case when exists (select 1 from jl where account_is_placeholder) then 'warning' else 'pass' end,
       coalesce((select string_agg(distinct account_label || ' (PLACEHOLDER)', '; ') from jl where account_is_placeholder), 'none (default treatments use only supplied accounts)')
union all select 'No double-counted concession',
       case when exists (select 1 from al where double_count_warning is not null) then 'warning' else 'pass' end,
       coalesce((select string_agg(customer || ': ' || double_count_warning, '; ') from al where double_count_warning is not null), 'none')
union all select 'November entries kept separate',
       case when exists (select 1 from jl where (posting_period = (select journal_posting_period_nov from ref.close_params)) <> (external_id like 'BR-NOV26-%')) then 'fail' else 'pass' end,
       (select count(distinct external_id) from jl where external_id like 'BR-NOV26-%') || ' November entries (dated ' || coalesce((select journal_date_nov::text from ref.close_params), 'n/a') || '), excluded from the October entry total'
union all select 'Controller approval',
       case when (select count(distinct external_id) from jl) > 0 and (select n from ap) = (select count(distinct external_id) from jl) then 'pass' else 'pending' end,
       (select n from ap) || ' of ' || (select count(distinct external_id) from jl) || ' entries approved'
union all select 'Required approval references and amounts present',
       case when exists (select 1 from al where treatment_overridden and (('approval_ref' = any(requires) and coalesce(btrim(approval_ref), '') = '') or ('amount' = any(requires) and override_amount is null))) then 'fail' else 'pass' end,
       (select count(*) from al where treatment_overridden and cardinality(requires) > 0) || ' overrides need an approval reference or amount'
union all select 'Every override has a reason and an allowed treatment',
       case when exists (select 1 from al where not treatment_valid or (treatment_overridden and coalesce(btrim(override_reason), '') = '')) then 'fail' else 'pass' end,
       (select count(*) from al where treatment_overridden) || ' overrides';

-- ---------- writing a treatment: the database enforces what the screen asks for ----------
drop function public.ui_set_treatment(text, text, text, text);
drop function calc.set_treatment(text, text, text, text);
create function calc.set_treatment(p_line_id text, p_treatment text, p_reason text, p_by text, p_approval_ref text default null, p_amount numeric default null) returns void language plpgsql as $$
declare l record; o record;
begin
  select * into l from calc.v_adjustment_lines where line_id = p_line_id;
  if not found then raise exception 'unknown adjustment line %', p_line_id; end if;
  if l.adjustment_kind = 'contract_asset_reclass' then raise exception 'the contract asset reclass is fixed by policy and follows the Meridian true-up treatment'; end if;
  select * into o from ref.treatment_options where line_type = l.line_type and option_id = p_treatment;
  if not found then raise exception 'treatment % is not allowed for line %', p_treatment, p_line_id; end if;
  if l.adjustment_kind = 'concession_unapproved' and not o.is_default then raise exception 'a concession without an approval reference cannot generate an entry'; end if;
  if o.is_default then
    delete from ref.adjustment_treatments where line_id = p_line_id; return;      -- back on the default: not an override, no reason needed
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'override requires a reason'; end if;
  if 'approval_ref' = any(o.requires) and coalesce(btrim(p_approval_ref), '') = '' then raise exception 'this treatment requires an approval reference'; end if;
  if 'amount' = any(o.requires) and (p_amount is null or p_amount <= 0 or p_amount >= l.amount) then
    raise exception 'this treatment requires a reduced amount greater than 0 and less than %', l.amount;
  end if;
  insert into ref.adjustment_treatments (line_id, treatment, reason, set_by, approval_ref, override_amount)
  values (p_line_id, p_treatment, p_reason, p_by, case when 'approval_ref' = any(o.requires) then btrim(p_approval_ref) end, case when 'amount' = any(o.requires) then p_amount end)
  on conflict (line_id) do update set treatment = excluded.treatment, reason = excluded.reason, set_by = excluded.set_by, set_at = now(),
    approval_ref = excluded.approval_ref, override_amount = excluded.override_amount;
end $$;
create function public.ui_set_treatment(p_line_id text, p_treatment text, p_reason text, p_by text default null, p_approval_ref text default null, p_amount numeric default null) returns void
language plpgsql security definer set search_path = ops, public, calc, ref as $$
declare eid text; eid2 text;
begin
  select external_id into eid from calc.v_adjustment_lines where line_id = p_line_id;
  perform calc.set_treatment(p_line_id, p_treatment, p_reason, coalesce(nullif(btrim(p_by), ''), 'Controller (demo, no sign-in)'), p_approval_ref, p_amount);
  select external_id into eid2 from calc.v_adjustment_lines where line_id = p_line_id;
  delete from ref.journal_approvals where external_id in (eid, eid2);      -- changing a treatment changes the entry: its approval no longer applies
end $$;
revoke all on function public.ui_set_treatment(text, text, text, text, text, numeric) from public, anon, authenticated;
grant execute on function public.ui_set_treatment(text, text, text, text, text, numeric) to service_role;


create or replace function public.ui_clear_treatment(p_line_id text) returns void
language plpgsql security definer set search_path = ops, public, calc, ref as $$
declare eid text; eid2 text;
begin
  select external_id into eid from calc.v_adjustment_lines where line_id = p_line_id;
  perform calc.clear_treatment(p_line_id);
  select external_id into eid2 from calc.v_adjustment_lines where line_id = p_line_id;
  delete from ref.journal_approvals where external_id in (eid, eid2);
end $$;

-- ---------- Close overview and run record: October entries only ----------
create or replace view public.ui_overview_q2_live as
select (select count(*) from calc.v_billing_corrections) as billing_corrections,
       (select count(distinct external_id) from calc.v_adjustment_lines where posts_october) as october_accounting_adjustments,
       (select count(*) from public.ui_findings_list where class = 'needs_info') as need_more_information,
       (select count(*) from public.ui_findings_list where class = 'valid_explanation') as valid_explanations;
create or replace view public.ui_overview_q3_live as
select sort_no, label, amount from (
  select 1 as sort_no, 'Usage accrual reduction (over-billed)' as label, sum(posted_amount) as amount from calc.v_adjustment_lines where posts_october and adjustment_kind in ('usage_reduce', 'concession_credit')
  union all select 2, 'Usage accrual increase (under-billed)', sum(posted_amount) from calc.v_adjustment_lines where posts_october and adjustment_kind = 'usage_increase'
  union all select 3, 'Platform recognition true-up (upgrade)', sum(posted_amount) from calc.v_adjustment_lines where posts_october and adjustment_kind = 'platform_increase'
  union all select 4, 'Contra revenue, approved credit (placeholder account 4090)', sum(posted_amount) from calc.v_adjustment_lines where posts_october and selected_treatment = 'contra_presentation'
) x where amount is not null and amount <> 0;
create or replace view public.ui_overview_q3_summary_live as
select (select count(distinct external_id) from calc.v_adjustment_lines where posts_october) as proposed_entries,
       (select coalesce(sum(credit_minus_debit), 0) from calc.v_revenue_effect where account_number in ('4000', '4010', '4090')) as net_revenue_effect,
       (select count(*) from calc.v_adjustment_lines where adjustment_kind = 'concession_already_reflected' and not posts_entry) as concessions_already_reflected,
       (select count(*) from calc.v_adjustment_lines where uses_placeholder_account and posts_entry) as lines_using_placeholder_accounts;

create or replace function ops.record_run(p_commit text, p_period text default 'Oct 2026') returns int language plpgsql as $$
declare rid int; t0 timestamptz := clock_timestamp();
begin
  perform calc.refresh_findings();
  perform ops.refresh_ui('all');
  insert into ops.runs (period, started_at, finished_at, git_commit, input_counts, output_totals, inputs_applied, findings_snapshot)
  select p_period, t0, clock_timestamp(), p_commit,
    (select jsonb_object_agg(source_file, db_rows) from public.load_manifest_check),
    jsonb_build_object(
      'platform_expected_alloc', (select sum(expected_invoices_allocated_to_period) from calc.v_expected_platform),
      'platform_billed_alloc', (select sum(billed_allocated_to_period) from calc.v_billed_platform),
      'usage_expected_net', (select sum(usage_expected_net) from calc.v_expected_vs_billed),
      'usage_billed_net', (select sum(usage_billed_net) from calc.v_expected_vs_billed),
      'under_billed_usage', (select sum(usage_under_billed) from calc.v_expected_vs_billed),
      'over_billed_usage', (select sum(usage_over_billed) from calc.v_expected_vs_billed),
      'under_billed_platform', (select sum(platform_under_billed) from calc.v_expected_vs_billed),
      'findings', (select count(*) from calc.v_findings),
      'entries', (select count(distinct external_id) from calc.v_journal_lines where posting_period = (select journal_posting_period from ref.close_params)),
      'journal_debits', (select sum(debit) from calc.v_journal_lines where posting_period = (select journal_posting_period from ref.close_params)),
      'controls_pass', (select count(*) from calc.v_controls where status = 'pass'),
      'verified_usage_runs', (select sum(units) from stg.usage_verified where service_date >= (select period_start from ref.close_params) and service_date < (select period_end_exclusive from ref.close_params)),
      'unassigned_usage_runs', (select coalesce(sum(units), 0) from stg.usage_unverified where service_date >= (select period_start from ref.close_params) and service_date < (select period_end_exclusive from ref.close_params))),
    (select coalesce(jsonb_agg(jsonb_build_object('workspace', v.product_account_id, 'customer', split_part(a.account_name, ',', 1), 'evidence_ref', v.evidence_ref, 'evidence_note', v.evidence_note, 'verified_by', v.verified_by) order by v.product_account_id), '[]'::jsonb)
       from ref.workspace_verifications v join raw.salesforce_accounts a on a.account_id = v.salesforce_account_id),
    ops.findings_snapshot_json()
  returning run_id into rid;
  return rid;
end $$;

-- ---------- Journal entries screen views ----------
drop view public.ui_je_options; drop view public.ui_je_entries; drop view public.ui_je_lines; drop view public.ui_je_summary;
create view public.ui_je_lines as
select l.line_id, l.external_id, l.customer, f.display_id, l.adjustment_kind, l.line_type, l.line_type_label,
       case l.adjustment_kind when 'usage_reduce' then 'Reduce October usage accrual' when 'usage_increase' then 'Accrue missing October usage revenue'
            when 'platform_increase' then 'Platform recognition true-up' when 'contract_asset_reclass' then 'Contract asset reclass'
            when 'concession_credit' then 'Net October usage accrual of approved credit' when 'concession_already_reflected' then 'Approved concession (already in the accrual)'
            when 'concession_unapproved' then 'Concession request (no approval on file)' end as adjustment_label,
       case when l.adjustment_kind = 'contract_asset_reclass' or l.selected_treatment = l.policy_default_treatment then
              case l.adjustment_kind when 'usage_reduce' then 'Reduce October usage accrual to the contract-supported amount' when 'usage_increase' then 'Accrue missing October usage revenue'
                   when 'platform_increase' then 'Recognize the platform upgrade increment for October' when 'contract_asset_reclass' then 'Recognize the platform upgrade increment for October'
                   when 'concession_credit' then 'Approved concession on October usage' when 'concession_already_reflected' then 'Approved concession on October usage (already in the accrual)'
                   when 'concession_unapproved' then 'Concession requested, not approved: no entry' end
            else l.line_type_label || ': ' || l.option_label end as entry_title,
       l.calc_basis, l.amount, l.posted_amount, l.direction, l.selected_treatment, l.option_label, l.policy_default_treatment, l.treatment_overridden, l.override_reason, l.posts_entry, l.posts_october,
       l.period, l.posting_period, case l.period when 'oct' then l.posting_period when 'nov' then l.posting_period else null end as period_label,
       (l.adjustment_kind = 'contract_asset_reclass') as fixed_by_policy, l.debit_account, l.credit_account,
       da.account_number || ' ' || da.account_name as debit_label, ca.account_number || ' ' || ca.account_name as credit_label,
       l.uses_placeholder_account, l.placeholder_warning, l.double_count_warning, l.use_when, l.requires, l.followup_note, l.approval_ref, l.override_amount, l.line_order
from calc.v_adjustment_lines l
left join public.ui_findings_list f on f.finding_id = l.finding_id
left join ref.chart_of_accounts da on da.account_number = l.debit_account left join ref.chart_of_accounts ca on ca.account_number = l.credit_account;

create view public.ui_je_options as
select o.line_id, o.option_treatment, o.option_label, o.period, o.use_when, o.requires, o.is_policy_default, o.is_selected, o.requires_reason, o.uses_placeholder_account, o.warning, o.note, o.sort_no,
       da.account_number || ' ' || da.account_name as debit_label, ca.account_number || ' ' || ca.account_name as credit_label,
       dc.account_number || ' ' || dc.account_name as companion_debit_label, cc.account_number || ' ' || cc.account_name as companion_credit_label
from calc.v_treatment_options o
left join ref.chart_of_accounts da on da.account_number = o.debit_account left join ref.chart_of_accounts ca on ca.account_number = o.credit_account
left join ref.chart_of_accounts dc on dc.account_number = o.companion_debit left join ref.chart_of_accounts cc on cc.account_number = o.companion_credit;

create view public.ui_je_entries as
select l.external_id, min(l.customer) as customer, min(l.display_id) as display_id, min(l.line_order) as ord,
       (array_agg(l.adjustment_kind order by l.line_order))[1] as primary_kind,
       (array_agg(l.entry_title order by l.line_order))[1] as title,
       (array_agg(l.period order by l.line_order))[1] as period,
       (array_agg(l.posting_period order by l.line_order))[1] as posting_period,
       case when not bool_or(l.posts_entry) then 'No entry' when exists (select 1 from ref.journal_approvals a where a.external_id = l.external_id) then 'Approved' else 'Draft' end as status,
       bool_or(l.posts_entry) as posts_entry
from public.ui_je_lines l group by l.external_id;

create view public.ui_je_summary as
with jl as materialized (select * from calc.v_journal_lines),
     al as materialized (select * from calc.v_adjustment_lines),
     re as materialized (select * from calc.v_revenue_effect),
     ap as materialized (select external_id from ref.journal_approvals),
     cp as materialized (select journal_posting_period as oct, journal_posting_period_nov as nov from ref.close_params)
select (select coalesce(sum(debit), 0) from jl where posting_period = (select oct from cp)) as debits,
       (select coalesce(sum(credit), 0) from jl where posting_period = (select oct from cp)) as credits,
       not exists (select 1 from (select external_id from jl group by 1 having sum(coalesce(debit, 0)) <> sum(coalesce(credit, 0))) u) as balanced,
       (select count(distinct external_id) from jl) as entries, (select count(*) from jl) as lines,
       (select coalesce(sum(credit_minus_debit), 0) from re where account_number in ('4000', '4010', '4090')) as net_revenue_effect,
       (select coalesce(sum(credit_minus_debit), 0) from re where account_number = '4010') as usage_effect,
       (select coalesce(sum(credit_minus_debit), 0) from re where account_number = '4000') as platform_effect,
       (select coalesce(sum(credit_minus_debit), 0) from re where account_number = '4090') as contra_effect,
       (select count(*) from ap where external_id in (select external_id from jl)) as approved_entries,
       (select count(*) from al where treatment_overridden) as overrides,
       (select count(*) from al where double_count_warning is not null) as double_count_lines,
       (select count(*) from al where uses_placeholder_account and posts_entry) as placeholder_lines,
       (select count(distinct external_id) from jl where posting_period = (select oct from cp)) as oct_entries,
       (select count(distinct external_id) from jl where posting_period = (select nov from cp)) as nov_entries,
       (select coalesce(sum(debit), 0) from jl where posting_period = (select nov from cp)) as nov_debits,
       (select coalesce(sum(credit), 0) from jl where posting_period = (select nov from cp)) as nov_credits,
       (select count(*) from al where posts_entry and uses_placeholder_account) as placeholder_posting_lines;

create or replace view public.ui_export_lines as
select external_id, date, posting_period, account_label, account_is_placeholder, debit, credit, memo, name, line_order, side_order from calc.v_journal_lines;
grant select on public.ui_je_lines, public.ui_je_options, public.ui_je_entries, public.ui_je_summary to anon, authenticated;

-- ---------- open items: held lines create or keep an open item; wording follows the new options ----------
do $$ declare v text;
begin
  v := pg_get_viewdef('public.ui_open_items_live'::regclass, true);
  v := rtrim(v, E'; \n');
  v := replace(v, 'Accounts 4090 (contra revenue) and 6900 (write-off) are not in the supplied chart of accounts. No default entry uses them.',
                  'Accounts 2250 (refund liability), 4090 (contra revenue) and 6900 (write-off) are not in the supplied chart of accounts. No default entry uses them, and no treatment option uses 6900.');
  v := replace(v, 'The default accrual treatment is proposed.', 'The default contract-asset treatment is proposed.');
  v := replace(v, 'None. A contra-revenue entry would reduce revenue twice (selectable on Journal entries with a warning).', 'None. Reducing the accrual again would reduce revenue twice (selectable on Journal entries with a warning).');
  v := replace(v, 'Placeholder accounts 4090 and 6900', 'Placeholder accounts 2250, 4090 and 6900');
  execute 'create or replace view public.ui_open_items_live as select * from (select * from (' || v || ') base union all '
    || $q$select 'H-' || row_number() over (order by l.external_id), 'Held line: ' || split_part(l.customer, ',', 1) || ' (' || l.option_label || ')', 'The selected treatment records no entry: ' || l.use_when,
            'Resolve the open question, then choose an entry treatment on the Journal entries page.', 'Amount held: $' || to_char(l.amount, 'FM999,990.00') || '.', 'Controller', 'Open'
          from calc.v_adjustment_lines l where l.selected_treatment in ('hold_no_accrual', 'hold_no_entry')) u order by case when ref like 'O-%' then 0 else 1 end, ref$q$;
end $$;

drop materialized view public.ui_open_items;
create materialized view public.ui_open_items as select * from public.ui_open_items_live;
grant select on public.ui_open_items to anon, authenticated;

-- the old Accrual / Contra / Write-off pairs are replaced by ref.treatment_options
drop table ref.treatment_account_pairs;
revoke all on all tables in schema calc from anon, authenticated;
revoke all on all tables in schema ref from anon, authenticated;
