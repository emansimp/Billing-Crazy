# golden
SQL tests with fixed expected values. Expected numbers were computed **independently from the source CSVs** (Python, not SQL), then
written here, so a test fails if the SQL layer drifts. Each file is one `select` returning `test_name, expected, actual, pass`.
Run all: `python3 scripts/run_golden.py` (needs `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`). Exit code 1 on any failure.
Treatment options are also exercised end to end by `python3 scripts/test_treatment_scenarios.py`: every option on every line is applied through `calc.set_treatment` inside a rolled-back transaction, and the script asserts balanced entries, the right accounts and periods, required inputs, and that Cedar's October credit to 1150 is cancelled by the November credit note. `python3 scripts/load_treatments.py --check` confirms the database matches `semantic/policies/treatments.yaml`.
