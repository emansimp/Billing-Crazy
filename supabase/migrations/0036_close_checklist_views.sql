-- 0036: the Close overview is about CLOSING the period: a checklist of what is done and what is left, and the key dates.
-- Live views (they follow decisions and approvals immediately); every number is computed here, the page only displays it.

create or replace view public.ui_close_checklist as
with fl as materialized (select finding_id, class from public.ui_findings_list),
     dec as materialized (select finding_id, decision from ops.finding_decisions),
     act as materialized (select f.finding_id, d.decision from fl f left join dec d using (finding_id) where f.class in ('error', 'needs_info')),
     cor as materialized (select c.finding_id, d.decision from public.ui_billing_corrections_live c left join dec d using (finding_id) where c.status <> 'Already issued'),
     ent as materialized (select distinct external_id from calc.v_journal_lines),
     chk as materialized (select check_name, status from calc.v_journal_export_checks),
     oi as materialized (select ref, status from public.ui_open_items),
     rd as materialized (select * from public.ui_readiness),
     mf as materialized (select status from public.load_manifest_check),
     lr as materialized (select run_id, finished_at from ops.runs order by run_id desc limit 1)
select 1 as sort_no, 'Source data loaded and counted' as step,
       case when count(*) filter (where status <> 'PASS') = 0 and count(*) > 0 then 'done' else 'blocked' end as status,
       count(*) filter (where status = 'PASS') || ' of ' || count(*) || ' files' as progress, 'Row counts match the stated source counts for every contest file.' as detail, 'Revenue Accounting' as owner, '/reconciliation/controls' as href from mf
union all select 2, 'Controls verified', case when rd.failed > 0 then 'blocked' when rd.pending > 0 then 'open' else 'done' end, rd.verified || ' of ' || rd.total || ' controls',
       case when rd.pending + rd.failed = 0 then 'Every control passes.' else 'Open: ' || rd.pending_names || '.' end, 'Product Ops', '/reconciliation/controls' from rd
union all select 3, 'Findings decided', case when count(*) filter (where decision in ('approved', 'valid_explanation_marked')) = count(*) then 'done' else 'open' end,
       count(*) filter (where decision in ('approved', 'valid_explanation_marked')) || ' of ' || count(*) || ' findings',
       'Errors and Needs-info findings still waiting for a Controller decision: ' || count(*) filter (where decision is null or decision not in ('approved', 'valid_explanation_marked')) || '.', 'Controller', '/overview#findings' from act
union all select 4, 'Billing corrections approved', case when count(*) filter (where decision = 'approved') = count(*) then 'done' else 'open' end,
       count(*) filter (where decision = 'approved') || ' of ' || count(*) || ' documents',
       'Credit notes and supplemental invoices, dated in November. A correction is not an automatic revenue adjustment.', 'Controller', '/overview#corrections' from cor
union all select 5, 'Journal entries approved', case when (select count(*) from ent) > 0 and (select count(*) from ref.journal_approvals a join ent using (external_id)) = (select count(*) from ent) then 'done' else 'open' end,
       (select count(*) from ref.journal_approvals a join ent using (external_id)) || ' of ' || (select count(*) from ent) || ' entries', 'Proposed October adjusting entries; the NetSuite export unlocks once all are approved. Nothing is posted from this app.', 'Controller', '/journal'
union all select 6, 'Pre-export checks', case when count(*) filter (where status = 'fail') > 0 then 'blocked' when count(*) filter (where status <> 'pass') > 0 then 'open' else 'done' end,
       count(*) filter (where status = 'pass') || ' of ' || count(*) || ' pass',
       case when count(*) filter (where status <> 'pass') = 0 then 'Balanced, period open, no placeholder accounts used.' else 'Not yet passing: ' || string_agg(check_name, '; ') filter (where status <> 'pass') || '.' end, 'Revenue Accounting', '/journal/export' from chk
union all select 7, 'Open items resolved', case when count(*) filter (where status = 'Open') = 0 then 'done' else 'open' end,
       count(*) filter (where status <> 'Open') || ' of ' || count(*) || ' items', 'Owner confirmations and evidence still needed: ' || count(*) filter (where status = 'Open') || '.', 'Owners listed', '/reconciliation/assumptions' from oi
union all select 8, 'Latest run recorded', case when run_id is not null then 'done' else 'open' end, coalesce('run #' || run_id, 'none'),
       coalesce('Recorded ' || to_char(finished_at at time zone 'America/Denver', 'Mon FMDD, FMHH12:MI AM') || ' MT. Every screen reflects this run.', 'Run the reconciliation.'), 'Revenue Accounting', '/journal' from lr;

create or replace view public.ui_close_summary as
select count(*) filter (where status = 'done') as done_steps, count(*) as total_steps, count(*) filter (where status = 'blocked') as blocked_steps,
       coalesce(string_agg(step, '; ' order by sort_no) filter (where status <> 'done'), 'Nothing left') as left_to_do,
       (count(*) filter (where status = 'done') = count(*)) as ready_to_close,
       round(100.0 * count(*) filter (where status = 'done') / nullif(count(*), 0)) as pct_done
from public.ui_close_checklist;

create or replace view public.ui_close_dates as
select 1 as sort_no, 'Service period' as label, to_char(p.period_start, 'Mon FMDD') || ' to ' || to_char(p.period_end_exclusive - 1, 'Mon FMDD, YYYY') as value, 'Platform and usage for October 2026.' as note from ref.close_params p
union all select 2, 'Evidence cutoff', to_char(p.cutoff at time zone 'America/Denver', 'Mon FMDD, YYYY, FMHH12:MI AM') || ' MT', 'Usage and documents ingested after this time are not in the review.' from ref.close_params p
union all select 3, 'October entries dated', to_char(p.journal_date, 'Mon FMDD, YYYY'), 'Posting period ' || p.journal_posting_period || ' is ' || coalesce((select status from ref.accounting_periods where period = p.journal_posting_period), 'unknown') || '.' from ref.close_params p
union all select 4, 'Proposed billing issue date', to_char(p.proposed_billing_issue_date, 'Mon FMDD, YYYY'), 'November date for credit notes and supplemental invoices. The Controller confirms it.' from ref.close_params p
union all select 5, 'November entries dated', to_char(p.journal_date_nov, 'Mon FMDD, YYYY'), 'Only if a treatment that posts in November is chosen.' from ref.close_params p;

grant select on public.ui_close_checklist, public.ui_close_summary, public.ui_close_dates to anon, authenticated;
