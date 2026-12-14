import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { audit, db, type KeyRow } from './db.js';
import { officialMask, verifyApiKey } from './deepseek.js';
import { checkAdminAlerts } from './notifications.js';
import {
  checkPortalAlerts,
  deleteNotifier,
  notifierChats,
  notifierState,
  saveNotifier,
  testNotifier,
} from './portalNotify.js';
import { isSyncing, syncAccount } from './sync.js';
import type { PortalKey, PortalLookupResponse, SyncResult } from '@ds-balance/shared';
import { config } from './config.js';
import {
  addDays,
  dateInZone,
  forecasts,
  keyRowsByHash,
  limitOf,
  poolRef,
  usageForKeys,
  validDate,
} from './queries.js';
import { AppError, amount, fingerprint } from './security.js';
const date = z.string().refine(validDate, '日期无效');
const keyHash = z.string().regex(/^[0-9a-f]{64}$/, 'Key 指纹格式不正确');
const rawKeys = z.array(z.string().trim().min(10).max(512)).max(20, '一次最多查询 20 个 Key');
const hashList = z.array(keyHash).max(20, '一次最多查询 20 个 Key');
const lookupInput = z
  .object({
    keyHashes: hashList.optional(),
    keyMasks: z.array(z.string().max(32)).max(20).optional(),
    // Full keys: only for a one-time binding of sync-imported keys (or from older clients).
    apiKeys: rawKeys.optional(),
    from: date.optional(),
    to: date.optional(),
    keyId: z.string().max(64).optional(),
    currency: z.enum(['CNY', 'USD']).optional(),
  })
  .refine((v) => (v.keyHashes ?? v.apiKeys ?? []).length > 0, '请至少填写一个 API Key');
const OFFICIAL_MASK = /^.{6}\*{4}.{4}$/;
function portalKey(row: KeyRow, forecast: PortalKey['forecast']): PortalKey {
  const limit = limitOf(row);
  return {
    id: row.id,
    name: row.name,
    maskedKey: row.masked_key,
    budget: amount(limit.budget),
    used: amount(limit.used),
    remaining: amount(limit.remaining),
    keyUsed: amount(row.used),
    pool: poolRef(row),
    currency: row.currency,
    trackingFrom: row.tracking_from,
    lastSyncAt: row.last_sync_at,
    forecast,
  };
}
const VERIFY_WINDOW = 15 * 60000;
const VERIFY_LIMIT = 10;
const verifyAttempts = new Map<string, number[]>();
function allowVerify(ip: string): boolean {
  const now = Date.now();
  const recent = (verifyAttempts.get(ip) ?? []).filter((at) => now - at < VERIFY_WINDOW);
  if (recent.length >= VERIFY_LIMIT) {
    verifyAttempts.set(ip, recent);
    return false;
  }
  recent.push(now);
  verifyAttempts.set(ip, recent);
  if (verifyAttempts.size > 10_000) verifyAttempts.clear();
  return true;
}
/**
 * Keys imported by sync only carry the official redacted form (first 6 + last 4) and no fingerprint.
 * A visitor binds one by submitting a full key that matches exactly one such record and that DeepSeek
 * accepts; the fingerprint is then stored so later lookups never call upstream again.
 * Returns whether any record was bound. Keys that could not be checked are added to `unverified`.
 */
async function bindImportedKeys(
  pending: [hash: string, key: string][],
  ip: string,
  unverified: Set<string>,
): Promise<boolean> {
  const candidates = db.prepare('SELECT id,name FROM api_keys WHERE key_hash IS NULL AND masked_key=?');
  let bound = false;
  for (const [hash, key] of pending.slice(0, 5)) {
    const matches = candidates.all(officialMask(key)) as { id: string; name: string }[];
    if (matches.length !== 1) continue;
    if (!allowVerify(ip)) {
      unverified.add(hash);
      continue;
    }
    let valid: boolean;
    try {
      valid = await verifyApiKey(key);
    } catch {
      unverified.add(hash);
      continue;
    }
    if (!valid) continue;
    const changed = db
      .prepare('UPDATE api_keys SET key_hash=? WHERE id=? AND key_hash IS NULL')
      .run(hash, matches[0]!.id).changes;
    if (changed) {
      bound = true;
      audit('用户端', 'bind_key', `用户端验证并绑定完整 Key：${matches[0]!.name}`);
    }
  }
  return bound;
}
/** Data older than this is refreshed from DeepSeek before a portal lookup answers. */
export const PORTAL_FRESH_MS = 5 * 60000;
const PORTAL_SYNC_WAIT_MS = 20_000;
const lastPortalSync = new Map<string, number>();
const portalSyncs = new Map<string, Promise<SyncResult>>();
/**
 * On-demand sync for the accounts behind the looked-up keys. Each account syncs at most once per
 * PORTAL_FRESH_MS from here (also after failures), concurrent lookups share one run, and a run the
 * scheduler or an admin already started is left alone. Waits up to PORTAL_SYNC_WAIT_MS; a slower sync
 * keeps running and the lookup answers with the ledger as it is. Returns false when a sync failed.
 */
