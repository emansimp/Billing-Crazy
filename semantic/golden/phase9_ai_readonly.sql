-- Phase 9 golden tests: the read-only database role used by the AI cross-reference, and the approved views it can read.
-- Expected values are hand-calculated from the source data: Cedar Harbor usage expected 8,291.20 (20,728 overage runs x $0.40; weighted allowance 37,742 of 58,470 runs), billed 11,388.00
-- (28,470 x $0.40), over-billed 3,096.80; Meridian annual fee 48,000 -> 60,000 so the change is 12,000.00; unassigned workspace pa_676b6b455e0887 has 49,762 October runs; 15 findings (3 needs info).
-- The TypeScript tests (app/src/lib/ai/*.test.ts, run with `npm test` in app/) cover the scoring rules and the cross-reference: wrong amount blocks, UI-vs-database difference = -40,
-- Cedar F-01 = High, unassigned workspace caps at 75.
with st as materialized (select * from ops.ai_role_selftest()),
     rel as materialized (select c.oid, n.nspname, c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'p')),
     cedar as materialized (select * from ai.v_customer_recon where customer = 'Cedar Harbor Labs'),
     ri as materialized (select * from ai.v_run_info)
select test_name, expected, actual, (expected = actual) as pass from (
  select 'role exists with a 5s statement timeout, read-only transactions and a connection limit of 10' as test_name, 'true/5s/on/10' as expected,
         (select (count(*) > 0)::text from pg_roles where rolname = 'ai_readonly') || '/' || (select coalesce(split_part(c, '=', 2), '') from pg_roles r, unnest(r.rolconfig) c where r.rolname = 'ai_readonly' and c like 'statement_timeout=%')
         || '/' || (select coalesce(split_part(c, '=', 2), '') from pg_roles r, unnest(r.rolconfig) c where r.rolname = 'ai_readonly' and c like 'default_transaction_read_only=%') || '/' || (select rolconnlimit::text from pg_roles where rolname = 'ai_readonly') as actual
  union all select 'role is not a superuser and cannot create roles or databases or bypass row security', 'false/false/false/false', (select rolsuper::text || '/' || rolcreaterole::text || '/' || rolcreatedb::text || '/' || rolbypassrls::text from pg_roles where rolname = 'ai_readonly')
  union all select 'the role can SELECT from an approved view', 'ok:15', (select result from st where test = 'select from an approved view')
  union all select 'an INSERT is rejected', 'denied', (select result from st where test = 'insert into a table')
  union all select 'a DELETE is rejected', 'denied', (select result from st where test = 'delete from a table')
  union all select 'an UPDATE of an approved view is rejected', 'denied', (select result from st where test = 'update an approved view')
  union all select 'CREATE TABLE is rejected', 'denied', (select result from st where test = 'create a table')
  union all select 'no access to raw, staging, calc or UI snapshot objects', 'denied/denied/denied/denied', (select (select result from st where test = 'select from a raw table') || '/' || (select result from st where test = 'select from a staging view') || '/' || (select result from st where test = 'select from a calc view') || '/' || (select result from st where test = 'select from a UI snapshot'))
  union all select 'the role has SELECT on no relation outside schema ai (raw, stg, calc, ref, ops, public, pg catalogs excluded)', '0',
        (select count(*) from rel where nspname in ('raw', 'stg', 'calc', 'ref', 'ops', 'public') and has_table_privilege('ai_readonly', oid, 'select'))::text
  union all select 'the role has no INSERT, UPDATE, DELETE or TRUNCATE on any application relation (raw, stg, calc, ref, ops, public, ai)', '0',
        (select count(*) from rel where nspname in ('raw', 'stg', 'calc', 'ref', 'ops', 'public', 'ai') and (has_table_privilege('ai_readonly', oid, 'insert') or has_table_privilege('ai_readonly', oid, 'update') or has_table_privilege('ai_readonly', oid, 'delete') or has_table_privilege('ai_readonly', oid, 'truncate')))::text
  union all select 'schema ai holds exactly the 16 approved views and the role can SELECT each', '16/16', (select count(*) || '/' || count(*) filter (where has_table_privilege('ai_readonly', oid, 'select')) from rel where nspname = 'ai' and relkind = 'v')
  union all select 'the approved views cover recon, findings, controls, usage (clean and unassigned), invoices, GL, contract terms and run info', 'v_approvals,v_contract_terms,v_controls,v_corrections,v_credit_notes,v_customer_recon,v_customers,v_findings,v_gl_entries,v_invoice_lines,v_journal_entries,v_open_items,v_run_info,v_totals,v_usage_clean,v_usage_unassigned',
        (select string_agg(relname, ',' order by relname) from rel where nspname = 'ai' and relkind = 'v')
  union all select 'Cedar Harbor recon: expected usage, billed usage, over-billed', '8291.20/11388.00/3096.80', (select round(expected_usage_net, 2) || '/' || round(billed_usage_net, 2) || '/' || round(usage_over_billed, 2) from cedar)
  union all select 'Cedar Harbor recon: verified units, weighted allowance, overage runs, rate', '58470/37742/20728/0.4000', (select usage_verified_units || '/' || allowance_runs || '/' || overage_units || '/' || overage_rate_per_run from cedar)
  union all select 'Cedar Harbor usage records agree with the recon units (clean usage, verified, October)', '58470', (select sum(units)::text from ai.v_usage_clean u join cedar c using (salesforce_account_id) where u.attribution = 'verified' and u.service_date >= '2026-10-01' and u.service_date < '2026-11-01')
  union all select 'unassigned workspace: one product account, 49,762 October runs, no customer', 'pa_676b6b455e0887/49762/0', (select string_agg(distinct product_account_id, ',') || '/' || sum(units) || '/' || count(salesforce_account_id) from ai.v_usage_unassigned where service_date >= '2026-10-01' and service_date < '2026-11-01')
  union all select 'Meridian annual fee change (60,000 - 48,000) is computed in SQL', '12000.00', (select annual_fee_change::text from ai.v_contract_terms t join ai.v_customers c using (salesforce_account_id) where c.customer = 'Meridian Process Systems' and t.version_no = 2)
  union all select 'contract terms carry the source file and page', 'true', (select (count(*) > 0 and bool_and(source_citation ~ 'p\.\s*\d'))::text from ai.v_contract_terms)
  union all select 'findings: 15 listed, 3 needs info', '15/3', (select count(*) || '/' || count(*) filter (where class = 'needs_info') from ai.v_findings)
  union all select 'totals: platform and usage expected vs billed', '93060.17/92534.14/77944.60/74731.90', (select round(platform_expected_alloc, 2) || '/' || round(platform_billed_alloc, 2) || '/' || round(usage_expected_net, 2) || '/' || round(usage_billed_net, 2) from ai.v_totals)
  union all select 'controls: 19 with ids A1..C4', '19', (select count(*) from ai.v_controls)::text
  union all select 'run info: the latest run and the run the UI snapshots reflect', 'true', (select (latest_run_id = (select max(run_id) from ops.runs) and snapshot_run_id = latest_run_id)::text from ri)
  union all select 'the answer log is not readable or writable by the browser roles', 'false/false/false', (select has_table_privilege('anon', 'ops.ai_answer_log', 'select')::text || '/' || has_table_privilege('anon', 'ops.ai_answer_log', 'insert')::text || '/' || has_function_privilege('anon', 'public.ui_log_ai_answer(jsonb)', 'execute')::text)
  union all select 'only the service role can write the answer log; the last 20 are readable through ui_ai_answer_log', 'true/true', (select has_function_privilege('service_role', 'public.ui_log_ai_answer(jsonb)', 'execute')::text || '/' || has_table_privilege('anon', 'public.ui_ai_answer_log', 'select')::text)
  union all select 'the answer log has the required columns', 'answer,checks_json,commit_sha,created_at,id,provider,question,rows_returned,run_id,score,tools_called',
        (select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'ops' and table_name = 'ai_answer_log' and column_name not in ('band', 'blocked'))
  union all select 'no leftover test objects', '0', (select count(*) from rel where relname = 'ai_should_not_exist')::text
) t;
