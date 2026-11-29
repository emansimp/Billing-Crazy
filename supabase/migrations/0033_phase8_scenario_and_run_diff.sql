-- 0033 (Phase 8): demo scenario (Product Ops verifies an unassigned workspace) + rerun diff against the previous run.
-- A verification is an INPUT recorded with evidence. It changes attribution only after a run applies it; nothing is assigned by elimination.

create table ref.workspace_verifications (
  product_account_id text primary key,
  salesforce_account_id text not null,
  evidence_ref text not null check (length(btrim(evidence_ref)) > 0),
  evidence_note text not null check (length(btrim(evidence_note)) > 0),
  verified_by text not null default 'Product Ops (demo, no sign-in)',
  verified_at timestamptz not null default now()
);
alter table ref.workspace_verifications enable row level security;
revoke all on ref.workspace_verifications from anon, authenticated;

-- Effective mapping = loaded mapping rows, plus verified overlays for workspaces that have no owner in the loaded file.
create view stg.product_account_map_effective as
select m.product_account_id, m.salesforce_account_id, m.account_label, m.effective_from, m.effective_to, m.mapping_updated_at, false as from_verification
from raw.product_account_mapping m where m.salesforce_account_id is not null
union all
select m.product_account_id, v.salesforce_account_id, m.account_label, m.effective_from, m.effective_to, v.verified_at, true
from raw.product_account_mapping m join ref.workspace_verifications v using (product_account_id) where m.salesforce_account_id is null
union all
select m.product_account_id, null, m.account_label, m.effective_from, m.effective_to, m.mapping_updated_at, false
from raw.product_account_mapping m
where m.salesforce_account_id is null and not exists (select 1 from ref.workspace_verifications v where v.product_account_id = m.product_account_id);
revoke all on stg.product_account_map_effective from anon, authenticated;

create or replace view stg.usage_deduped as
with ranked as (
  select u.*, row_number() over (partition by u.record_id order by u.src_row) as rn
  from raw.product_usage u
)
select r.src_row, r.record_id, r.product_account_id, r.sku, r.service_date, r.units, r.ingested_at,
       r.record_status, r.replaces_record_id, r.batch_id,
       (r.rn > 1) as is_exact_duplicate,
       m.salesforce_account_id,
       case when m.salesforce_account_id is not null then 'verified' else 'unverified' end as attribution
from ranked r
left join stg.product_account_map_effective m
  on m.product_account_id = r.product_account_id
 and r.service_date >= m.effective_from
 and (m.effective_to is null or r.service_date < m.effective_to)
where r.rn = 1
  and r.record_status = 'active'
  and r.ingested_at <= (select cutoff from ref.close_params);

create or replace view stg.v_unmapped_product_accounts as
select m.product_account_id, m.account_label, m.effective_from, m.mapping_updated_at
from stg.product_account_map_effective m where m.salesforce_account_id is null;

create or replace view stg.v_customer_crosswalk as
with docs as (
  select salesforce_account_id,
         array_agg(contract_id order by document_id) filter (where document_type = 'order_form') as contract_ids,
         array_agg(document_id order by document_id) as contract_document_ids,
         count(*) filter (where document_type = 'order_form') as order_forms,
         count(*) filter (where document_type = 'amendment') as amendments
  from raw.contract_register group by 1
), pa as (
  select salesforce_account_id, array_agg(product_account_id order by product_account_id) as product_account_ids,
         count(*) as product_account_count
  from stg.product_account_map_effective where salesforce_account_id is not null group by 1
)
select a.account_id as salesforce_account_id, a.account_name, a.stripe_customer_id, a.netsuite_customer_internal_id,
       d.contract_ids, d.contract_document_ids, d.order_forms, d.amendments,
       coalesce(pa.product_account_ids, '{}') as product_account_ids, coalesce(pa.product_account_count, 0) as product_account_count,
       (a.stripe_customer_id is null)                                             as missing_stripe_id,
       (a.netsuite_customer_internal_id is null)                                  as missing_netsuite_id,
       (pa.product_account_count is null)                                         as missing_product_account,
       (d.order_forms is null)                                                    as missing_contract,
       (a.stripe_customer_id is not null and not exists (select 1 from raw.stripe_invoices i where i.customer_id = a.stripe_customer_id)) as stripe_id_not_in_invoices,
       (a.netsuite_customer_internal_id is not null and not exists (select 1 from raw.netsuite_opening_balances o where o.customer_internal_id = a.netsuite_customer_internal_id)) as netsuite_id_not_in_opening_balances,
       (a.stripe_customer_id is null or a.netsuite_customer_internal_id is null or pa.product_account_count is null or d.order_forms is null) as any_identifier_missing
