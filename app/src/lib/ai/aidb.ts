import { Pool, types } from "pg";
types.setTypeParser(1082, (v: string) => v);   // keep SQL dates as YYYY-MM-DD strings (no timezone shift)

/**
 * Read-only database access for the AI route. Server side only: AI_DB_URL is never sent to the browser.
 * The connection logs in as the ai_readonly Postgres role, which can SELECT only from the views in schema ai, has statement_timeout 5s and
 * default_transaction_read_only on (migration 0035). On top of that, this module refuses anything but one SELECT with a LIMIT of 500 or less.
 */
export const ROW_LIMIT = 500;
export type QueryResult<T = any> = { rows: T[]; ms: number };
export type QueryFn = (sql: string, params: unknown[]) => Promise<QueryResult>;

let pool: Pool | null = null;
let override: QueryFn | null = null;
/** Tests and the live check script inject their own executor; the production path below is used otherwise. */
export function setAiQuery(fn: QueryFn | null) { override = fn; }
export const aiDbConfigured = (env: Record<string, string | undefined> = process.env) => !!override || !!env.AI_DB_URL?.trim();

/** One single SELECT (or WITH ... SELECT), a LIMIT of at most 500, no write or DDL keyword, no second statement. */
export function assertSafeSelect(sql: string): void {
  const s = sql.trim().replace(/;\s*$/, "");
  if (s.includes(";")) throw new Error("only one statement is allowed");
  if (!/^(select|with)\b/i.test(s)) throw new Error("only SELECT is allowed");
  if (/\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|call|do|execute|merge|vacuum|set|reset|listen|notify)\b/i.test(s.replace(/'[^']*'/g, "''"))) throw new Error("a write or DDL keyword was found");
  const lim = s.match(/\blimit\s+(\d+)\s*$/i);
  if (!lim || Number(lim[1]) > ROW_LIMIT) throw new Error(`a LIMIT of at most ${ROW_LIMIT} is required`);
}

export async function aiQuery<T = any>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
  assertSafeSelect(sql);
  if (override) return override(sql, params);
  const url = process.env.AI_DB_URL?.trim();
  if (!url) throw new Error("AI_DB_URL is not configured");
  pool ??= new Pool({ connectionString: url, max: 3, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 });
  const t0 = Date.now();
  const r = await pool.query({ text: sql, values: params as any[] });
  return { rows: r.rows as T[], ms: Date.now() - t0 };
}
