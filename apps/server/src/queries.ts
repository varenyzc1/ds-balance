import { db, type AccountRow, type KeyRow, type UserRow } from './db.js';
import { amount, AppError } from './security.js';
import type {
  Account,
  ApiKey,
  UsageResponse,
  UsagePoint,
  KeyUsageSummary,
  ModelUsageSummary,
} from '@ds-balance/shared';
export function dateInZone(value = new Date(), timezone = 'Asia/Shanghai'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  return ['year', 'month', 'day'].map((type) => parts.find((p) => p.type === type)!.value).join('-');
}
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(day + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}
export function validDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function dateRange(from: string, to: string): string[] {
  if (!validDate(from) || !validDate(to) || from > to) throw new AppError(400, '日期区间无效');
  const count = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  if (count > 366) throw new AppError(400, '单次最多查询 366 天');
  return Array.from({ length: count }, (_, index) => addDays(from, index));
}
export function publicAccount(row: AccountRow): Account {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    trackingFrom: row.tracking_from,
    currency: row.currency,
    balance: row.balance === null ? null : amount(row.balance),
    grantedBalance: row.granted_balance === null ? null : amount(row.granted_balance),
    toppedUpBalance: row.topped_up_balance === null ? null : amount(row.topped_up_balance),
    hasUserToken: !!row.user_token,
    maskedApiKey: row.masked_key,
    lastSyncAt: row.last_sync_at,
    syncStatus: row.sync_status,
    syncError: row.sync_error,
    createdAt: row.created_at,
  };
}
export const keySelect = `SELECT k.*, a.name as account_name, a.currency, a.tracking_from, u.display_name as owner_name,
 COALESCE((SELECT SUM(cost) FROM usage_daily d WHERE d.key_id=k.id),0) as used
 FROM api_keys k JOIN accounts a ON a.id=k.account_id LEFT JOIN users u ON u.id=k.owner_id`;
