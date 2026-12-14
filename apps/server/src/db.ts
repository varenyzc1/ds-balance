import { DatabaseSync } from 'node:sqlite';
import { chmodSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
export const db = new DatabaseSync(config.database);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
 password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','user')), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 csrf_token TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', api_key TEXT NOT NULL,
 user_token TEXT NOT NULL DEFAULT '', masked_key TEXT NOT NULL, tracking_from TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'CNY',
 balance INTEGER, granted_balance INTEGER, topped_up_balance INTEGER,
 last_sync_at TEXT, sync_status TEXT NOT NULL DEFAULT 'never', sync_error TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS api_keys (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL,
 official_key_name TEXT NOT NULL, key_hash TEXT UNIQUE, masked_key TEXT NOT NULL DEFAULT '',
 owner_id TEXT REFERENCES users(id), budget INTEGER NOT NULL DEFAULT 0,
 enabled INTEGER NOT NULL DEFAULT 1, alert_threshold INTEGER NOT NULL DEFAULT 10000000,
 last_alert_at TEXT, last_alert_remaining INTEGER, last_sync_at TEXT, created_at TEXT NOT NULL,
 UNIQUE(account_id, official_key_name)
);
CREATE TABLE IF NOT EXISTS usage_daily (
 key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
 date TEXT NOT NULL, cost INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0,
 output_tokens INTEGER NOT NULL DEFAULT 0, cache_hit_tokens INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(key_id, date)
);
CREATE INDEX IF NOT EXISTS idx_usage_date ON usage_daily(date);
CREATE TABLE IF NOT EXISTS usage_model_daily (
 key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
 date TEXT NOT NULL, model TEXT NOT NULL, cost INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0,
 output_tokens INTEGER NOT NULL DEFAULT 0, cache_hit_tokens INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(key_id, date, model)
);
CREATE INDEX IF NOT EXISTS idx_usage_model_date ON usage_model_daily(date);
CREATE TABLE IF NOT EXISTS usage_hourly (
 key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
 date TEXT NOT NULL, hour INTEGER NOT NULL CHECK(hour BETWEEN 0 AND 23), model TEXT NOT NULL,
 cost INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
 cache_hit_tokens INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(key_id, date, hour, model)
);
CREATE INDEX IF NOT EXISTS idx_usage_hourly_date ON usage_hourly(date);
-- Days whose hourly split was read for every key of the account (an empty day has no usage_hourly rows).
CREATE TABLE IF NOT EXISTS usage_hourly_days (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, date TEXT NOT NULL,
 PRIMARY KEY(account_id, date)
);
CREATE INDEX IF NOT EXISTS idx_key_owner ON api_keys(owner_id);
CREATE TABLE IF NOT EXISTS key_notifiers (
 key_id TEXT PRIMARY KEY REFERENCES api_keys(id) ON DELETE CASCADE,
 domain TEXT NOT NULL CHECK(domain IN ('feishu','lark')), app_id TEXT NOT NULL, app_secret TEXT NOT NULL,
 chat_id TEXT NOT NULL, chat_name TEXT NOT NULL DEFAULT '',
 alert_enabled INTEGER NOT NULL DEFAULT 0, alert_threshold INTEGER NOT NULL DEFAULT 0, last_alert_at TEXT,
 daily_enabled INTEGER NOT NULL DEFAULT 0, daily_time TEXT NOT NULL DEFAULT '09:00', last_daily_date TEXT,
 last_sent_at TEXT, last_error TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notification_logs (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs (
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS budget_changes (
 id TEXT PRIMARY KEY, key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE, actor TEXT NOT NULL,
 old_budget INTEGER, new_budget INTEGER NOT NULL, old_threshold INTEGER, new_threshold INTEGER NOT NULL,
 note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_budget_changes_key ON budget_changes(key_id, created_at);
-- 额度池: one budget shared by several keys of the same owner and currency (api_keys.pool_id).
CREATE TABLE IF NOT EXISTS quota_pools (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, currency TEXT NOT NULL, budget INTEGER NOT NULL DEFAULT 0,
 alert_threshold INTEGER NOT NULL DEFAULT 0, last_alert_at TEXT, last_alert_remaining INTEGER,
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pool_owner ON quota_pools(owner_id);
-- History of a pool: budget/threshold changes and keys joining or leaving. No foreign keys, so a key's
-- join/leave entries outlive the pool and the pool's entries outlive its keys.
CREATE TABLE IF NOT EXISTS pool_budget_changes (
 id TEXT PRIMARY KEY, pool_id TEXT NOT NULL, pool_name TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('budget','join','leave')), key_id TEXT, key_name TEXT,
 actor TEXT NOT NULL, old_budget INTEGER, new_budget INTEGER NOT NULL, old_threshold INTEGER,
 new_threshold INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pool_changes_pool ON pool_budget_changes(pool_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pool_changes_key ON pool_budget_changes(key_id, created_at);
CREATE TABLE IF NOT EXISTS access_tokens (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL, last_used_at TEXT
);
`);
// Columns added after the first release; CREATE TABLE IF NOT EXISTS leaves existing tables as they were.
function addColumn(table: string, column: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === column))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn('accounts', 'sync_error_kind', 'TEXT');
// Set: the key draws on this pool and its own budget / alert threshold rest until it leaves.
addColumn('api_keys', 'pool_id', 'TEXT REFERENCES quota_pools(id) ON DELETE SET NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_key_pool ON api_keys(pool_id)');
chmodSync(config.database, 0o600);
export function getSetting<T>(key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : fallback;
}
export function setSetting(key: string, value: unknown): void {
  db.prepare(
    'INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
  ).run(key, JSON.stringify(value));
}
export function audit(actor: string, action: string, detail: string): void {
  db.prepare('INSERT INTO audit_logs VALUES (?,?,?,?,?)').run(
    randomUUID(),
    actor,
    action,
    detail,
    new Date().toISOString(),
  );
}
export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role: 'admin' | 'user';
  created_at: string;
}
export interface AccountRow {
  id: string;
  name: string;
  email: string;
  api_key: string;
  user_token: string;
  masked_key: string;
  tracking_from: string;
  currency: string;
  balance: number | null;
  granted_balance: number | null;
  topped_up_balance: number | null;
  last_sync_at: string | null;
  sync_status: 'never' | 'ok' | 'error';
  sync_error: string | null;
  sync_error_kind: 'auth' | 'schema' | 'network' | 'other' | null;
  created_at: string;
}
export interface KeyRow {
  id: string;
  account_id: string;
  name: string;
  official_key_name: string;
  key_hash: string | null;
  masked_key: string;
  owner_id: string | null;
  budget: number;
  pool_id: string | null;
  enabled: number;
  alert_threshold: number;
  last_alert_at: string | null;
  last_alert_remaining: number | null;
  last_sync_at: string | null;
  created_at: string;
  account_name: string;
  currency: string;
  tracking_from: string;
  owner_name: string | null;
  /** This key's own ledger spending. */
  used: number;
  pool_name: string | null;
  pool_budget: number | null;
  pool_threshold: number | null;
  /** Ledger spending of every key in the pool. */
  pool_used: number | null;
  pool_keys: number | null;
}
export interface PoolRow {
  id: string;
  owner_id: string;
  name: string;
  currency: string;
  budget: number;
  alert_threshold: number;
  last_alert_at: string | null;
  last_alert_remaining: number | null;
  created_at: string;
  owner_name: string;
  used: number;
}
