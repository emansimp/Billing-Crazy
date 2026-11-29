-- 0038: let the Controller / owners complete the last two close steps in the app.
--  - an OPEN ITEM can be marked resolved (name optional, note REQUIRED) and reopened;
--  - a PENDING control can be accepted as a visible EXCEPTION (reason REQUIRED) and revoked. A failing control cannot be accepted, and a pass stays a pass.
-- Every action is logged (who, when, why). Source data and calculations are untouched. Writes go through server routes (service role) only.

create table if not exists ops.close_actions (
  id bigserial primary key, kind text not null check (kind in ('open_item', 'control_exception')), ref text not null,
  action text not null check (action in ('resolved', 'reopened', 'accepted', 'revoked')), by text not null, note text, at timestamptz not null default now(),
  check (action in ('reopened', 'revoked') or length(btrim(coalesce(note, ''))) > 0)      -- resolving or accepting needs a stated reason
);
alter table ops.close_actions enable row level security; revoke all on ops.close_actions from anon, authenticated;

create or replace view public.ui_close_actions_state as
select distinct on (kind, ref) kind, ref, action, by as acted_by, note, at as acted_at from ops.close_actions order by kind, ref, id desc;

create or replace view public.ui_open_items_state as
select o.ref, o.item, o.what_we_know, o.what_is_missing, o.exposure, o.owner,
       case when a.action = 'resolved' then 'Resolved' else o.status end as status,
       o.status as source_status, case when a.action = 'resolved' then a.acted_by end as resolved_by, case when a.action = 'resolved' then a.note end as resolved_note,
       case when a.action = 'resolved' then a.acted_at end as resolved_at
from public.ui_open_items o left join public.ui_close_actions_state a on a.kind = 'open_item' and a.ref = o.ref;

create or replace view public.ui_controls_state as
select c.control_id, c.control_group, c.control_name, c.expected, c.found, c.status, c.source, c.detail,
       coalesce(c.status = 'pending' and a.action = 'accepted', false) as exception_accepted, case when c.status = 'pending' and a.action = 'accepted' then a.acted_by end as exception_by,
       case when c.status = 'pending' and a.action = 'accepted' then a.note end as exception_reason
from public.ui_controls c left join public.ui_close_actions_state a on a.kind = 'control_exception' and a.ref = c.control_id;

create or replace view public.ui_controls_summary_state as
select count(*) filter (where status = 'pass') as verified, count(*) as total, count(*) filter (where status = 'fail') as failing,
       count(*) filter (where status = 'pending' and not exception_accepted) as open, count(*) filter (where exception_accepted) as accepted,
       coalesce(string_agg(control_id || ' ' || control_name, '; ' order by control_id) filter (where status = 'pending' and not exception_accepted), 'none') as open_names
from public.ui_controls_state;

-- ---------- checklist, tasks and summary now follow these actions ----------
create or replace view public.ui_close_checklist as
with fl as materialized (select finding_id, class from public.ui_findings_list),
     dec as materialized (select finding_id, decision from ops.finding_decisions),
     act as materialized (select f.finding_id, d.decision from fl f left join dec d using (finding_id) where f.class in ('error', 'needs_info')),
     cor as materialized (select c.finding_id, d.decision from public.ui_billing_corrections_live c left join dec d using (finding_id) where c.status <> 'Already issued'),
     ent as materialized (select distinct external_id from calc.v_journal_lines),
     chk as materialized (select check_name, status from calc.v_journal_export_checks),
     oi as materialized (select ref, status from public.ui_open_items_state),
     cs as materialized (select * from public.ui_controls_summary_state),
     mf as materialized (select status from public.load_manifest_check),
     lr as materialized (select run_id, finished_at from ops.runs order by run_id desc limit 1)
select 1 as sort_no, 'Source data loaded and counted' as step,
       case when count(*) filter (where status <> 'PASS') = 0 and count(*) > 0 then 'done' else 'blocked' end as status,
       count(*) filter (where status = 'PASS') || ' of ' || count(*) || ' files' as progress, 'Row counts match the stated source counts for every contest file.' as detail, 'Revenue Accounting' as owner, '/reconciliation/controls' as href from mf
union all select 2, 'Controls verified', case when cs.failing > 0 then 'blocked' when cs.open > 0 then 'open' else 'done' end,
       cs.verified || ' of ' || cs.total || ' controls' || case when cs.accepted > 0 then ' + ' || cs.accepted || ' accepted exception' || case when cs.accepted > 1 then 's' else '' end else '' end,
       case when cs.failing > 0 then 'A control is failing and must be fixed.' when cs.open > 0 then 'Open: ' || cs.open_names || '. Resolve it, or accept it as a visible exception with a reason.'
            when cs.accepted > 0 then 'Accepted as an exception: ' || (select string_agg(control_id || ' (' || exception_reason || ')', '; ') from public.ui_controls_state where exception_accepted) || '.' else 'Every control passes.' end,
       'Product Ops', '/reconciliation/controls' from cs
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
       count(*) filter (where status <> 'Open') || ' of ' || count(*) || ' items', 'Owner confirmations and evidence still needed: ' || count(*) filter (where status = 'Open') || '. Mark each resolved, with a note, on the Assumptions and open items page.', 'Owners listed', '/reconciliation/assumptions' from oi
union all select 8, 'Latest run recorded', case when run_id is not null then 'done' else 'open' end, coalesce('run #' || run_id, 'none'),
       coalesce('Recorded ' || to_char(finished_at at time zone 'America/Denver', 'Mon FMDD, FMHH12:MI AM') || ' MT. Every screen reflects this run.', 'Run the reconciliation.'), 'Revenue Accounting', '/journal' from lr;