from raw.salesforce_accounts a left join docs d on d.salesforce_account_id = a.account_id left join pa on pa.salesforce_account_id = a.account_id;

-- Run records: what changed in the inputs, and a findings snapshot so the next run can diff against it.
alter table ops.runs add column inputs_applied jsonb, add column findings_snapshot jsonb;

create or replace function ops.findings_snapshot_json() returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('finding_id', finding_id, 'display_id', display_id, 'customer', customer, 'check_code', check_code,
    'class', class_label, 'direction', direction_label, 'amount', amount) order by sort_no), '[]'::jsonb) from public.ui_findings_list
$$;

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
      'entries', (select count(distinct external_id) from calc.v_journal_lines),
      'journal_debits', (select sum(debit) from calc.v_journal_lines),
      'controls_pass', (select count(*) from calc.v_controls where status = 'pass'),
      'verified_usage_runs', (select sum(units) from stg.usage_verified where service_date >= (select period_start from ref.close_params) and service_date < (select period_end_exclusive from ref.close_params)),
      'unassigned_usage_runs', (select coalesce(sum(units), 0) from stg.usage_unverified where service_date >= (select period_start from ref.close_params) and service_date < (select period_end_exclusive from ref.close_params))),
    (select coalesce(jsonb_agg(jsonb_build_object('workspace', v.product_account_id, 'customer', split_part(a.account_name, ',', 1), 'evidence_ref', v.evidence_ref, 'evidence_note', v.evidence_note, 'verified_by', v.verified_by) order by v.product_account_id), '[]'::jsonb)
       from ref.workspace_verifications v join raw.salesforce_accounts a on a.account_id = v.salesforce_account_id),
    ops.findings_snapshot_json()
  returning run_id into rid;
  return rid;
end $$;

-- Baseline run 1 was recorded before snapshots existed; the data has not changed since, so backfill from the current state.
update ops.runs set findings_snapshot = ops.findings_snapshot_json(), inputs_applied = '[]'::jsonb where run_id = 1 and findings_snapshot is null;

-- Browser-readable: run history with the inputs each run applied, and the diff of the latest run against the one before it.
create or replace view public.ui_run_history as
select run_id, period, started_at, finished_at, git_commit, input_counts, output_totals,
       case when run_id = (select max(run_id) from ops.runs) then 'Complete' else 'Superseded' end as result,
       coalesce(inputs_applied, '[]'::jsonb) as inputs_applied
from ops.runs r;

