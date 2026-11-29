-- Phase 10 golden tests: the Close overview is a close checklist, computed in SQL (public.ui_close_checklist / ui_close_summary / ui_close_dates).
-- Baseline (nothing decided or approved): 14 of 14 source files counted; 18 of 19 controls verified (B4 open); 0 of 9 error/needs-info findings decided (6 errors + 3 needs info);
-- 0 of 5 billing corrections approved (CORR-03 Zephyr is already issued and is not counted); 0 of 4 entries approved; 7 of 8 pre-export checks pass (Controller approval pending);
-- 1 of 9 open items resolved (O-4); a run is recorded. 2 of 8 steps done = 25%. Tasks: 1 control + 9 findings + 5 corrections + 4 entries + 9 open items = 28 listed, 27 open.
with st as materialized (select * from public.ui_close_checklist), sm as materialized (select * from public.ui_close_summary), dt as materialized (select * from public.ui_close_dates), tk as materialized (select * from public.ui_close_tasks)
select test_name, expected, actual, (expected = actual) as pass from (
  select 'eight checklist steps in order' as test_name, 'Source data loaded and counted|Controls verified|Findings decided|Billing corrections approved|Journal entries approved|Pre-export checks|Open items resolved|Latest run recorded' as expected, (select string_agg(step, '|' order by sort_no) from st) as actual
  union all select 'source data step', 'done/14 of 14 files', (select status || '/' || progress from st where sort_no = 1)
  union all select 'controls step (B4 open)', 'open/18 of 19 controls', (select status || '/' || progress from st where sort_no = 2)
  union all select 'findings decided (6 errors + 3 needs info, none decided)', 'open/0 of 9 findings', (select status || '/' || progress from st where sort_no = 3)
  union all select 'billing corrections approved (5 proposed documents)', 'open/0 of 5 documents', (select status || '/' || progress from st where sort_no = 4)
  union all select 'journal entries approved (4 posting entries)', 'open/0 of 4 entries', (select status || '/' || progress from st where sort_no = 5)
  union all select 'pre-export checks (Controller approval pending)', 'open/7 of 8 pass', (select status || '/' || progress from st where sort_no = 6)
  union all select 'open items resolved', 'open/1 of 9 items', (select status || '/' || progress from st where sort_no = 7)
  union all select 'latest run recorded', 'done', (select status from st where sort_no = 8)
  union all select 'summary: done, total, blocked, percent, ready', '2/8/0/25/false', (select done_steps || '/' || total_steps || '/' || blocked_steps || '/' || pct_done || '/' || ready_to_close from sm)
  union all select 'what is left names every open step', 'Controls verified; Findings decided; Billing corrections approved; Journal entries approved; Pre-export checks; Open items resolved', (select left_to_do from sm)
  union all select 'key dates', 'Oct 1 to Oct 31, 2026|Nov 11, 2026, 6:00 PM MT|Oct 31, 2026|Nov 12, 2026|Nov 12, 2026', (select string_agg(value, '|' order by sort_no) from dt)
  union all select 'every step links to a page', '8', (select count(*) from st where href like '/%')::text
  union all select 'tasks per step: control 1, findings 9, corrections 5, entries 4, open items 9', '2:1|3:9|4:5|5:4|7:9', (select string_agg(step_no || ':' || n, '|' order by step_no) from (select step_no, count(*) n from tk group by 1) x)
  union all select 'tasks open vs listed at baseline (only O-4 is done)', '27/28', (select open_tasks || '/' || listed_tasks from sm)
  union all select 'finding tasks name the finding, customer and owner', 'F-01 Cedar Harbor Labs: decide on the recommendation (linked credit note, accrual adjustment)|Billing', (select task || '|' || owner from tk where step_no = 3 and task like 'F-01%')
  union all select 'correction tasks carry the amount and the proposed issue date', 'CORR-01 Cedar Harbor Labs: approve the credit note of $3,096.80, proposed issue date Nov 12', (select task from tk where step_no = 4 and task like 'CORR-01%')
  union all select 'entry tasks list the four posting entries only', 'BR-OCT26-JE01|BR-OCT26-JE02|BR-OCT26-JE03|BR-OCT26-JE04', (select string_agg(substring(task from 'BR-OCT26-JE\d\d'), '|' order by seq) from tk where step_no = 5)
) t;
