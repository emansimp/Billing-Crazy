#!/usr/bin/env python3
"""Give the ai_readonly role (created by migration 0035) a login password and write the connection string to a local file.

The password is generated here, set with ALTER ROLE, and written ONLY to AI_DB_URL.txt (gitignored). It is never printed and never committed.
Paste the file's single line into Vercel as the environment variable AI_DB_URL (Production), then redeploy. Rerun this script to rotate the password.
Usage: SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... python3 scripts/setup_ai_readonly.py [--pooler-host aws-1-us-east-2.pooler.supabase.com] [--out AI_DB_URL.txt]
The connection uses the Supabase pooler (transaction mode, port 6543); the user name is ai_readonly.<project-ref>.
"""
import json, os, secrets, sys, urllib.request
REF, TOKEN = os.environ["SUPABASE_PROJECT_REF"], os.environ["SUPABASE_ACCESS_TOKEN"]
arg = lambda name, default: sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default
host = arg("--pooler-host", "aws-1-us-east-2.pooler.supabase.com")
out = arg("--out", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "AI_DB_URL.txt"))
pw = secrets.token_urlsafe(30)
req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{REF}/database/query", data=json.dumps({"query": f"alter role ai_readonly login password '{pw}'"}).encode(), method="POST",
                             headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", "User-Agent": "billing-crazy"})
urllib.request.urlopen(req, timeout=60).read()
with open(out, "w") as f:
    f.write(f"postgresql://ai_readonly.{REF}:{pw}@{host}:6543/postgres\n")
os.chmod(out, 0o600)
print(f"ai_readonly can now log in. Connection string written to {os.path.abspath(out)} (not printed). Set it in Vercel as AI_DB_URL.")