create or replace view public.ui_run_diff as
with cur as (select * from ops.runs order by run_id desc limit 1),
     prev as (select * from ops.runs where run_id < (select run_id from cur) order by run_id desc limit 1),
     metrics as (
       select 'metric'::text as kind, k.key as item, null::text as detail,
              (p.output_totals ->> k.key) as prev_value, (c.output_totals ->> k.key) as curr_value
       from cur c cross join prev p cross join lateral jsonb_object_keys(c.output_totals) as k(key)
     ),
     f_cur as (select f ->> 'finding_id' as fid, f from cur, jsonb_array_elements(findings_snapshot) f),
     f_prev as (select f ->> 'finding_id' as fid, f from prev, jsonb_array_elements(findings_snapshot) f),
     findings as (
       select 'finding'::text as kind, coalesce(c.f ->> 'display_id', p.f ->> 'display_id') || ' ' || coalesce(c.f ->> 'customer', p.f ->> 'customer') as item,
              coalesce(c.f ->> 'check_code', p.f ->> 'check_code') as detail,
              case when p.f is null then null else (p.f ->> 'class') || coalesce(', ' || (p.f ->> 'direction'), '') || ', amount ' || coalesce(p.f ->> 'amount', 'n/a') end as prev_value,
              case when c.f is null then null else (c.f ->> 'class') || coalesce(', ' || (c.f ->> 'direction'), '') || ', amount ' || coalesce(c.f ->> 'amount', 'n/a') end as curr_value
       from f_cur c full join f_prev p using (fid)
     )
select (select run_id from prev) as prev_run, (select run_id from cur) as curr_run, kind, item, detail, prev_value, curr_value,
       case when prev_value is null then 'added' when curr_value is null then 'removed' when prev_value is distinct from curr_value then 'changed' else 'unchanged' end as change
from (select * from metrics union all select * from findings) x;

-- Scenario inputs currently recorded (not yet applied until the next run).
create or replace view public.ui_workspace_verifications as
select v.product_account_id, v.salesforce_account_id, split_part(a.account_name, ',', 1) as customer, v.evidence_ref, v.evidence_note, v.verified_by, v.verified_at
from ref.workspace_verifications v join raw.salesforce_accounts a on a.account_id = v.salesforce_account_id;

create or replace view public.ui_scenario_candidates as
select 'workspace'::text as kind, m.product_account_id as id, m.account_label as label from raw.product_account_mapping m where m.salesforce_account_id is null
union all
select 'customer', a.account_id, split_part(a.account_name, ',', 1) from raw.salesforce_accounts a;

grant select on public.ui_run_history, public.ui_run_diff, public.ui_workspace_verifications, public.ui_scenario_candidates to anon, authenticated;

-- Writes: server routes only (service_role).
create function public.ui_verify_workspace(p_workspace text, p_customer text, p_evidence_ref text, p_evidence_note text) returns void language plpgsql security definer set search_path = ref, raw, public as $$
begin
  if not exists (select 1 from raw.product_account_mapping where product_account_id = p_workspace and salesforce_account_id is null) then
    raise exception 'Workspace % is not an unverified workspace', p_workspace;
  end if;
  if not exists (select 1 from raw.salesforce_accounts where account_id = p_customer) then raise exception 'Unknown customer'; end if;
  if coalesce(btrim(p_evidence_ref), '') = '' or coalesce(btrim(p_evidence_note), '') = '' then raise exception 'Evidence reference and note are required'; end if;
  insert into ref.workspace_verifications (product_account_id, salesforce_account_id, evidence_ref, evidence_note)
  values (p_workspace, p_customer, btrim(p_evidence_ref), btrim(p_evidence_note))
  on conflict (product_account_id) do update set salesforce_account_id = excluded.salesforce_account_id, evidence_ref = excluded.evidence_ref,
    evidence_note = excluded.evidence_note, verified_at = now();
end $$;
create function public.ui_clear_workspace_verification(p_workspace text) returns void language sql security definer set search_path = ref, public as
  $$ delete from ref.workspace_verifications where product_account_id = p_workspace $$;

create or replace function public.ui_reset_demo() returns void language plpgsql security definer set search_path = ops, public, calc, ref as $$
begin
  delete from ops.finding_decisions where true;
  delete from ops.finding_decision_log where true;
  delete from ref.adjustment_treatments where true;
  delete from ref.journal_approvals where true;
  delete from ref.workspace_verifications where true;
end $$;

do $$ declare f text; begin
  foreach f in array array['ui_verify_workspace(text,text,text,text)', 'ui_clear_workspace_verification(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
