-- 0035: AI database cross-reference and confidence score.
-- A read-only role (ai_readonly) that the app's server-side AI route uses to re-query the database. It can SELECT only from the views in schema ai
-- (approved views: nothing in raw / stg / calc / ref / ops / public). The password is set out of band by scripts/setup_ai_readonly.py and is never in git.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'ai_readonly') then
    create role ai_readonly nologin nosuperuser nocreatedb nocreaterole noinherit;
  end if;
end $$;
alter role ai_readonly set statement_timeout = '5s';                    -- every query is cut off after 5 seconds
alter role ai_readonly set default_transaction_read_only = on;          -- no INSERT / UPDATE / DELETE / DDL, even if a grant slipped in
alter role ai_readonly set idle_in_transaction_session_timeout = '10s';
alter role ai_readonly connection limit 10;
do $$ begin execute format('grant ai_readonly to %I', current_user); exception when others then null; end $$;   -- lets the owner run the self-test below

create schema if not exists ai;
revoke all on schema ai from public;
grant usage on schema ai to ai_readonly;

-- ---------- which run the UI snapshots reflect ----------
create table if not exists ops.data_state (id boolean primary key default true check (id), ui_run_id int);
insert into ops.data_state (id, ui_run_id) select true, max(run_id) from ops.runs on conflict (id) do update set ui_run_id = excluded.ui_run_id;
alter table ops.data_state enable row level security; revoke all on ops.data_state from anon, authenticated;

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
  update ops.data_state set ui_run_id = rid where true;      -- the UI snapshots were refreshed just before this run was recorded
  return rid;
end $$;

-- ---------- approved views (row limit 500 is applied by every tool query; views themselves expose only these columns) ----------
create or replace view ai.v_customers as
select c.salesforce_account_id, split_part(c.account_name, ',', 1) as customer, c.account_name, c.stripe_customer_id, c.netsuite_customer_internal_id,
       array_to_string(x.contract_ids, ', ') as contract_ids
from stg.customers c left join stg.v_customer_crosswalk x using (salesforce_account_id);

create or replace view ai.v_customer_recon as
select c.salesforce_account_id, split_part(c.account_name, ',', 1) as customer,
       ep.expected_invoices_allocated_to_period as platform_expected_alloc, bp.billed_allocated_to_period as platform_billed_alloc,
       vb.platform_under_billed, vb.platform_over_billed,
       eu.verified_units as usage_verified_units, eu.record_count as usage_record_count, eu.allowance_runs, eu.overage_units, eu.overage_rate_per_run,
       eu.expected_usage_gross, eu.approved_concessions, eu.expected_usage_net,
       ub.billed_units as usage_billed_units, ub.billed_usage_gross, ub.credits_issued, ub.billed_usage_net,
       vb.usage_under_billed, vb.usage_over_billed, eu.attribution_status,
       array_to_string(ub.invoice_numbers, ', ') as usage_invoice_numbers, array_to_string(bp.invoice_numbers_covering_period, ', ') as platform_invoice_numbers
from stg.customers c
left join calc.v_expected_platform ep on ep.salesforce_account_id = c.salesforce_account_id
left join calc.v_billed_platform bp on bp.salesforce_account_id = c.salesforce_account_id
left join calc.v_expected_vs_billed vb on vb.salesforce_account_id = c.salesforce_account_id
left join calc.v_expected_usage eu on eu.salesforce_account_id = c.salesforce_account_id
left join calc.v_billed_usage ub on ub.salesforce_account_id = c.salesforce_account_id;

create or replace view ai.v_totals as
select sum(ep.expected_invoices_allocated_to_period) as platform_expected_alloc, sum(bp.billed_allocated_to_period) as platform_billed_alloc,
       sum(vb.platform_under_billed) as platform_under_billed, sum(vb.platform_over_billed) as platform_over_billed,
       sum(vb.usage_expected_net) as usage_expected_net, sum(vb.usage_billed_net) as usage_billed_net,
       sum(vb.usage_under_billed) as usage_under_billed, sum(vb.usage_over_billed) as usage_over_billed
from stg.customers c
left join calc.v_expected_platform ep on ep.salesforce_account_id = c.salesforce_account_id
left join calc.v_billed_platform bp on bp.salesforce_account_id = c.salesforce_account_id
left join calc.v_expected_vs_billed vb on vb.salesforce_account_id = c.salesforce_account_id;

create or replace view ai.v_findings as
select f.finding_id, case when l.sort_no is not null then 'F-' || lpad(l.sort_no::text, 2, '0') end as display_id, f.check_code, f.salesforce_account_id, split_part(f.customer, ',', 1) as customer,
       f.stream, f.class, f.direction, f.amount, f.contract_citation, f.detail, f.evidence::text as evidence, f.recommended_action
from calc.v_findings f left join ref.finding_labels l using (finding_id)
where not (f.check_code = 'amendment_not_loaded' or (f.check_code = 'missing_usage_invoice' and f.class = 'error'));