async function refreshAccounts(accountIds: string[]): Promise<boolean> {
  if (config.demo) return true;
  const now = Date.now();
  const runs: Promise<SyncResult>[] = [];
  for (const id of new Set(accountIds)) {
    const row = db.prepare('SELECT last_sync_at FROM accounts WHERE id=?').get(id) as
      { last_sync_at: string | null } | undefined;
    if (!row) continue;
    const syncedAt = row.last_sync_at ? Date.parse(row.last_sync_at) : 0;
    let run = portalSyncs.get(id);
    if (!run) {
      if (now - syncedAt < PORTAL_FRESH_MS || now - (lastPortalSync.get(id) ?? 0) < PORTAL_FRESH_MS) continue;
      if (isSyncing(id)) continue;
      lastPortalSync.set(id, now);
      run = syncAccount(id)
        .then(async (result) => {
          await checkAdminAlerts();
          await checkPortalAlerts().catch(() => {});
          return result;
        })
        .catch((): SyncResult => ({ accountId: id, ok: false, message: '同步失败', records: 0 }))
        .finally(() => portalSyncs.delete(id));
      portalSyncs.set(id, run);
    }
    runs.push(run);
  }
  if (!runs.length) return true;
  const timeout = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), PORTAL_SYNC_WAIT_MS).unref(),
  );
  const results = await Promise.race([Promise.all(runs), timeout]);
  return results === null || results.every((result) => result.ok);
}
/**
 * Login-free user portal API, mounted at /api/portal on the single server port, before sessions/CSRF.
 * A visitor sees a key only by sending the full key value; the server compares SHA-256 fingerprints
 * and never stores or logs the submitted keys. Exposes no account balances, owners or other keys.
 */
