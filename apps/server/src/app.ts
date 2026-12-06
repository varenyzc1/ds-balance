import express from 'express';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { errorHandler, serveSpa, useSecurityHeaders } from './http.js';
import { portalRouter } from './portal.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { db, audit, transaction, getSetting, setSetting, type UserRow, type AccountRow } from './db.js';
import { config } from './config.js';
import {
  AppError,
  amount,
  decrypt,
  encrypt,
  fingerprint,
  hashPassword,
  maskKey,
  money,
  verifyPassword,
} from './security.js';
import {
  createAdmin,
  createOwner,
  issueSession,
  loadAccessToken,
  loadSession,
  ACCESS_TOKEN_PREFIX,
  protectMutation,
  publicUser,
  requireAuth,
  requireAdmin,
} from './auth.js';
import {
  getAccount,
  getKey,
  keyRows,
  publicAccount,
  publicKeys,
  OFFICIAL_MASK,
  usageForKeys,
  dateInZone,
  addDays,
  validDate,
} from './queries.js';
import { credentials, syncAccount, syncAll, isSyncing } from './sync.js';
import {
  DELETED_KEY_NAME,
  fetchOfficialKeys,
  fetchUsage,
  loginOfficial,
  normalizeUserToken,
  officialMask,
} from './deepseek.js';
import {
  browserLoginStatus,
  browserLoginUnavailableReason,
  cancelBrowserLogin,
  startBrowserLogin,
} from './browserLogin.js';
import {
  publicNotifications,
  updateNotifications,
  listFeishuChats,
  sendTestNotification,
  sendDailyReport,
  checkAdminAlerts,
  sendAuthAlertSample,
} from './notifications.js';
import type {
  AccessToken,
  AccessTokenCreated,
  AppSettings,
  BudgetChange,
  ExtensionContext,
  ExtensionTokenResult,
  ExtensionUsage,
  ExtensionVersion,
  OfficialKey,
  OfficialKeyUsage,
  OfficialUsageResponse,
} from '@ds-balance/shared';
export const defaultSettings: AppSettings = { syncIntervalMinutes: 15, retentionDays: 365 };
const username = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[a-zA-Z0-9_.@-]+$/, '用户名仅支持字母、数字、下划线、点、@ 和连字符');
const password = z.string().min(10, '密码至少 10 位').max(128);
const displayName = z.string().trim().min(1).max(80);
const userInput = z.object({ username, password, displayName });
const date = z.string().refine(validDate, '日期无效');
const apiKey = z.string().trim().min(10).max(512);
const accountInput = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().max(254).optional(),
  apiKey: apiKey.optional(),
  userToken: z.string().trim().max(16384).optional(),
  currency: z.enum(['CNY', 'USD']).optional(),
  trackingFrom: date.optional(),
});
const budget = z.number().finite().min(0).max(1_000_000_000);
const keyInput = z.object({
  accountId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  officialKeyName: z.string().trim().min(1).max(128),
  apiKey: apiKey.optional(),
  ownerId: z.string().nullable().optional(),
  budget,
  alertThreshold: budget.optional(),
  enabled: z.boolean().optional(),
  budgetNote: z.string().trim().max(200).optional(),
  // Full key bound by fingerprint, so it never has to leave the admin's browser.
  apiKeyHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  apiKeyMask: z
    .string()
    .regex(/^.{6}\*{4}.{4}$/, '完整 Key 的掩码格式不正确')
    .optional(),
});
/** The fingerprint and display mask to store for a key, from a full key or from a browser-made fingerprint. */
function boundKey(input: {
  apiKey?: string;
  apiKeyHash?: string;
  apiKeyMask?: string;
}): { hash: string; masked: string; official: string } | null {
  if (input.apiKey)
    return {
      hash: fingerprint(input.apiKey),
      masked: maskKey(input.apiKey),
      official: officialMask(input.apiKey),
    };
  if (!input.apiKeyHash && !input.apiKeyMask) return null;
  if (!input.apiKeyHash || !input.apiKeyMask) throw new AppError(400, '绑定完整 Key 需要同时提供指纹和掩码');
  const m = input.apiKeyMask;
  return { hash: input.apiKeyHash, masked: `${m.slice(0, 3)}••••••${m.slice(-4)}`, official: m };
}
/** Appends to a key's budget history when its budget or alert threshold changed (or it was created). */
function recordBudgetChange(
  keyId: string,
  actor: string,
  before: { budget: number; threshold: number } | null,
  after: { budget: number; threshold: number },
  note = '',
): void {
  if (before && before.budget === after.budget && before.threshold === after.threshold) return;
  db.prepare('INSERT INTO budget_changes VALUES (?,?,?,?,?,?,?,?,?)').run(
    randomUUID(),
    keyId,
    actor,
    before?.budget ?? null,
    after.budget,
    before?.threshold ?? null,
    after.threshold,
    note,
    new Date().toISOString(),
  );
}
function verifyOwner(id: string | null | undefined): void {
  if (id && !db.prepare('SELECT id FROM users WHERE id=?').get(id))
    throw new AppError(400, '指定的用户不存在');
}
/** Refuses a full key that cannot be the official key it is bound to (its redacted form differs). */
function verifyFullKey(maskedKey: string, bound: { official: string } | null): void {
  if (bound && OFFICIAL_MASK.test(maskedKey) && bound.official !== maskedKey)
    throw new AppError(400, `完整 Key 与官方显示的 ${maskedKey} 对不上，请确认粘贴的是这个 Key`);
}
/**
 * The browser extension calls the admin API from its own origin with a bearer token and no cookies.
 * Answer CORS for extension origins only; what a token may do is limited in loadAccessToken.
 */