create or replace view ai.v_controls as select control_id, control_group, control_name, expected, found, status, source, detail from calc.v_controls;

create or replace view ai.v_usage_clean as
select record_id, product_account_id, sku, service_date, units, salesforce_account_id, attribution, batch_id from stg.v_usage_clean;
create or replace view ai.v_usage_unassigned as
select record_id, product_account_id, sku, service_date, units, salesforce_account_id, attribution, batch_id from stg.v_usage_unassigned;

create or replace view ai.v_invoice_lines as
select i.number as invoice_number, i.id as invoice_id, a.account_id as salesforce_account_id, i.status as invoice_status, (i.created at time zone 'America/Denver')::date as invoice_date,
       l.id as line_id, l.description, case l.product_id when 'prod_platform' then 'platform' when 'prod_workflow_run' then 'usage' else 'other' end as stream,
       l.quantity, (l.unit_amount_decimal / 100.0) as unit_price_usd, (l.amount / 100.0) as amount_usd,
       (l.period_start at time zone 'America/Denver')::date as period_start, (l.period_end at time zone 'America/Denver')::date as period_end
from raw.stripe_invoices i join raw.salesforce_accounts a on a.stripe_customer_id = i.customer_id join raw.stripe_invoice_lines l on l.invoice_id = i.id;

create or replace view ai.v_credit_notes as
select n.number as credit_note_number, n.id as credit_note_id, a.account_id as salesforce_account_id, n.status, (n.created at time zone 'America/Denver')::date as created_date, (n.amount / 100.0) as amount_usd
from raw.stripe_credit_notes n join raw.salesforce_accounts a on a.stripe_customer_id = n.customer_id;

create or replace view ai.v_gl_entries as
select g.internal_id, g.line_id, g.transaction_type, g.document_number, g.txn_date, g.posting_period, g.account_number, c.salesforce_account_id, g.customer_internal_id,
       g.debit, g.credit, g.memo, (g.created_at at time zone 'America/Denver')::date as created_date
from raw.netsuite_gl_detail g left join stg.customers c on c.netsuite_customer_internal_id = g.customer_internal_id;

create or replace view ai.v_contract_terms as
select v.version_id, v.salesforce_account_id, v.contract_id, v.source_document_id, v.version_no, v.version_type, v.effective_from, v.effective_to_exclusive,
       v.platform_fee_annual, v.platform_billing_amount, v.billing_frequency, v.included_runs_per_month, v.overage_rate_per_run, v.source_citation,
       r.document_filename, (r.signed_at at time zone 'America/Denver')::date as signed_date, (r.billing_loaded_at at time zone 'America/Denver')::date as billing_loaded_date, r.approval_reference, v.approval_status,
       (v.platform_fee_annual - lag(v.platform_fee_annual) over (partition by v.salesforce_account_id order by v.version_no)) as annual_fee_change
from ref.contract_term_versions v left join raw.contract_register r on r.document_id = v.source_document_id
where v.approval_status = 'approved';

create or replace view ai.v_approvals as select msg_id, salesforce_account_id, item, amount, status, applies_to_month from ref.approvals;
create or replace view ai.v_journal_entries as
select external_id, salesforce_account_id, customer, adjustment_kind, line_type, selected_treatment, period, posting_period, posted_amount, posts_entry from calc.v_adjustment_lines;
create or replace view ai.v_corrections as
select c.ref, c.customer, c.document, c.linked_to, c.amount, c.finding_id,
       coalesce((select f.salesforce_account_id from calc.v_findings f where f.finding_id = c.finding_id), (select s.salesforce_account_id from stg.customers s where split_part(s.account_name, ',', 1) = c.customer)) as salesforce_account_id
from public.ui_billing_corrections_live c;
create or replace view ai.v_open_items as select ref, item, status from public.ui_open_items_live;

create or replace view ai.v_run_info as
select r.run_id as latest_run_id, r.finished_at, r.git_commit, r.period, r.output_totals,
       (select ui_run_id from ops.data_state) as snapshot_run_id,
       p.period_start, p.period_end_exclusive, (p.cutoff at time zone 'America/Denver')::date as cutoff_date, p.proposed_billing_issue_date, p.journal_date, p.journal_date_nov
from ops.runs r cross join ref.close_params p order by r.run_id desc limit 1;

grant select on all tables in schema ai to ai_readonly;
alter default privileges in schema ai grant select on tables to ai_readonly;