create or replace view public.ui_close_tasks as
with dec as materialized (select finding_id, decision from ops.finding_decisions),
     ent as materialized (select j.external_id, min(l.customer) as customer from calc.v_journal_lines j join calc.v_adjustment_lines l on l.line_id = j.line_id group by j.external_id)
select 2 as step_no, row_number() over (order by c.control_id) as seq,
       case when c.exception_accepted then 'Control ' || c.control_id || ': ' || c.control_name || ' (accepted as an exception: ' || c.exception_reason || ')' else 'Resolve control ' || c.control_id || ': ' || c.control_name || ', or accept it as an exception with a reason' end as task,
       'Product Ops' as owner, '/reconciliation/controls' as href, c.exception_accepted as done
from public.ui_controls_state c where c.status <> 'pass'
union all
select 3, row_number() over (order by f.sort_no), f.display_id || ' ' || case when f.customer like 'UNASSIGNED%' then 'Unassigned workspace' else f.customer end || ': '
         || case f.class when 'error' then 'decide on the recommendation (' || lower(f.next_step) || ')' else 'get the missing information (' || lower(f.next_step) || ')' end,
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
select 7, row_number() over (order by o.ref), o.ref || ' ' || o.item || ': ' || coalesce(o.resolved_note, o.what_is_missing), o.owner, '/reconciliation/assumptions', o.status <> 'Open'
from public.ui_open_items_state o;

create or replace view public.ui_close_summary as
select count(*) filter (where status = 'done') as done_steps, count(*) as total_steps, count(*) filter (where status = 'blocked') as blocked_steps,
       coalesce(string_agg(step, '; ' order by sort_no) filter (where status <> 'done'), 'Nothing left') as left_to_do,
       (count(*) filter (where status = 'done') = count(*)) as ready_to_close,
       round(100.0 * count(*) filter (where status = 'done') / nullif(count(*), 0)) as pct_done,
       (select count(*) from public.ui_close_tasks where not done) as open_tasks,
       (select count(*) from public.ui_close_tasks) as listed_tasks,
       (select count(*) from public.ui_controls_state where exception_accepted) as exceptions,
       (select string_agg(control_id || ': ' || exception_reason, '; ') from public.ui_controls_state where exception_accepted) as exception_note
from public.ui_close_checklist;

-- ---------- write RPCs (service role only) ----------
create or replace function public.ui_resolve_open_item(p_ref text, p_by text, p_note text) returns void language plpgsql security definer set search_path = ops, public as $$
begin
  if not exists (select 1 from public.ui_open_items where ref = p_ref) then raise exception 'unknown open item %', p_ref; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'a note stating how it was resolved is required'; end if;
  if (select status from public.ui_open_items_state where ref = p_ref) <> 'Open' then raise exception 'open item % is not open', p_ref; end if;
  insert into ops.close_actions (kind, ref, action, by, note) values ('open_item', p_ref, 'resolved', coalesce(nullif(btrim(p_by), ''), 'Controller (demo, no sign-in)'), btrim(p_note));
end $$;
create or replace function public.ui_reopen_open_item(p_ref text, p_by text) returns void language plpgsql security definer set search_path = ops, public as $$
begin
  if not exists (select 1 from public.ui_open_items_state where ref = p_ref and resolved_by is not null) then raise exception 'open item % was not resolved in the app', p_ref; end if;
  insert into ops.close_actions (kind, ref, action, by) values ('open_item', p_ref, 'reopened', coalesce(nullif(btrim(p_by), ''), 'Controller (demo, no sign-in)'));
end $$;
create or replace function public.ui_accept_control_exception(p_control text, p_by text, p_reason text) returns void language plpgsql security definer set search_path = ops, public as $$
declare st text;
begin
  select status into st from public.ui_controls where control_id = p_control;
  if st is null then raise exception 'unknown control %', p_control; end if;
  if st <> 'pending' then raise exception 'only a pending (open) control can be accepted as an exception; % is %', p_control, st; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'a reason is required to accept an exception'; end if;
  insert into ops.close_actions (kind, ref, action, by, note) values ('control_exception', p_control, 'accepted', coalesce(nullif(btrim(p_by), ''), 'Controller (demo, no sign-in)'), btrim(p_reason));
end $$;
create or replace function public.ui_revoke_control_exception(p_control text, p_by text) returns void language plpgsql security definer set search_path = ops, public as $$
begin
  if not exists (select 1 from public.ui_controls_state where control_id = p_control and exception_accepted) then raise exception 'control % has no accepted exception', p_control; end if;
  insert into ops.close_actions (kind, ref, action, by) values ('control_exception', p_control, 'revoked', coalesce(nullif(btrim(p_by), ''), 'Controller (demo, no sign-in)'));
end $$;
create or replace function public.ui_reset_demo() returns void language plpgsql security definer set search_path = ops, public, calc, ref as $$
begin
  delete from ops.finding_decisions where true;
  delete from ops.finding_decision_log where true;
  delete from ref.adjustment_treatments where true;
  delete from ref.journal_approvals where true;
  delete from ref.workspace_verifications where true;
  delete from ops.close_actions where true;
end $$;
do $$ declare f text; begin
  foreach f in array array['ui_resolve_open_item(text,text,text)', 'ui_reopen_open_item(text,text)', 'ui_accept_control_exception(text,text,text)', 'ui_revoke_control_exception(text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
grant select on public.ui_close_actions_state, public.ui_open_items_state, public.ui_controls_state, public.ui_controls_summary_state, public.ui_close_checklist, public.ui_close_tasks, public.ui_close_summary to anon, authenticated;