function extensionCors(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const origin = req.get('origin');
  if (origin && /^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(origin)) {
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, PATCH',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    });
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  }
  next();
}
function verifyTrackingFrom(value: string): void {
  if (value > dateInZone() || value < addDays(dateInZone(), -365))
    throw new AppError(400, '记账起始日需在最近 365 天内');
}
export function createApp() {
  const app = express();
  useSecurityHeaders(app);
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  app.get('/health', (_req, res) => res.json({ ok: true }));
  // User portal: no login, no session; must stay ahead of the session/CSRF middleware below.
  app.use('/api/portal', portalRouter());
  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(
    rateLimit({
      windowMs: 60000,
      limit: 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: '请求过于频繁，请稍后重试' },
    }),
  );
  api.use(loadAccessToken, loadSession, protectMutation);
  const loginLimiter = rateLimit({
    windowMs: 15 * 60000,
    limit: 20,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: '登录失败次数过多，请 15 分钟后重试' },
  });
  api.get('/setup', (_req, res) =>
    res.json({ needsSetup: !db.prepare("SELECT id FROM users WHERE role='admin'").get(), demo: config.demo }),
  );
  api.post('/setup', loginLimiter, (req, res) => {
    const input = userInput.parse(req.body);
    const user = transaction(() => {
      if (db.prepare("SELECT id FROM users WHERE role='admin'").get())
        throw new AppError(409, '管理员已初始化，请登录');
      return createAdmin(input.username, input.password, input.displayName);
    });
    audit(user.username, 'setup', '初始化管理员');
    res.status(201).json(issueSession(user, res));
  });
  api.post('/auth/login', loginLimiter, (req, res) => {
    const input = z
      .object({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) })
      .parse(req.body);
    const user = db.prepare('SELECT * FROM users WHERE username=?').get(input.username) as unknown as
      UserRow | undefined;
    // Perform scrypt even when the username does not exist.
    const valid = verifyPassword(
      input.password,
      // Owners have no password hash; compare against a dummy so timing does not reveal them.
      user?.password_hash || '00000000000000000000000000000000:' + '0'.repeat(128),
    );
    if (!user || !valid) throw new AppError(401, '用户名或密码错误');
    if (user.role !== 'admin')
      throw new AppError(
        403,
        '管理端仅限管理员登录。查询 Key 用量请使用用户端，填写 API Key 即可，无需账号。',
      );
    audit(user.username, 'login', '登录成功');
    res.json(issueSession(user, res));
  });
  api.use(requireAuth);
  api.get('/auth/me', (req, res) =>
    res.json({ user: publicUser(req.currentUser!), csrfToken: req.csrfToken }),
  );
  api.post('/auth/logout', (req, res) => {
    if (req.cookies.ds_session)
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(fingerprint(req.cookies.ds_session));
    res.clearCookie('ds_session', {
      path: '/',
      secure: config.secureCookie,
      sameSite: 'lax',
      httpOnly: true,
    });
    res.json({ ok: true });
  });
  // Everything below is the admin app.
  api.use(requireAdmin);
  api.get('/usage', (req, res) => {
    const query = z
      .object({
        from: date.optional(),
        to: date.optional(),
        keyId: z.string().optional(),
        currency: z.enum(['CNY', 'USD']).optional(),
      })
      .parse(req.query);
    res.json(
      usageForKeys(
        keyRows(),
        query.from || addDays(dateInZone(), -29),
        query.to || dateInZone(),
        query.keyId,
        query.currency,
      ),
    );
  });
  // Earliest ledger day among all keys; drives the 「全部」 time range.
  function firstUsageDate(keyIds: string[]): string | null {
    if (!keyIds.length) return null;
    const row = db
      .prepare(
        `SELECT MIN(date) AS first FROM usage_daily WHERE key_id IN (${keyIds.map(() => '?').join(',')})`,
      )
      .get(...keyIds) as { first: string | null };
    return row.first;
  }
  api.get('/dashboard', (req, res) => {
    const query = z
      .object({ days: z.coerce.number().int().min(1).max(366).default(7), keyId: z.string().optional() })
      .parse(req.query);
    const accounts = (
      db.prepare('SELECT * FROM accounts ORDER BY created_at DESC').all() as unknown as AccountRow[]
    ).map(publicAccount);
    const keys = publicKeys(keyRows());
    const syncs = keys
      .map((k) => k.lastSyncAt)
      .filter((s): s is string => !!s)
      .sort();
    res.json({
      accounts,
      keys,
      usage: usageForKeys(keyRows(), addDays(dateInZone(), 1 - query.days), dateInZone(), query.keyId),
      usersCount: (
        db.prepare("SELECT COUNT(*) count FROM users WHERE role='user'").get() as { count: number }
      ).count,
      lastSyncAt: syncs[0] || null,
      firstUsageDate: firstUsageDate(keys.map((k) => k.id)),
    });
  });
  api.use('/admin', requireAdmin);
  api.get('/admin/accounts', (_req, res) =>
    res.json(
      (db.prepare('SELECT * FROM accounts ORDER BY created_at DESC').all() as unknown as AccountRow[]).map(
        publicAccount,
      ),
    ),
  );
  api.post('/admin/accounts/login', loginLimiter, async (req, res) => {
    const input = z
      .object({
        email: z.string().min(1).max(254),
        password: z.string().min(1).max(4096),
        areaCode: z.string().max(8).optional(),
      })
      .parse(req.body);
    try {
      res.json(await loginOfficial(input));
    } catch (error) {
      throw new AppError(502, error instanceof Error ? error.message : '官方登录失败，请手动填写 userToken');
    }
  });
  // Browser-assisted login: a visible Chrome window on the server machine; the admin signs in by hand.
  api.get('/admin/accounts/browser-login', (_req, res) => {
    const reason = browserLoginUnavailableReason();
    res.json({ available: !reason, reason });
  });
  api.post('/admin/accounts/browser-login', async (req, res) => {
    let started: { id: string };
    try {
      started = await startBrowserLogin();
    } catch (error) {
      throw new AppError(409, error instanceof Error ? error.message : '浏览器登录无法启动');
    }
    audit(req.currentUser!.username, 'browser_login', '弹出浏览器登录官方账号');
    res.status(201).json(started);
  });
  api.get('/admin/accounts/browser-login/:id', (req, res) => {
    const status = browserLoginStatus(req.params.id as string);
    if (!status) throw new AppError(404, '浏览器登录会话不存在或已过期，请重新发起');
    res.set('Cache-Control', 'no-store').json(status);
  });
  api.delete('/admin/accounts/browser-login/:id', (req, res) => {
    res.json({ ok: cancelBrowserLogin(req.params.id as string) });
  });
  function keptApiKey(account: AccountRow, replacingToken: boolean): { encrypted: string; masked: string } {
    // A value that is not an sk- key was usually the login password typed into the wrong field.
    if (replacingToken && !decrypt(account.api_key).startsWith('sk-'))
      return { encrypted: '', masked: '用户 Token 接入' };
    return { encrypted: account.api_key, masked: account.masked_key };
  }
  api.post('/admin/accounts', (req, res) => {
    const input = accountInput.parse(req.body),
      id = randomUUID(),
      trackingFrom = input.trackingFrom || dateInZone();
    const apiKey = input.apiKey && (!input.userToken || input.apiKey.startsWith('sk-')) ? input.apiKey : '';
    if (!apiKey && !input.userToken) throw new AppError(400, '请填写官方密码登录，或填写 sk- 开头的 API Key');
    verifyTrackingFrom(trackingFrom);
    db.prepare(
      `INSERT INTO accounts (id,name,email,api_key,user_token,masked_key,tracking_from,currency,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      input.name,
      input.email || '',
      encrypt(apiKey),
      encrypt(input.userToken || ''),
      apiKey ? maskKey(apiKey) : '用户 Token 接入',
      trackingFrom,
      input.currency ?? 'CNY',
      new Date().toISOString(),
    );
    audit(req.currentUser!.username, 'create_account', input.name);
    res.status(201).json(publicAccount(getAccount(id)));
  });
  api.patch('/admin/accounts/:id', (req, res) => {
    const account = getAccount(req.params.id as string);
    if (isSyncing(account.id)) throw new AppError(409, '请等待账号同步结束后修改');
    const input = accountInput.partial().parse(req.body);
    if (input.trackingFrom) verifyTrackingFrom(input.trackingFrom);
    if (
      input.currency &&
      input.currency !== account.currency &&
      db.prepare('SELECT id FROM api_keys WHERE account_id=?').get(account.id)
    )
      throw new AppError(409, '账号下已有 key，无法修改币种');
    const kept = keptApiKey(account, Boolean(input.userToken) && !input.apiKey);
    transaction(() => {
      db.prepare(
        'UPDATE accounts SET name=?,email=?,api_key=?,user_token=?,masked_key=?,tracking_from=?,currency=? WHERE id=?',
      ).run(
        input.name ?? account.name,
        input.email ?? account.email,
        input.apiKey ? encrypt(input.apiKey) : kept.encrypted,
        input.userToken ? encrypt(input.userToken) : account.user_token,
        input.apiKey ? maskKey(input.apiKey) : kept.masked,
        input.trackingFrom ?? account.tracking_from,
        input.currency ?? account.currency,
        account.id,
      );
      if (input.trackingFrom && input.trackingFrom !== account.tracking_from) {
        db.prepare('UPDATE api_keys SET last_sync_at=NULL,last_alert_at=NULL WHERE account_id=?').run(
          account.id,
        );
        db.prepare(
          'DELETE FROM usage_daily WHERE key_id IN (SELECT id FROM api_keys WHERE account_id=?) AND date<?',
        ).run(account.id, input.trackingFrom);
        db.prepare(
          'DELETE FROM usage_model_daily WHERE key_id IN (SELECT id FROM api_keys WHERE account_id=?) AND date<?',
        ).run(account.id, input.trackingFrom);
      }
    });
    audit(req.currentUser!.username, 'update_account', account.name);
    res.json(publicAccount(getAccount(account.id)));
  });
  api.delete('/admin/accounts/:id', (req, res) => {
    const account = getAccount(req.params.id as string);
    if (isSyncing(account.id)) throw new AppError(409, '账号正在同步');
    if (db.prepare('SELECT id FROM api_keys WHERE account_id=?').get(account.id))
      throw new AppError(409, '请先删除该账号下的 API key');
    db.prepare('DELETE FROM accounts WHERE id=?').run(account.id);
    audit(req.currentUser!.username, 'delete_account', account.name);
    res.json({ ok: true });
  });
  api.get('/admin/accounts/:id/official-keys', async (req, res) => {
    const account = getAccount(req.params.id as string);
    try {
      res.json(await fetchOfficialKeys(credentials(account)));
    } catch (error) {
      throw new AppError(502, error instanceof Error ? error.message : '官方密钥列表读取失败');
    }
  });
  api.get('/admin/accounts/:id/official-usage', async (req, res) => {
    const account = getAccount(req.params.id as string);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }).parse(req.query);
    const creds = credentials(account);
    if (!creds.userToken) throw new AppError(400, '该账号还没有官方登录 Token，请先编辑接入并完成浏览器登录');
    const to = dateInZone(),
      from = addDays(to, -(days - 1));
    let keys: OfficialKey[], usage: Awaited<ReturnType<typeof fetchUsage>>;
    try {
      [keys, usage] = await Promise.all([fetchOfficialKeys(creds), fetchUsage(creds, from, to)]);
    } catch (error) {
      throw new AppError(502, error instanceof Error ? error.message : '官方用量读取失败');
    }
    const registered = new Set(
      (
        db.prepare('SELECT official_key_name FROM api_keys WHERE account_id=?').all(account.id) as {
          official_key_name: string;
        }[]
      ).map((row) => row.official_key_name),
    );
    const rows = new Map<string, OfficialKeyUsage>();
    const row = (name: string, key?: OfficialKey): OfficialKeyUsage => {
      let item = rows.get(name);
      if (!item) {
        item = {
          id: key?.id ?? name,
          name,
          maskedKey: key?.maskedKey ?? '—',
          createdAt: key?.createdAt ?? null,
          lastUsedAt: key?.lastUsedAt ?? null,
          cost: 0,
          requests: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheHitTokens: 0,
          activeDays: 0,
          exists: Boolean(key),
          registered: registered.has(name),
        };
        rows.set(name, item);
      }
      return item;
    };
    for (const key of keys) row(key.name, key);
    for (const record of usage) {
      const item = row(record.officialKeyName);
      item.cost += record.cost;
      item.requests += record.requests;
      item.inputTokens += record.inputTokens;
      item.outputTokens += record.outputTokens;
      item.cacheHitTokens += record.cacheHitTokens;
      if (record.cost > 0 || record.requests > 0) item.activeDays++;
    }
    const list = [...rows.values()].sort(
      (a, b) => Number(b.exists) - Number(a.exists) || b.cost - a.cost || a.name.localeCompare(b.name),
    );
    for (const item of list) if (item.name === DELETED_KEY_NAME) item.exists = false;
    const response: OfficialUsageResponse = {
      accountId: account.id,
      currency: usage[0]?.currency ?? account.currency,
      from,
      to,
      totalCost: list.reduce((sum, item) => sum + item.cost, 0),
      keys: list,
    };
    res.set('Cache-Control', 'no-store').json(response);
  });
  api.post('/admin/accounts/:id/sync', async (req, res) => {
    const result = await syncAccount(req.params.id as string);
    await checkAdminAlerts();
    audit(req.currentUser!.username, 'sync_account', result.message);
    res.json(result);
  });
  api.post('/admin/sync', async (req, res) => {
    const result = await syncAll();
    await checkAdminAlerts();
    res.json(result);
  });
  api.get('/admin/keys', (_req, res) => res.json(publicKeys(keyRows())));
  // ---- browser extension ----
  api.get('/admin/access-tokens', (req, res) => {
    const rows = db
      .prepare(
        'SELECT id,name,created_at,last_used_at FROM access_tokens WHERE user_id=? ORDER BY created_at DESC',
      )
      .all(req.currentUser!.id) as {
      id: string;
      name: string;
      created_at: string;
      last_used_at: string | null;
    }[];
    res.json(
      rows.map((row): AccessToken => ({
        id: row.id,
        name: row.name,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
      })),
    );
  });
  api.post('/admin/access-tokens', (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(req.body);
    const count = (
      db.prepare('SELECT COUNT(*) AS n FROM access_tokens WHERE user_id=?').get(req.currentUser!.id) as {
        n: number;
      }
    ).n;
    if (count >= 20) throw new AppError(409, '最多保留 20 个插件令牌，请先撤销不用的');
    const token = ACCESS_TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const created: AccessTokenCreated = {
      id: randomUUID(),
      name,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      token,
    };
    db.prepare('INSERT INTO access_tokens VALUES (?,?,?,?,?,?)').run(
      created.id,
      name,
      fingerprint(token),
      req.currentUser!.id,
      created.createdAt,
      null,
    );
    audit(req.currentUser!.username, 'create_access_token', name);
    res.status(201).json(created);
  });
  api.delete('/admin/access-tokens/:id', (req, res) => {
    const row = db
      .prepare('SELECT name FROM access_tokens WHERE id=? AND user_id=?')
      .get(req.params.id as string, req.currentUser!.id) as { name: string } | undefined;
    if (!row) throw new AppError(404, '令牌不存在');
    db.prepare('DELETE FROM access_tokens WHERE id=?').run(req.params.id as string);
    audit(req.currentUser!.username, 'revoke_access_token', row.name);
    res.json({ ok: true });
  });
  // The extension asks which build is current, to offer an update; read per request so a deploy shows at once.
  api.get('/admin/ext/version', (_req, res) => {
    try {
      const info = JSON.parse(
        readFileSync(path.join(config.webDist, 'downloads', 'ds-balance-extension.json'), 'utf8'),
      ) as ExtensionVersion;
      res.json({
        version: String(info.version),
        build: String(info.build),
        ...(Number.isSafeInteger(info.size) && /^[0-9a-f]{64}$/.test(String(info.sha256))
          ? { size: info.size, sha256: String(info.sha256) }
          : {}),
      } satisfies ExtensionVersion);
    } catch {
      throw new AppError(404, '服务端没有可下载的插件，请检查构建');
    }
  });
  // The zip itself, for the extension's one-click update (static downloads carry no CORS for it).
  api.get('/admin/ext/package', (_req, res) => {
    const file = path.join(config.webDist, 'downloads', 'ds-balance-extension.zip');
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
    } catch {
      throw new AppError(404, '服务端没有可下载的插件，请检查构建');
    }
    res.set({ 'Content-Type': 'application/zip', 'Cache-Control': 'no-store' }).send(bytes);
  });
  api.post('/admin/ext/context', (req, res) => {
    const input = z
      .object({
        tokenHash: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
        officialKeyNames: z.array(z.string().max(256)).max(500).optional(),
        accountId: z.string().max(64).optional(),
      })
      .parse(req.body ?? {});
    const accounts = db
      .prepare('SELECT * FROM accounts ORDER BY created_at')
      .all() as unknown as AccountRow[];
    const rows = keyRows();
    let matched: AccountRow | undefined;
    let matchedBy: ExtensionContext['matchedBy'] = null;
    if (input.tokenHash) {
      matched = accounts.find((account) => {
        try {
          const token = decrypt(account.user_token);
          return !!token && fingerprint(token) === input.tokenHash;
        } catch {
          return false;
        }
      });
      if (matched) matchedBy = 'token';
    }
    if (!matched && input.officialKeyNames?.length) {
      // The account whose ledger shares the most official key names; a tie stays unmatched.
      const names = new Set(input.officialKeyNames);
      const scores = accounts
        .map((account) => ({
          account,
          score: rows.filter((k) => k.account_id === account.id && names.has(k.official_key_name)).length,
        }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);
      if (scores.length && (scores.length === 1 || scores[0]!.score > scores[1]!.score)) {
        matched = scores[0]!.account;
        matchedBy = 'keys';
      }
    }
    if (!matched && input.accountId) {
      matched = accounts.find((account) => account.id === input.accountId);
      if (matched) matchedBy = 'manual';
    }
    if (!matched && accounts.length === 1) {
      matched = accounts[0];
      matchedBy = 'only';
    }
    const context: ExtensionContext = {
      user: { displayName: req.currentUser!.display_name },
      accounts: accounts.map(publicAccount),
      matchedAccountId: matched?.id ?? null,
      matchedBy,
      keys: matched ? publicKeys(rows.filter((k) => k.account_id === matched.id)) : [],
      owners: (
        db.prepare("SELECT id,display_name FROM users WHERE role='user' ORDER BY display_name").all() as {
          id: string;
          display_name: string;
        }[]
      ).map((u) => ({ id: u.id, displayName: u.display_name })),
    };
    res.json(context);
  });
  // The extension renamed the key on DeepSeek: follow the new name, keeping the ledger (same official key;
  // the usage API reports its whole history under the current name).
  api.post('/admin/ext/keys/:id/official-name', (req, res) => {
    const key = getKey(req.params.id as string);
    const { officialKeyName } = z
      .object({ officialKeyName: z.string().trim().min(1).max(128) })
      .parse(req.body);
    if (isSyncing(key.account_id)) throw new AppError(409, '该账号正在同步，请稍后再试');
    if (officialKeyName !== key.official_key_name) {
      const clash = db
        .prepare('SELECT name FROM api_keys WHERE account_id=? AND official_key_name=? AND id<>?')
        .get(key.account_id, officialKeyName, key.id) as { name: string } | undefined;
      if (clash)
        throw new AppError(409, `同一账号下的「${clash.name}」已经使用官方名称「${officialKeyName}」`);
      db.prepare('UPDATE api_keys SET official_key_name=? WHERE id=?').run(officialKeyName, key.id);
      audit(
        req.currentUser!.username,
        'rename_official_key',
        `${key.name}：官方名称 ${key.official_key_name} → ${officialKeyName}`,
      );
    }
    res.json(publicKeys([getKey(key.id)])[0]);
  });
  // 「全部」 on the official usage page (which stops at 31 days): the account's whole ledger, last 366 days at
  // most; keyIds narrows it to the keys picked in the page's own API Key filter.
  api.post('/admin/ext/accounts/:id/usage', (req, res) => {
    const account = getAccount(req.params.id as string);
    const input = z
      .object({
        keyId: z.string().max(64).optional(),
        keyIds: z.array(z.string().max(64)).max(500).optional(),
      })
      .parse(req.body ?? {});
    const wanted = input.keyIds ?? (input.keyId ? [input.keyId] : []);
    const all = keyRows().filter((k) => k.account_id === account.id);
    const rows = wanted.length ? all.filter((k) => wanted.includes(k.id)) : all;
    if (wanted.length && rows.length !== new Set(wanted).size) throw new AppError(404, 'API key 不存在');
    const first = firstUsageDate(rows.map((k) => k.id));
    const today = dateInZone();
    const earliest = addDays(today, -365);
    const result: ExtensionUsage = first
      ? {
          firstDate: first,
          truncated: first < earliest,
          usage: usageForKeys(rows, first < earliest ? earliest : first, today),
        }
      : { firstDate: null, truncated: false, usage: null };
    res.json(result);
  });
  api.post('/admin/ext/accounts/:id/token', async (req, res) => {
    const account = getAccount(req.params.id as string);
    if (isSyncing(account.id)) throw new AppError(409, '该账号正在同步，请稍后再试');
    const { userToken } = z.object({ userToken: z.string().max(16384) }).parse(req.body);
    const token = normalizeUserToken(userToken);
    if (!token) throw new AppError(400, '没有读到有效的官方登录 Token，请先在官网登录');
    if (config.demo) throw new AppError(400, '演示模式不连接 DeepSeek，也不会保存官方 Token');
    let official: OfficialKey[];
    try {
      // Reading the key list proves the token works and shows which official account it belongs to.
      official = await fetchOfficialKeys({ userToken: token });
    } catch (error) {
      throw new AppError(
        400,
        `DeepSeek 没有接受这个登录：${error instanceof Error ? error.message : '验证失败'}`,
      );
    }
    const ledger = keyRows()
      .filter((k) => k.account_id === account.id)
      .map((k) => k.official_key_name);
    const names = new Set(official.map((k) => k.name));
    if (ledger.length && !ledger.some((name) => names.has(name)))
      throw new AppError(
        409,
        `当前登录的官方账号里没有「${account.name}」已登记的任何 Key，看起来不是同一个账号，已取消更新`,
      );
    const kept = keptApiKey(account, true);
    db.prepare('UPDATE accounts SET user_token=?,api_key=?,masked_key=? WHERE id=?').run(
      encrypt(token),
      kept.encrypted,
      kept.masked,
      account.id,
    );
    audit(req.currentUser!.username, 'update_account_token', `更新官方登录 Token：${account.name}`);
    const sync = await syncAccount(account.id);
    await checkAdminAlerts();
    const result: ExtensionTokenResult = { account: publicAccount(getAccount(account.id)), sync };
    res.json(result);
  });
  api.get('/admin/keys/:id/budget-history', (req, res) => {
    const key = getKey(req.params.id as string);
    const rows = db
      .prepare('SELECT * FROM budget_changes WHERE key_id=? ORDER BY created_at DESC LIMIT 200')
      .all(key.id) as {
      id: string;
      actor: string;
      old_budget: number | null;
      new_budget: number;
      old_threshold: number | null;
      new_threshold: number;
      note: string;
      created_at: string;
    }[];
    const history: BudgetChange[] = rows.map((row) => ({
      id: row.id,
      actor: row.actor,
      oldBudget: row.old_budget === null ? null : amount(row.old_budget),
      newBudget: amount(row.new_budget),
      oldThreshold: row.old_threshold === null ? null : amount(row.old_threshold),
      newThreshold: amount(row.new_threshold),
      note: row.note,
      createdAt: row.created_at,
    }));
    res.json(history);
  });
  api.post('/admin/keys', (req, res) => {
    const input = keyInput.parse(req.body);
    getAccount(input.accountId);
    if (isSyncing(input.accountId)) throw new AppError(409, '请等待账号同步结束后添加 key');
    verifyOwner(input.ownerId);
    const id = randomUUID();
    const bound = boundKey(input);
    const limits = { budget: money(input.budget), threshold: money(input.alertThreshold ?? 10) };
    transaction(() => {
      db.prepare(
        `INSERT INTO api_keys (id,account_id,name,official_key_name,key_hash,masked_key,owner_id,budget,enabled,alert_threshold,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        input.accountId,
        input.name,
        input.officialKeyName,
        bound?.hash ?? null,
        bound?.masked ?? '未提供完整 key',
        input.ownerId || null,
        limits.budget,
        input.enabled === false ? 0 : 1,
        limits.threshold,
        new Date().toISOString(),
      );
      recordBudgetChange(id, req.currentUser!.username, null, limits, input.budgetNote);
    });
    audit(req.currentUser!.username, 'create_key', input.name);
    res.status(201).json(publicKeys([getKey(id)])[0]);
  });
  api.patch('/admin/keys/:id', (req, res) => {
    const key = getKey(req.params.id as string);
    if (isSyncing(key.account_id)) throw new AppError(409, '请等待账号同步结束后修改 key');
    const input = keyInput.partial().parse(req.body);
    verifyOwner(input.ownerId);
    const bound = boundKey(input);
    verifyFullKey(key.masked_key, bound);
    if (input.accountId && input.accountId !== key.account_id)
      throw new AppError(400, '请删除后重新创建以更换所属账号');
    if (
      input.officialKeyName &&
      input.officialKeyName !== key.official_key_name &&
      db.prepare('SELECT key_id FROM usage_daily WHERE key_id=? LIMIT 1').get(key.id)
    )
      throw new AppError(409, '该 key 已有消费账本，不能更改官方名称。请保留旧账本并为新名称另建记录');
    const limits = {
      budget: input.budget === undefined ? key.budget : money(input.budget),
      threshold: input.alertThreshold === undefined ? key.alert_threshold : money(input.alertThreshold),
    };
    transaction(() => {
      db.prepare(
        'UPDATE api_keys SET name=?,official_key_name=?,key_hash=?,masked_key=?,owner_id=?,budget=?,enabled=?,alert_threshold=?,last_alert_at=NULL WHERE id=?',
      ).run(
        input.name ?? key.name,
        input.officialKeyName ?? key.official_key_name,
        bound?.hash ?? key.key_hash,
        bound?.masked ?? key.masked_key,
        input.ownerId === undefined ? key.owner_id : input.ownerId,
        limits.budget,
        input.enabled === undefined ? key.enabled : Number(input.enabled),
        limits.threshold,
        key.id,
      );
      recordBudgetChange(
        key.id,
        req.currentUser!.username,
        { budget: key.budget, threshold: key.alert_threshold },
        limits,
        input.budgetNote,
      );
      if (input.officialKeyName && input.officialKeyName !== key.official_key_name) {
        db.prepare('DELETE FROM usage_daily WHERE key_id=?').run(key.id);
        db.prepare('DELETE FROM usage_model_daily WHERE key_id=?').run(key.id);
        db.prepare('UPDATE api_keys SET last_sync_at=NULL WHERE id=?').run(key.id);
      }
    });
    audit(req.currentUser!.username, 'update_key', key.name);
    res.json(publicKeys([getKey(key.id)])[0]);
  });
  api.delete('/admin/keys/:id', (req, res) => {
    const key = getKey(req.params.id as string);
    if (isSyncing(key.account_id)) throw new AppError(409, '请等待账号同步结束');
    db.prepare('DELETE FROM api_keys WHERE id=?').run(key.id);
    audit(req.currentUser!.username, 'delete_key', key.name);
    res.json({ ok: true });
  });
  api.get('/admin/users', (_req, res) =>
    res.json(
      (db.prepare('SELECT * FROM users ORDER BY created_at DESC').all() as unknown as UserRow[]).map(
        publicUser,
      ),
    ),
  );
  // Key owners: display names only, used to label who a key belongs to.
  api.post('/admin/users', (req, res) => {
    const input = z.object({ displayName }).parse(req.body);
    const user = createOwner(input.displayName);
    audit(req.currentUser!.username, 'create_owner', input.displayName);
    res.status(201).json(publicUser(user));
  });
  function getOwner(id: string): UserRow {
    const user = db.prepare("SELECT * FROM users WHERE id=? AND role='user'").get(id) as unknown as
      UserRow | undefined;
    if (!user) throw new AppError(404, '归属人不存在');
    return user;
  }
  api.patch('/admin/users/:id', (req, res) => {
    const input = z.object({ displayName }).parse(req.body);
    const user = getOwner(req.params.id as string);
    db.prepare('UPDATE users SET display_name=? WHERE id=?').run(input.displayName, user.id);
    audit(req.currentUser!.username, 'update_owner', `${user.display_name} → ${input.displayName}`);
    res.json(publicUser(getOwner(user.id)));
  });
  api.delete('/admin/users/:id', (req, res) => {
    const user = getOwner(req.params.id as string);
    transaction(() => {
      db.prepare('UPDATE api_keys SET owner_id=NULL WHERE owner_id=?').run(user.id);
      db.prepare('DELETE FROM users WHERE id=?').run(user.id);
    });
    audit(req.currentUser!.username, 'delete_owner', user.display_name);
    res.json({ ok: true });
  });
  api.get('/admin/notifications', (_req, res) => res.json(publicNotifications()));
  const feishuDomain = z.enum(['feishu', 'lark']);
  api.put('/admin/notifications', (req, res) => {
    const input = z
      .object({
        enabled: z.boolean(),
        domain: feishuDomain.optional(),
        appId: z.string().max(80).optional(),
        appSecret: z.string().max(256).optional(),
        chatId: z.string().max(80).optional(),
        chatName: z.string().max(200).optional(),
        dailyEnabled: z.boolean(),
        dailyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        timezone: z.string().max(80),
        anomalyEnabled: z.boolean().optional(),
        anomalyMultiplier: z.number().finite().min(1.5).max(100).optional(),
        anomalyMinCost: z.number().finite().min(0).max(1_000_000).optional(),
        authAlertEnabled: z.boolean().optional(),
      })
      .parse(req.body);
    res.json(updateNotifications(input));
    audit(req.currentUser!.username, 'update_notifications', '更新飞书应用与日报配置');
  });
  api.post('/admin/notifications/chats', async (req, res) => {
    const input = z
      .object({
        domain: feishuDomain.optional(),
        appId: z.string().max(80).optional(),
        appSecret: z.string().max(256).optional(),
      })
      .parse(req.body ?? {});
    res.json(await listFeishuChats(input));
  });
  api.post('/admin/notifications/test', async (_req, res) => {
    await sendTestNotification();
    res.json({ ok: true });
  });
  api.post('/admin/notifications/auth-sample', async (_req, res) => {
    await sendAuthAlertSample();
    res.json({ ok: true });
  });
  api.post('/admin/notifications/daily', async (_req, res) => {
    await sendDailyReport();
    res.json({ ok: true });
  });
  api.get('/admin/notifications/logs', (_req, res) =>
    res.json(
      db
        .prepare(
          'SELECT id,kind,status,message,created_at as createdAt FROM notification_logs ORDER BY created_at DESC LIMIT 100',
        )
        .all(),
    ),
  );
  api.get('/admin/settings', (_req, res) => res.json(getSetting('app', defaultSettings)));
  api.put('/admin/settings', (req, res) => {
    const input = z
      .object({
        syncIntervalMinutes: z.number().int().min(5).max(1440),
        retentionDays: z.number().int().min(30).max(3650),
      })
      .parse(req.body);
    setSetting('app', input);
    audit(req.currentUser!.username, 'update_settings', '更新同步周期和日志保留时间');
    res.json(input);
  });
  api.get('/admin/audit', (_req, res) =>
    res.json(
      db
        .prepare(
          'SELECT id,actor,action,detail,created_at as createdAt FROM audit_logs ORDER BY created_at DESC LIMIT 200',
        )
        .all(),
    ),
  );
  api.use((_req, _res, next) => next(new AppError(404, '接口不存在')));
  app.use('/api/admin', extensionCors);
  app.use('/api', api);
  // Admin app under /admin, user portal at the site root.
  serveSpa(app, config.webDist, '/admin');
  serveSpa(app, config.portalDist, '/');
  app.use(errorHandler);
  return app;
}
