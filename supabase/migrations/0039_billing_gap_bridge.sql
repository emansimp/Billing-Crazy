-- 0039: the home page shows two different numbers side by side, so the bridge between them is computed here.
--   billing gap          = what we should have billed minus what we billed (platform + usage), net of over-billing  (the sum of the proposed billing documents' AR effect)
--   revenue adjustment   = the net effect of the proposed October adjusting entries on October revenue
-- They differ by the billing corrections that need NO October entry (the October accrual was already right), for example Beacon Marsh.
create or replace view public.ui_billing_gap as
with bc as materialized (select * from calc.v_billing_corrections),
     q as materialized (select * from public.ui_overview_q1 where stream = 'Total'),
     rev as materialized (select net_revenue_effect from public.ui_overview_q3_summary_live)
select (select expected - billed from q) as billing_gap,
       (select under_billed from q) as under_billed, (select over_billed from q) as over_billed,
       (select net_revenue_effect from rev) as revenue_adjustment,
       coalesce((select sum(ar_effect) from bc where october_revenue_effect = 0), 0) as no_october_entry_amount,
       coalesce((select string_agg(split_part(customer, ',', 1), ', ' order by customer) from bc where october_revenue_effect = 0), 'none') as no_october_entry_customers,
       ((select expected - billed from q) = (select net_revenue_effect from rev) + coalesce((select sum(ar_effect) from bc where october_revenue_effect = 0), 0)) as bridges;
grant select on public.ui_billing_gap to anon, authenticated;
