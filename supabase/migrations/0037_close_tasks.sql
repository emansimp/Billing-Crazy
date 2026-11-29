-- 0037: concrete action items under each close step. Live view: tasks check off as decisions and approvals are recorded.
-- Every task is generated from data (a failing control, an undecided finding, an unapproved correction or entry, an open item); nothing is typed in.

create or replace view public.ui_close_tasks as
with dec as materialized (select finding_id, decision from ops.finding_decisions),
     ent as materialized (select j.external_id, min(l.customer) as customer, sum(j.debit) as amount from calc.v_journal_lines j join calc.v_adjustment_lines l on l.line_id = j.line_id group by j.external_id)
select 2 as step_no, row_number() over (order by c.control_id) as seq, 'Resolve control ' || c.control_id || ': ' || c.control_name as task,
       'Product Ops' as owner, '/reconciliation/controls' as href, false as done
from public.ui_controls c where c.status <> 'pass'
union all
select 3, row_number() over (order by f.sort_no), f.display_id || ' ' || case when f.customer like 'UNASSIGNED%' then 'Unassigned workspace' else f.customer end || ': '
         || case f.class when 'error' then 'decide on the recommendation (' || lower(f.next_step) || ')'
                         else 'get the missing information (' || lower(f.next_step) || ')' end,
       f.owner, '/findings/' || f.display_id, coalesce(d.decision in ('approved', 'valid_explanation_marked'), false)
from public.ui_findings_list f left join dec d using (finding_id) where f.class in ('error', 'needs_info')
union all
select 4, row_number() over (order by c.ref), c.ref || ' ' || c.customer || ': approve the ' || lower(c.document) || ' of $' || to_char(c.amount, 'FM999,990.00') || ', proposed issue date ' || to_char(c.proposed_issue_date, 'Mon FMDD'),
       'Controller', '/overview#corrections', coalesce(d.decision = 'approved', false)
from public.ui_billing_corrections_live c left join dec d using (finding_id) where c.status <> 'Already issued'
union all
select 5, row_number() over (order by e.external_id), 'Approve entry ' || e.external_id || ' (' || split_part(e.customer, ',', 1) || ')',
       'Controller', '/journal#' || e.external_id, exists (select 1 from ref.journal_approvals a where a.external_id = e.external_id)
from ent e
union all
select 7, row_number() over (order by o.ref), o.ref || ' ' || o.item || ': ' || o.what_is_missing, o.owner, '/reconciliation/assumptions', o.status <> 'Open'
from public.ui_open_items o;

create or replace view public.ui_close_summary as
select count(*) filter (where status = 'done') as done_steps, count(*) as total_steps, count(*) filter (where status = 'blocked') as blocked_steps,
       coalesce(string_agg(step, '; ' order by sort_no) filter (where status <> 'done'), 'Nothing left') as left_to_do,
       (count(*) filter (where status = 'done') = count(*)) as ready_to_close,
       round(100.0 * count(*) filter (where status = 'done') / nullif(count(*), 0)) as pct_done,
       (select count(*) from public.ui_close_tasks where not done) as open_tasks,
       (select count(*) from public.ui_close_tasks) as listed_tasks
from public.ui_close_checklist;

grant select on public.ui_close_tasks, public.ui_close_summary to anon, authenticated;
