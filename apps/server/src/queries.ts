import { db, type AccountRow, type KeyRow, type PoolRow } from './db.js';
import { amount, AppError } from './security.js';
import type {
  Account,
  ApiKey,
  KeyForecast,
  PreviousPeriod,
  UsageResponse,
  UsagePoint,
  KeyUsageSummary,
  ModelUsageSummary,
  PoolRef,
  QuotaPool,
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
    syncErrorKind: row.sync_status === 'error' ? (row.sync_error_kind ?? 'other') : null,
    createdAt: row.created_at,
  };
}
export const keySelect = `SELECT k.*, a.name as account_name, a.currency, a.tracking_from, u.display_name as owner_name,
 COALESCE((SELECT SUM(cost) FROM usage_daily d WHERE d.key_id=k.id),0) as used,
 p.name as pool_name, p.budget as pool_budget, p.alert_threshold as pool_threshold,
 CASE WHEN p.id IS NULL THEN NULL ELSE COALESCE((SELECT SUM(d.cost) FROM usage_daily d JOIN api_keys m ON m.id=d.key_id WHERE m.pool_id=p.id),0) END as pool_used,
 CASE WHEN p.id IS NULL THEN NULL ELSE (SELECT COUNT(*) FROM api_keys m WHERE m.pool_id=p.id) END as pool_keys
 FROM api_keys k JOIN accounts a ON a.id=k.account_id LEFT JOIN users u ON u.id=k.owner_id
 LEFT JOIN quota_pools p ON p.id=k.pool_id`;
/** The budget a key spends against: its pool's (shared with the pool's other keys) or its own. */
export function limitOf(row: KeyRow): { budget: number; used: number; threshold: number; remaining: number } {
  const pooled = row.pool_id !== null && row.pool_budget !== null;
  const budget = pooled ? row.pool_budget! : row.budget;
  const used = pooled ? (row.pool_used ?? 0) : row.used;
  return {
    budget,
    used,
    threshold: pooled ? row.pool_threshold! : row.alert_threshold,
    remaining: budget - used,
  };
}
/** Complete days (ending yesterday) that the spending pace is averaged over. */
export const FORECAST_DAYS = 7;
/**
 * Average daily spending per key over the last FORECAST_DAYS complete days that lie inside the key's
 * accounting period, and how many days that is.
 */
function paces(keyIds: string[], today: string): Map<string, { average: number; days: number }> {
  const result = new Map<string, { average: number; days: number }>();
  if (!keyIds.length) return result;
  const yesterday = addDays(today, -1);
  const windowStart = addDays(today, -FORECAST_DAYS);
  const rows = db
    .prepare(
      `SELECT k.id, a.tracking_from, COALESCE((SELECT SUM(cost) FROM usage_daily d WHERE d.key_id=k.id AND d.date>=? AND d.date<=?),0) AS cost
       FROM api_keys k JOIN accounts a ON a.id=k.account_id WHERE k.id IN (${keyIds.map(() => '?').join(',')})`,
    )
    .all(windowStart, yesterday, ...keyIds) as { id: string; tracking_from: string; cost: number }[];
  for (const row of rows) {
    const start = row.tracking_from > windowStart ? row.tracking_from : windowStart;
    const days =
      start > yesterday ? 0 : Math.round((Date.parse(yesterday) - Date.parse(start)) / 86400000) + 1;
    result.set(row.id, { average: days ? row.cost / days : 0, days });
  }
  return result;
}
function forecastOf(remaining: number, average: number, days: number, today: string): KeyForecast {
  const daysLeft = remaining <= 0 ? 0 : average > 0 ? Math.max(1, Math.floor(remaining / average)) : null;
  return {
    dailyAverage: amount(Math.round(average)),
    days,
    daysLeft,
    exhaustDate: daysLeft ? addDays(today, daysLeft) : null,
  };
}
/** Spending pace and run-out date of each pool: its keys' paces added up against the pool's budget. */
export function poolForecasts(
  pools: { id: string; budget: number; used: number }[],
  today = dateInZone(),
): Map<string, KeyForecast | null> {
  const result = new Map<string, KeyForecast | null>();
  if (!pools.length) return result;
  const members = db
    .prepare(`SELECT id, pool_id FROM api_keys WHERE pool_id IN (${pools.map(() => '?').join(',')})`)
    .all(...pools.map((p) => p.id)) as { id: string; pool_id: string }[];
  const pace = paces(
    members.map((m) => m.id),
    today,
  );
  for (const pool of pools) {
    if (pool.budget <= 0) {
      result.set(pool.id, null);
      continue;
    }
    const own = members.filter((m) => m.pool_id === pool.id).map((m) => pace.get(m.id));
    const average = own.reduce((n, p) => n + (p?.average ?? 0), 0);
    const days = Math.max(0, ...own.map((p) => p?.days ?? 0));
    result.set(pool.id, forecastOf(pool.budget - pool.used, average, days, today));
  }
  return result;
}
/**
 * Spending pace and run-out date per budgeted key; a key in a pool gets its pool's. Today's partial
 * spending is already in `used` but not in the pace.
 */