export function portalRouter() {
  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(
    rateLimit({
      windowMs: 60000,
      limit: 60,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: '查询过于频繁，请稍后重试' },
    }),
  );
  api.get('/meta', (_req, res) => res.json({ demo: config.demo }));
  api.post('/lookup', async (req, res) => {
    if (req.get('sec-fetch-site') === 'cross-site') throw new AppError(403, '请求来源不被允许');
    const input = lookupInput.parse(req.body);
    // Full keys are used for binding only and never kept; everything else works on fingerprints.
    const submitted = (input.apiKeys ?? []).map((key) => key.trim());
    const rawByHash = new Map(submitted.map((key) => [fingerprint(key), key]));
    const hashes = input.keyHashes ?? submitted.map((key) => fingerprint(key));
    const masks = input.keyHashes ? (input.keyMasks ?? []) : submitted.map(officialMask);
    let rows = keyRowsByHash([...new Set(hashes)]);
    const known = new Set(rows.map((row) => row.key_hash));
    const unverified = new Set<string>();
    const pending = [...rawByHash.entries()].filter(([hash]) => hashes.includes(hash) && !known.has(hash));
    if (pending.length && (await bindImportedKeys(pending, req.ip || 'unknown', unverified)))
      rows = keyRowsByHash([...new Set(hashes)]);
    // Refresh the ledger from DeepSeek when it is stale, then read the keys again with the new usage.
    const synced = rows.length ? await refreshAccounts(rows.map((row) => row.account_id)) : true;
    if (rows.length) rows = keyRowsByHash([...new Set(hashes)]);
    const byHash = new Map(rows.map((row) => [row.key_hash!, row]));
    const bindable = db.prepare('SELECT COUNT(*) AS n FROM api_keys WHERE key_hash IS NULL AND masked_key=?');
    const results = hashes.map((hash, i) => {
      const row = byHash.get(hash);
      if (row) return { status: 'ok' as const, keyId: row.id };
      if (unverified.has(hash)) return { status: 'unverified' as const, keyId: null };
      // Tell the client a full key is worth sending once, instead of sending every key on every lookup.
      const mask = masks[i];
      if (
        !rawByHash.has(hash) &&
        mask &&
        OFFICIAL_MASK.test(mask) &&
        (bindable.get(mask) as { n: number }).n === 1
      )
        return { status: 'bindable' as const, keyId: null };
      return { status: 'unknown' as const, keyId: null };
    });
    // Holding the full key is the authority; the admin 「监控」 switch only controls alerts.
    const visible = rows;
    const currencies = [...new Set(visible.map((row) => row.currency))].sort();
    const currency = input.currency && currencies.includes(input.currency) ? input.currency : currencies[0];
    const keyId = input.keyId && visible.some((row) => row.id === input.keyId) ? input.keyId : undefined;
    const to = input.to || dateInZone();
    const from = input.from || addDays(to, -29);
    const first = visible.length
      ? (
          db
            .prepare(
              `SELECT MIN(date) AS first FROM usage_daily WHERE key_id IN (${visible.map(() => '?').join(',')})`,
            )
            .get(...visible.map((row) => row.id)) as { first: string | null }
        ).first
      : null;
    const paces = forecasts(visible);
    const response: PortalLookupResponse = {
      results,
      keys: visible.map((row) => portalKey(row, paces.get(row.id) ?? null)),
      usage: visible.length ? usageForKeys(visible, from, to, keyId, currency) : null,
      firstUsageDate: first,
      ...(synced ? {} : { syncWarning: '本次未能从官方获取最新数据，显示的是上次同步的结果' }),
    };
    res.json(response);
  });
  // ---- Feishu notifications for the visitor's own keys ----
  const feishuLimiter = rateLimit({
    windowMs: 15 * 60000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: '飞书请求过于频繁，请稍后重试' },
  });
  /** Ids of the keys whose fingerprint (or full value) was sent; configs of other keys are never touched. */
  function provenKeys(req: express.Request): string[] {
    if (req.get('sec-fetch-site') === 'cross-site') throw new AppError(403, '请求来源不被允许');
    const hashes =
      req.body?.keyHashes !== undefined
        ? hashList.min(1, '请至少填写一个 API Key').parse(req.body.keyHashes)
        : rawKeys
            .min(1, '请至少填写一个 API Key')
            .parse(req.body?.apiKeys)
            .map((key) => fingerprint(key.trim()));
    const ids = keyRowsByHash([...new Set(hashes)]).map((row) => row.id);
    if (!ids.length) throw new AppError(404, '没有找到可配置的 Key，请先在上方查询到自己的 Key');
    return ids;
  }
  const domain = z.enum(['feishu', 'lark']);
  const notifierInput = z.object({
    domain,
    appId: z.string().trim().max(80),
    appSecret: z.string().max(256).optional(),
    chatId: z.string().trim().max(80),
    chatName: z.string().max(200).optional(),
    alertEnabled: z.boolean(),
    alertThreshold: z.number().finite().min(0).max(1_000_000_000),
    dailyEnabled: z.boolean(),
    dailyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '日报时间格式不正确'),
  });
  api.post('/notifier', (req, res) => res.json(notifierState(provenKeys(req))));
  api.put('/notifier', (req, res) => {
    const ids = provenKeys(req);
    const state = saveNotifier(ids, notifierInput.parse(req.body?.config));
    audit('用户端', 'portal_notifier', `保存 ${ids.length} 个 Key 的飞书通知设置`);
    res.json(state);
  });
  api.delete('/notifier', (req, res) => {
    const ids = provenKeys(req);
    audit('用户端', 'portal_notifier', `删除 ${ids.length} 个 Key 的飞书通知设置`);
    res.json(deleteNotifier(ids));
  });
  api.post('/notifier/chats', feishuLimiter, async (req, res) => {
    const input = z
      .object({ domain, appId: z.string().trim().max(80), appSecret: z.string().max(256).optional() })
      .parse(req.body);
    res.json(await notifierChats(provenKeys(req), input));
  });
  api.post('/notifier/test', feishuLimiter, async (req, res) => {
    await testNotifier(provenKeys(req));
    res.json({ ok: true });
  });
  api.use((_req, _res, next) => next(new AppError(404, '接口不存在')));
  return api;
}