export function publicKey(row: KeyRow): ApiKey {
  return {
    id: row.id,
    accountId: row.account_id,
    accountName: row.account_name,
    name: row.name,
    officialKeyName: row.official_key_name,
    maskedKey: row.masked_key,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    budget: amount(row.budget),
    used: amount(row.used),
    remaining: amount(row.budget - row.used),
    currency: row.currency,
    enabled: !!row.enabled,
    alertThreshold: amount(row.alert_threshold),
    lastSyncAt: row.last_sync_at,
    createdAt: row.created_at,
  };
}
export function keyRows(user?: UserRow): KeyRow[] {
  return (user && user.role !== 'admin'
    ? db.prepare(keySelect + ' WHERE k.owner_id=? ORDER BY k.created_at DESC').all(user.id)
    : db.prepare(keySelect + ' ORDER BY k.created_at DESC').all()) as unknown as KeyRow[];
}
export function getKey(id: string): KeyRow {
  const key = db.prepare(keySelect + ' WHERE k.id=?').get(id) as unknown as KeyRow | undefined;
  if (!key) throw new AppError(404, 'API key 不存在');
  return key;
}
export function getAccount(id: string): AccountRow {
  const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(id) as unknown as
    AccountRow | undefined;
  if (!account) throw new AppError(404, 'DeepSeek 账号不存在');
  return account;
}
export function usageFor(
  user: UserRow,
  from: string,
  to: string,
  keyId?: string,
  currency?: string,
): UsageResponse {
  return usageForKeys(keyRows(user), from, to, keyId, currency);
}
/** Enabled keys whose full-key fingerprint is in the list; keys registered without a full key never match. */
export function keyRowsByHash(hashes: string[]): KeyRow[] {
  if (!hashes.length) return [];
  return db
    .prepare(
      keySelect + ` WHERE k.key_hash IN (${hashes.map(() => '?').join(',')}) ORDER BY k.created_at DESC`,
    )
    .all(...hashes) as unknown as KeyRow[];
}
export function usageForKeys(
  visible: KeyRow[],
  from: string,
  to: string,
  keyId?: string,
  currency?: string,
): UsageResponse {
  const dates = dateRange(from, to);
  const keys = visible.filter((k) => (!keyId || k.id === keyId) && (!currency || k.currency === currency));
  if (keyId && !keys.length) throw new AppError(404, 'API key 不存在或无权访问');
  const currencies = new Set(keys.map((k) => k.currency));
  const sums: { currency: string; cost: number }[] = [];
  const rows: {
    key_id: string;
    date: string;
    cost: number;
    input_tokens: number;
    output_tokens: number;
    cache_hit_tokens: number;
    requests: number;
  }[] = [];
  const statement = db.prepare(
    'SELECT * FROM usage_daily WHERE key_id=? AND date>=? AND date<=? ORDER BY date',
  );
  for (const key of keys) rows.push(...(statement.all(key.id, from, to) as unknown as typeof rows));
  const modelRows: ((typeof rows)[number] & { model: string })[] = [];
  const modelStatement = db.prepare(
    'SELECT * FROM usage_model_daily WHERE key_id=? AND date>=? AND date<=? ORDER BY date',
  );
  for (const key of keys)
    modelRows.push(...(modelStatement.all(key.id, from, to) as unknown as typeof modelRows));
  const mixed = currencies.size > 1;
  const byKey: KeyUsageSummary[] = keys.map((key) => {
    const records = rows.filter((r) => r.key_id === key.id);
    return {
      keyId: key.id,
      name: key.name,
      currency: key.currency,
      cost: amount(records.reduce((n, r) => n + r.cost, 0)),
      inputTokens: records.reduce((n, r) => n + r.input_tokens, 0),
      outputTokens: records.reduce((n, r) => n + r.output_tokens, 0),
      cacheHitTokens: records.reduce((n, r) => n + r.cache_hit_tokens, 0),
      requests: records.reduce((n, r) => n + r.requests, 0),
    };
  });
  for (const currency of currencies)
    sums.push({
      currency,
      cost: byKey.filter((k) => k.currency === currency).reduce((n, k) => n + k.cost, 0),
    });
  // Do not add different currencies; chart cost is suppressed until a single currency is selected.
  const series: UsagePoint[] = dates.map((date) => {
    const records = rows.filter((r) => r.date === date);
    return {
      date,
      cost: currencies.size > 1 ? 0 : amount(records.reduce((n, r) => n + r.cost, 0)),
      inputTokens: records.reduce((n, r) => n + r.input_tokens, 0),
      outputTokens: records.reduce((n, r) => n + r.output_tokens, 0),
      cacheHitTokens: records.reduce((n, r) => n + r.cache_hit_tokens, 0),
      requests: records.reduce((n, r) => n + r.requests, 0),
      byKey: keys
        .map((key) => {
          const own = records.filter((r) => r.key_id === key.id);
          return {
            keyId: key.id,
            name: key.name,
            cost: currencies.size > 1 ? 0 : amount(own.reduce((n, r) => n + r.cost, 0)),
            requests: own.reduce((n, r) => n + r.requests, 0),
            tokens: own.reduce((n, r) => n + r.input_tokens + r.output_tokens, 0),
          };
        })
        .filter((k) => k.cost > 0 || k.requests > 0)
        .sort((a, b) => b.cost - a.cost || b.requests - a.requests),
      byModel: [...new Set(modelRows.filter((r) => r.date === date).map((r) => r.model))]
        .map((model) => {
          const own = modelRows.filter((r) => r.date === date && r.model === model);
          return {
            keyId: model,
            name: model,
            cost: mixed ? 0 : amount(own.reduce((n, r) => n + r.cost, 0)),
            requests: own.reduce((n, r) => n + r.requests, 0),
            tokens: own.reduce((n, r) => n + r.input_tokens + r.output_tokens, 0),
          };
        })
        .filter((k) => k.cost > 0 || k.requests > 0)
        .sort((a, b) => b.cost - a.cost || b.requests - a.requests),
    };
  });
  const models: ModelUsageSummary[] = [...new Set(modelRows.map((r) => r.model))]
    .map((model) => {
      const own = modelRows.filter((r) => r.model === model);
      const sum = (pick: (r: (typeof own)[number]) => number) => own.reduce((n, r) => n + pick(r), 0);
      return {
        model,
        cost: mixed ? 0 : amount(sum((r) => r.cost)),
        requests: sum((r) => r.requests),
        inputTokens: sum((r) => r.input_tokens),
        outputTokens: sum((r) => r.output_tokens),
        cacheHitTokens: sum((r) => r.cache_hit_tokens),
        series: dates.map((date) => {
          const day = own.filter((r) => r.date === date);
          const daySum = (pick: (r: (typeof own)[number]) => number) => day.reduce((n, r) => n + pick(r), 0);
          return {
            date,
            cost: mixed ? 0 : amount(daySum((r) => r.cost)),
            requests: daySum((r) => r.requests),
            cacheHitTokens: daySum((r) => r.cache_hit_tokens),
            cacheMissTokens: daySum((r) => r.input_tokens - r.cache_hit_tokens),
            outputTokens: daySum((r) => r.output_tokens),
          };
        }),
      };
    })
    .filter((m) => m.requests > 0 || m.cost > 0 || m.inputTokens + m.outputTokens > 0)
    .sort((a, b) => b.cost - a.cost || b.requests - a.requests);
  const totals = series.reduce(
    (total, p) => ({
      cost: Math.round((total.cost + p.cost) * 1e6) / 1e6,
      inputTokens: total.inputTokens + p.inputTokens,
      outputTokens: total.outputTokens + p.outputTokens,
      cacheHitTokens: total.cacheHitTokens + p.cacheHitTokens,
      requests: total.requests + p.requests,
    }),
    { cost: 0, inputTokens: 0, outputTokens: 0, cacheHitTokens: 0, requests: 0 },
  );
  return {
    from,
    to,
    currency: currencies.size > 1 ? 'MIXED' : [...currencies][0] || currency || 'CNY',
    totals,
    series,
    byKey,
    byCurrency: sums,
    models,
  };
}