-- ---------- answer log (written only by the server through the service role; the last 20 are readable on the audit page) ----------
create table if not exists ops.ai_answer_log (
  id bigserial primary key, created_at timestamptz not null default now(), run_id int, commit_sha text, question text not null,
  tools_called jsonb not null default '[]', rows_returned jsonb not null default '[]', answer text, score int, band text, blocked boolean not null default false,
  checks_json jsonb not null default '[]', provider text
);
alter table ops.ai_answer_log enable row level security; revoke all on ops.ai_answer_log from anon, authenticated;
create or replace function public.ui_log_ai_answer(p jsonb) returns bigint language plpgsql security definer set search_path = ops, public as $$
declare rid bigint;
begin
  insert into ops.ai_answer_log (run_id, commit_sha, question, tools_called, rows_returned, answer, score, band, blocked, checks_json, provider)
  values ((p ->> 'run_id')::int, p ->> 'commit_sha', left(coalesce(p ->> 'question', ''), 500), coalesce(p -> 'tools_called', '[]'), coalesce(p -> 'rows_returned', '[]'),
          left(p ->> 'answer', 8000), (p ->> 'score')::int, p ->> 'band', coalesce((p ->> 'blocked')::boolean, false), coalesce(p -> 'checks_json', '[]'), p ->> 'provider')
  returning id into rid;
  return rid;
end $$;
revoke all on function public.ui_log_ai_answer(jsonb) from public, anon, authenticated;
grant execute on function public.ui_log_ai_answer(jsonb) to service_role;
create or replace view public.ui_ai_answer_log as
select id, created_at, run_id, commit_sha, question, tools_called, rows_returned, answer, score, band, blocked, checks_json, provider from ops.ai_answer_log order by id desc limit 20;
grant select on public.ui_ai_answer_log to anon, authenticated;

-- ---------- self-test: what the role can and cannot do (used by the golden tests) ----------
create or replace function ops.ai_role_selftest() returns table (test text, result text) language plpgsql as $$
declare n bigint;
begin
  set local role ai_readonly;
  begin select count(*) into n from ai.v_findings; test := 'select from an approved view'; result := 'ok:' || n; return next;
  exception when others then test := 'select from an approved view'; result := 'error:' || sqlerrm; return next; end;
  begin insert into ref.adjustment_treatments (line_id, treatment, reason, set_by) values ('x', 'x', 'x', 'x'); test := 'insert into a table'; result := 'allowed'; return next;
  exception when insufficient_privilege or read_only_sql_transaction then test := 'insert into a table'; result := 'denied'; return next; when others then test := 'insert into a table'; result := 'other:' || sqlerrm; return next; end;
  begin delete from ops.runs where true; test := 'delete from a table'; result := 'allowed'; return next;
  exception when insufficient_privilege or read_only_sql_transaction then test := 'delete from a table'; result := 'denied'; return next; when others then test := 'delete from a table'; result := 'other:' || sqlerrm; return next; end;
  begin update ai.v_customers set customer = 'x' where true; test := 'update an approved view'; result := 'allowed'; return next;
  exception when insufficient_privilege or read_only_sql_transaction or object_not_in_prerequisite_state then test := 'update an approved view'; result := 'denied'; return next; when others then test := 'update an approved view'; result := 'other:' || sqlerrm; return next; end;
  begin select count(*) into n from raw.product_usage; test := 'select from a raw table'; result := 'allowed'; return next;
  exception when insufficient_privilege then test := 'select from a raw table'; result := 'denied'; return next; end;
  begin select count(*) into n from stg.v_usage_clean; test := 'select from a staging view'; result := 'allowed'; return next;
  exception when insufficient_privilege then test := 'select from a staging view'; result := 'denied'; return next; end;
  begin select count(*) into n from calc.v_findings; test := 'select from a calc view'; result := 'allowed'; return next;
  exception when insufficient_privilege then test := 'select from a calc view'; result := 'denied'; return next; end;
  begin select count(*) into n from public.ui_findings_list; test := 'select from a UI snapshot'; result := 'allowed'; return next;
  exception when insufficient_privilege then test := 'select from a UI snapshot'; result := 'denied'; return next; end;
  begin create table public.ai_should_not_exist (x int); test := 'create a table'; result := 'allowed'; return next;
  exception when insufficient_privilege or read_only_sql_transaction then test := 'create a table'; result := 'denied'; return next; end;
  reset role;
  -- role-level settings apply when the role logs in, so they are read from the role definition
  test := 'statement_timeout (role setting)'; result := (select split_part(c, '=', 2) from pg_roles r, unnest(r.rolconfig) c where r.rolname = 'ai_readonly' and c like 'statement_timeout=%'); return next;
  test := 'default_transaction_read_only (role setting)'; result := (select split_part(c, '=', 2) from pg_roles r, unnest(r.rolconfig) c where r.rolname = 'ai_readonly' and c like 'default_transaction_read_only=%'); return next;
  test := 'connection limit'; result := (select rolconnlimit::text from pg_roles where rolname = 'ai_readonly'); return next;
  test := 'can log in'; result := (select rolcanlogin::text from pg_roles where rolname = 'ai_readonly'); return next;
end $$;
revoke all on function ops.ai_role_selftest() from public, anon, authenticated;