export function forecasts(rows: KeyRow[], today = dateInZone()): Map<string, KeyForecast | null> {
  const result = new Map<string, KeyForecast | null>();
  if (!rows.length) return result;
  const pooled = new Map<string, { id: string; budget: number; used: number }>();
  for (const row of rows)
    if (row.pool_id && row.pool_budget !== null)
      pooled.set(row.pool_id, { id: row.pool_id, budget: row.pool_budget, used: row.pool_used ?? 0 });
  const byPool = poolForecasts([...pooled.values()], today);
  const own = paces(
    rows.filter((row) => !pooled.has(row.pool_id ?? '')).map((row) => row.id),
    today,
  );
  for (const row of rows) {
    if (row.pool_id && pooled.has(row.pool_id)) {
      result.set(row.id, byPool.get(row.pool_id) ?? null);
      continue;
    }
    const pace = own.get(row.id);
    result.set(
      row.id,
      row.budget <= 0 ? null : forecastOf(row.budget - row.used, pace?.average ?? 0, pace?.days ?? 0, today),
    );
  }
  return result;
}
/** Public form of the keys with their forecasts (one usage query for all of them). */
export function publicKeys(rows: KeyRow[]): ApiKey[] {
  const paces = forecasts(rows);
  return rows.map((row) => publicKey(row, paces.get(row.id) ?? null));
}
export function poolRef(row: KeyRow): PoolRef | null {
  return row.pool_id && row.pool_name !== null
    ? { id: row.pool_id, name: row.pool_name, keyCount: row.pool_keys ?? 1 }
    : null;
}
export function publicKey(row: KeyRow, forecast: KeyForecast | null): ApiKey {
  const limit = limitOf(row);
  return {
    id: row.id,
    accountId: row.account_id,
    accountName: row.account_name,
    name: row.name,
    officialKeyName: row.official_key_name,
    maskedKey: row.masked_key,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    budget: amount(limit.budget),
    used: amount(limit.used),
    remaining: amount(limit.remaining),
    currency: row.currency,
    enabled: !!row.enabled,
    alertThreshold: amount(limit.threshold),
    ownBudget: amount(row.budget),
    ownAlertThreshold: amount(row.alert_threshold),
    keyUsed: amount(row.used),
    pool: poolRef(row),
    lastSyncAt: row.last_sync_at,
    createdAt: row.created_at,
    portalStatus: row.key_hash ? 'linked' : OFFICIAL_MASK.test(row.masked_key) ? 'auto' : 'manual',
    forecast,
  };
}
export const poolSelect = `SELECT p.*, u.display_name AS owner_name,
 COALESCE((SELECT SUM(d.cost) FROM usage_daily d JOIN api_keys m ON m.id=d.key_id WHERE m.pool_id=p.id),0) AS used
 FROM quota_pools p JOIN users u ON u.id=p.owner_id`;
