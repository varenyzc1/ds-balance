import { randomUUID } from 'node:crypto';
import { db, transaction, type AccountRow } from './db.js';
import { decrypt, money, AppError } from './security.js';
import { getAccount, keyRows, addDays, dateInZone } from './queries.js';
import * as official from './deepseek.js';
import { notifySyncFailure, notifySyncRecovered } from './notifications.js';
import type { SyncResult } from '@ds-balance/shared';
const syncing = new Set<string>();
/** Recent days re-read one at a time for their hourly split (one-day views chart by hour). */
const HOURLY_DAYS = 7;
export function credentials(account: AccountRow): official.DeepSeekCredentials {
  return {
    apiKey: decrypt(account.api_key),
    userToken: decrypt(account.user_token),
    currency: account.currency,
  };
}
export const isSyncing = (id: string): boolean => syncing.has(id);
export async function syncAccount(id: string): Promise<SyncResult> {
  if (syncing.has(id)) throw new AppError(409, '该账号正在同步，请稍后查看');
  const account = getAccount(id);
  syncing.add(id);
  try {
    const creds = credentials(account);
    if (creds.apiKey?.trim() && !creds.apiKey.startsWith('sk-') && !creds.userToken?.trim())
      throw new official.DeepSeekError(
        '保存的内容不是 API Key，也还没有官方登录 Token。请编辑该账号，在「官方密码」填写 DeepSeek 密码后保存；不要把密码填进 API Key',
        'auth',
      );
    const balance = await official.fetchBalance(creds);
    if (balance.currency !== account.currency)
      throw new official.DeepSeekError('官方余额币种与账号设置不一致，请核对账号币种', 'other');
    db.prepare('UPDATE accounts SET balance=?,granted_balance=?,topped_up_balance=? WHERE id=?').run(
      money(balance.balance),
      money(balance.grantedBalance),
      money(balance.toppedUpBalance),
      id,
    );
    if (creds.userToken?.trim()) {
      // Mirror every official key into the ledger so usage pages fill without manual registration.
      // Imported keys start unassigned, with no budget and balance alerts off; admins can adjust them later.
      const officialKeys = await official.fetchOfficialKeys(creds);
      const insert = db.prepare(
        `INSERT OR IGNORE INTO api_keys (id,account_id,name,official_key_name,key_hash,masked_key,owner_id,budget,enabled,alert_threshold,created_at)
         VALUES (?,?,?,?,NULL,?,NULL,0,0,0,?)`,
      );
      transaction(() => {
        for (const key of officialKeys)
          insert.run(randomUUID(), id, key.name, key.name, key.maskedKey, new Date().toISOString());
      });
    }
    const keys = keyRows().filter((k) => k.account_id === id);
    let count = 0;
    const warnings: string[] = [];
    if (keys.length) {
      if (!creds.userToken)
        throw new official.DeepSeekError(
          '已更新官方余额；同步各 Key 用量需要官方登录 Token，用它读取你创建的 API Key 并查询这些 Key 的用量',
          'auth',
        );
      const today = dateInZone();
      // Retry recent days for delayed official aggregation; new keys always backfill from accounting start.
      // Keys synced before per-model detail existed are backfilled once so model charts cover the whole ledger.
      const hasModels = db.prepare('SELECT 1 FROM usage_model_daily WHERE key_id=? LIMIT 1');
      const hasUsage = db.prepare('SELECT 1 FROM usage_daily WHERE key_id=? LIMIT 1');
      const starts = keys.map((key) =>
        key.last_sync_at && (hasModels.get(key.id) || !hasUsage.get(key.id))
          ? addDays(dateInZone(new Date(key.last_sync_at)), -2)
          : account.tracking_from,
      );
      const start = starts.sort()[0] < account.tracking_from ? account.tracking_from : starts.sort()[0];
      const records: official.DailyUsageRecord[] = [];
      for (let cursor = start; cursor <= today;) {
        const end = addDays(cursor, 365) < today ? addDays(cursor, 365) : today;
        records.push(...(await official.fetchUsage(creds, cursor, end)));
        cursor = addDays(end, 1);
      }
      // The hourly split is extra detail: when it cannot be read the daily ledger still stands.
      const hourly: { date: string; records: official.DailyUsageRecord[] }[] = [];
      const hourlyFrom = addDays(today, 1 - HOURLY_DAYS) > start ? addDays(today, 1 - HOURLY_DAYS) : start;
      try {
        for (let day = hourlyFrom; day <= today; day = addDays(day, 1)) {
          const records = await official.fetchHourlyUsage(creds, day);
          if (records) hourly.push({ date: day, records });
        }
      } catch (error) {
        if (error instanceof official.DeepSeekError && error.kind === 'auth') throw error;
        warnings.push('分小时用量读取失败，单日图表暂按整天显示');
      }
      const keyMap = new Map(keys.map((key) => [key.official_key_name, key]));
      const unknown = new Set<string>();
      for (const row of records) if (!keyMap.has(row.officialKeyName)) unknown.add(row.officialKeyName);
      if (unknown.delete(official.DELETED_KEY_NAME)) warnings.push('官方已删除的 Key 的消费未计入账本');
      if (unknown.size) warnings.push(`另有 ${unknown.size} 个未登记的官方 key，未计入个人账本`);
      transaction(() => {
        // Replace complete days atomically: repeated synchronization is idempotent and can correct upstream data.
        const remove = db.prepare('DELETE FROM usage_daily WHERE key_id=? AND date>=? AND date<=?');
        const removeModels = db.prepare(
          'DELETE FROM usage_model_daily WHERE key_id=? AND date>=? AND date<=?',
        );
        for (const key of keys) {
          remove.run(key.id, start, today);
          removeModels.run(key.id, start, today);
        }
        const insertModel =
          db.prepare(`INSERT INTO usage_model_daily (key_id,date,model,cost,input_tokens,output_tokens,cache_hit_tokens,requests) VALUES (?,?,?,?,?,?,?,?)
          ON CONFLICT(key_id,date,model) DO UPDATE SET cost=cost+excluded.cost,input_tokens=input_tokens+excluded.input_tokens,
          output_tokens=output_tokens+excluded.output_tokens,cache_hit_tokens=cache_hit_tokens+excluded.cache_hit_tokens,requests=requests+excluded.requests`);
        const insert =
          db.prepare(`INSERT INTO usage_daily (key_id,date,cost,input_tokens,output_tokens,cache_hit_tokens,requests) VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(key_id,date) DO UPDATE SET cost=cost+excluded.cost,input_tokens=input_tokens+excluded.input_tokens,
          output_tokens=output_tokens+excluded.output_tokens,cache_hit_tokens=cache_hit_tokens+excluded.cache_hit_tokens,requests=requests+excluded.requests`);
        for (const row of records) {
          const key = keyMap.get(row.officialKeyName);
          if (!key) continue;
          if (row.currency !== account.currency)
            throw new official.DeepSeekError('官方用量数据币种不一致，已取消本次写入', 'other');
          if (row.date < start || row.date > today)
            throw new official.DeepSeekError('官方数据日期超出同步范围，已取消写入');
          if (
            [row.cost, row.inputTokens, row.outputTokens, row.cacheHitTokens, row.requests].some(
              (n) => !Number.isFinite(n) || n < 0,
            )
          )
            throw new official.DeepSeekError('官方用量数据包含无效数值');
          insert.run(
            key.id,
            row.date,
            money(row.cost),
            row.inputTokens,
            row.outputTokens,
            row.cacheHitTokens,
            row.requests,
          );
          for (const m of row.models)
            insertModel.run(
              key.id,
              row.date,
              m.model,
              money(m.cost),
              m.inputTokens,
              m.outputTokens,
              m.cacheHitTokens,
              m.requests,
            );
          count++;
        }
        const removeHours = db.prepare('DELETE FROM usage_hourly WHERE key_id=? AND date>=? AND date<=?');
        const markDay = db.prepare('INSERT OR IGNORE INTO usage_hourly_days (account_id,date) VALUES (?,?)');
        const insertHour =
          db.prepare(`INSERT INTO usage_hourly (key_id,date,hour,model,cost,input_tokens,output_tokens,cache_hit_tokens,requests) VALUES (?,?,?,?,?,?,?,?,?)
          ON CONFLICT(key_id,date,hour,model) DO UPDATE SET cost=cost+excluded.cost,input_tokens=input_tokens+excluded.input_tokens,
          output_tokens=output_tokens+excluded.output_tokens,cache_hit_tokens=cache_hit_tokens+excluded.cache_hit_tokens,requests=requests+excluded.requests`);
        // Every rewritten day drops its old split; only the days just read get one back, so an hourly
        // chart never disagrees with the day it splits.
        for (const key of keys) removeHours.run(key.id, start, today);
        db.prepare('DELETE FROM usage_hourly_days WHERE account_id=? AND date>=? AND date<=?').run(
          id,
          start,
          today,
        );
        for (const day of hourly) {
          for (const row of day.records) {
            const key = keyMap.get(row.officialKeyName);
            if (!key || row.hour === undefined) continue;
            if (row.currency !== account.currency || row.date !== day.date)
              throw new official.DeepSeekError('官方分小时用量与查询日期或币种不一致，已取消本次写入');
            for (const m of row.models)
              insertHour.run(
                key.id,
                day.date,
                row.hour,
                m.model,
                money(m.cost),
                m.inputTokens,
                m.outputTokens,
                m.cacheHitTokens,
                m.requests,
              );
          }
          markDay.run(id, day.date);
        }
        for (const key of keys)
          db.prepare('UPDATE api_keys SET last_sync_at=? WHERE id=?').run(new Date().toISOString(), key.id);
      });
    }
    const warning = warnings.join('；');
    const message =
      warning ||
      (keys.length
        ? '余额和用量已同步'
        : '已同步官方余额；各 Key 实时用量见下方「官方 API Key 用量」，登记预算后才计入个人账本');
    db.prepare(
      "UPDATE accounts SET last_sync_at=?,sync_status='ok',sync_error=?,sync_error_kind=NULL WHERE id=?",
    ).run(new Date().toISOString(), warning || null, id);
    await notifySyncRecovered(account);
    return { accountId: id, ok: true, message, records: count };
  } catch (error) {
    // Adapter errors contain no credentials. Avoid exposing unexpected network bodies.
    const message = error instanceof Error ? error.message : '同步失败';
    const kind = error instanceof official.DeepSeekError ? error.kind : 'other';
    db.prepare("UPDATE accounts SET sync_status='error',sync_error=?,sync_error_kind=? WHERE id=?").run(
      message.slice(0, 500),
      kind,
      id,
    );
    await notifySyncFailure(account, message, kind);
    return { accountId: id, ok: false, message, records: 0, errorKind: kind };
  } finally {
    syncing.delete(id);
  }
}
export async function syncAll(): Promise<SyncResult[]> {
  const accounts = db.prepare('SELECT id FROM accounts ORDER BY created_at').all() as { id: string }[];
  const results: SyncResult[] = [];
  for (const account of accounts) if (!syncing.has(account.id)) results.push(await syncAccount(account.id));
  return results;
}