export function poolRows(): PoolRow[] {
  return db.prepare(poolSelect + ' ORDER BY p.created_at').all() as unknown as PoolRow[];
}
export function getPool(id: string): PoolRow {
  const pool = db.prepare(poolSelect + ' WHERE p.id=?').get(id) as unknown as PoolRow | undefined;
  if (!pool) throw new AppError(404, '额度池不存在');
  return pool;
}
export function publicPools(rows: PoolRow[]): QuotaPool[] {
  const paces = poolForecasts(rows);
  const members = rows.length
    ? (db
        .prepare(
          `SELECT k.id,k.name,k.masked_key,k.pool_id,COALESCE((SELECT SUM(cost) FROM usage_daily d WHERE d.key_id=k.id),0) AS used
           FROM api_keys k WHERE k.pool_id IN (${rows.map(() => '?').join(',')}) ORDER BY k.created_at`,
        )
        .all(...rows.map((p) => p.id)) as {
        id: string;
        name: string;
        masked_key: string;
        pool_id: string;
        used: number;
      }[])
    : [];
  return rows.map((row) => ({
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    name: row.name,
    currency: row.currency,
    budget: amount(row.budget),
    used: amount(row.used),
    remaining: amount(row.budget - row.used),
    alertThreshold: amount(row.alert_threshold),
    keys: members
      .filter((m) => m.pool_id === row.id)
      .map((m) => ({ id: m.id, name: m.name, maskedKey: m.masked_key, used: amount(m.used) })),
    forecast: paces.get(row.id) ?? null,
    createdAt: row.created_at,
  }));
}
/** Redacted form from the official key list (first 6 + last 4), which the portal can bind against. */
export const OFFICIAL_MASK = /^.{6}\*{4}.{4}$/;
export function keyRows(): KeyRow[] {
  return db.prepare(keySelect + ' ORDER BY k.created_at DESC').all() as unknown as KeyRow[];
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
/** Keys whose full-key fingerprint is in the list; keys registered without a full key never match. */
export function keyRowsByHash(hashes: string[]): KeyRow[] {
  if (!hashes.length) return [];
  return db
    .prepare(
      keySelect + ` WHERE k.key_hash IN (${hashes.map(() => '?').join(',')}) ORDER BY k.created_at DESC`,
    )
    .all(...hashes) as unknown as KeyRow[];
}
const monthEnd = (month: string): string => {
  const [year, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
};
const shiftMonth = (month: string, n: number): string => {
  const [year, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, m - 1 + n, 1)).toISOString().slice(0, 7);
};
/**
 * The window a range is compared with: whole months and month-to-date ranges against the previous
 * month (上月 / 上月同期), anything else against the same number of days right before it.
 */
export function previousWindow(from: string, to: string): { from: string; to: string; label: string } {
  const month = from.slice(0, 7);
  if (from.endsWith('-01') && to.slice(0, 7) === month) {
    const prior = shiftMonth(month, -1);
    const priorEnd = monthEnd(prior);
    if (to === monthEnd(month)) return { from: `${prior}-01`, to: priorEnd, label: '上月' };
    const sameDay = `${prior}-${to.slice(8)}`;
    return { from: `${prior}-01`, to: sameDay < priorEnd ? sameDay : priorEnd, label: '上月同期' };
  }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  return {
    from: addDays(from, -days),
    to: addDays(from, -1),
    label: days === 1 ? '前一天' : `前 ${days} 天`,
  };
}
function previousPeriod(keys: KeyRow[], from: string, to: string, mixed: boolean): PreviousPeriod {
  const window = previousWindow(from, to);
  const sum = keys.length
    ? (db
        .prepare(
          `SELECT COALESCE(SUM(cost),0) AS cost, COALESCE(SUM(requests),0) AS requests,
           COALESCE(SUM(input_tokens+output_tokens),0) AS tokens FROM usage_daily
           WHERE date>=? AND date<=? AND key_id IN (${keys.map(() => '?').join(',')})`,
        )
        .get(window.from, window.to, ...keys.map((key) => key.id)) as {
        cost: number;
        requests: number;
        tokens: number;
      })
    : { cost: 0, requests: 0, tokens: 0 };
  return {
    ...window,
    cost: mixed ? 0 : amount(sum.cost),
    requests: sum.requests,
    tokens: sum.tokens,
    complete: keys.length > 0 && keys.every((key) => key.tracking_from <= window.from),
  };
}
function hasHourly(accountIds: string[], date: string): boolean {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM usage_hourly_days WHERE date=? AND account_id IN (${accountIds.map(() => '?').join(',')})`,
    )
    .get(date, ...accountIds) as { n: number };
  return row.n === accountIds.length;
}
function hourlyRows(keys: KeyRow[], date: string) {
  return db
    .prepare(
      `SELECT key_id, hour, model, cost, input_tokens, output_tokens, cache_hit_tokens, requests FROM usage_hourly
       WHERE date=? AND key_id IN (${keys.map(() => '?').join(',')})`,
    )
    .all(date, ...keys.map((k) => k.id)) as {
    key_id: string;
    hour: number;
    model: string;
    cost: number;
    input_tokens: number;
    output_tokens: number;
    cache_hit_tokens: number;
    requests: number;
  }[];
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
  // One day, when every account involved has its hourly split for it: chart that day by hour.
  // Totals, per-key and per-model sums stay on the daily ledger; only the chart series change.
  const hourly =
    from === to && keys.length > 0 && hasHourly([...new Set(keys.map((k) => k.account_id))], from);
  if (hourly) {
    const hours = hourlyRows(keys, from);
    const at = (hour: number) => hours.filter((r) => r.hour === hour);
    const sum = (list: typeof hours, pick: (r: (typeof hours)[number]) => number) =>
      list.reduce((n, r) => n + pick(r), 0);
    const parts = (
      list: typeof hours,
      id: (r: (typeof hours)[number]) => string,
      name: (id: string) => string,
    ) =>
      [...new Set(list.map(id))]
        .map((group) => {
          const own = list.filter((r) => id(r) === group);
          return {
            keyId: group,
            name: name(group),
            cost: mixed ? 0 : amount(sum(own, (r) => r.cost)),
            requests: sum(own, (r) => r.requests),
            tokens: sum(own, (r) => r.input_tokens + r.output_tokens),
          };
        })
        .filter((k) => k.cost > 0 || k.requests > 0)
        .sort((a, b) => b.cost - a.cost || b.requests - a.requests);
    const names = new Map(keys.map((k) => [k.id, k.name]));
    series.splice(
      0,
      series.length,
      ...Array.from({ length: 24 }, (_, hour): UsagePoint => {
        const own = at(hour);
        return {
          date: from,
          hour,
          cost: mixed ? 0 : amount(sum(own, (r) => r.cost)),
          inputTokens: sum(own, (r) => r.input_tokens),
          outputTokens: sum(own, (r) => r.output_tokens),
          cacheHitTokens: sum(own, (r) => r.cache_hit_tokens),
          requests: sum(own, (r) => r.requests),
          byKey: parts(
            own,
            (r) => r.key_id,
            (id) => names.get(id) ?? id,
          ),
          byModel: parts(
            own,
            (r) => r.model,
            (model) => model,
          ),
        };
      }),
    );
    for (const m of models)
      m.series = Array.from({ length: 24 }, (_, hour) => {
        const own = at(hour).filter((r) => r.model === m.model);
        return {
          date: from,
          hour,
          cost: mixed ? 0 : amount(sum(own, (r) => r.cost)),
          requests: sum(own, (r) => r.requests),
          cacheHitTokens: sum(own, (r) => r.cache_hit_tokens),
          cacheMissTokens: sum(own, (r) => r.input_tokens - r.cache_hit_tokens),
          outputTokens: sum(own, (r) => r.output_tokens),
        };
      });
  }
  return {
    from,
    to,
    currency: currencies.size > 1 ? 'MIXED' : [...currencies][0] || currency || 'CNY',
    totals,
    ...(hourly ? { granularity: 'hour' as const } : {}),
    series,
    byKey,
    byCurrency: sums,
    models,
    previous: previousPeriod(keys, from, to, mixed),
  };
}
