/**
 * In-browser stand-in for the DS Balance server, used only by the static GitHub Pages demo.
 * It answers the same /api routes with generated sample data, so the real admin app and user portal
 * run unchanged. It is plugged into api.ts directly rather than by replacing window.fetch, which
 * browser extensions also patch. Nothing leaves the browser: no DeepSeek, no Feishu, no server.
 * Edits (keys, budgets, owners, settings…) are kept in localStorage so they carry across both apps.
 */
import { keyFingerprint, officialKeyMask } from '@ds-balance/shared';
import { setTransport } from '../src/api';
import type {
  AccessToken,
  Account,
  ApiKey,
  AuditEntry,
  BudgetChange,
  Dashboard,
  FeishuChat,
  KeyForecast,
  KeyInput,
  ModelUsageSummary,
  NotificationLog,
  NotificationSettings,
  OfficialKey,
  OfficialKeyUsage,
  PortalKey,
  PortalLookupRequest,
  PortalLookupResponse,
  PortalNotifier,
  PortalNotifierInput,
  PortalNotifierState,
  PoolInput,
  PoolRef,
  PreviousPeriod,
  QuotaPool,
  SessionResponse,
  SyncResult,
  UsagePoint,
  UsageResponse,
  User,
} from '@ds-balance/shared';

export const DEMO_KEYS = [0, 1, 2, 3].map((i) => `sk-demo-key-${i}-for-preview-only`);
const STATE_KEY = 'ds-balance.demo.state';
const STATE_VERSION = 2;
const ADMIN = { username: 'admin', password: 'DemoAdmin2026!' };

// ---------- dates ----------
function today(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  return ['year', 'month', 'day'].map((type) => parts.find((p) => p.type === type)!.value).join('-');
}
const addDays = (day: string, days: number) =>
  new Date(Date.parse(day + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const isoAgo = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// ---------- state ----------
interface AccountRow {
  id: string;
  name: string;
  email: string;
  currency: 'CNY' | 'USD';
  balance: number | null;
  grantedBalance: number | null;
  toppedUpBalance: number | null;
  /** Days before today that accounting starts. */
  trackingDays: number;
  hasUserToken: boolean;
  lastSyncAt: string | null;
  syncStatus: Account['syncStatus'];
  syncError: string | null;
  syncErrorKind: Account['syncErrorKind'];
  createdAt: string;
}
interface KeyRow {
  id: string;
  accountId: string;
  name: string;
  officialKeyName: string;
  keyHash: string | null;
  maskedKey: string;
  ownerId: string | null;
  /** The pool the key draws on; its own budget and threshold rest meanwhile. */
  poolId: string | null;
  budget: number;
  alertThreshold: number;
  enabled: boolean;
  /** Which generated usage curve this key has; null = no usage yet (registered in the demo). */
  seed: number | null;
  lastSyncAt: string | null;
  createdAt: string;
}
interface BudgetRow extends BudgetChange {
  keyId: string;
}
interface PoolRow {
  id: string;
  ownerId: string;
  name: string;
  currency: string;
  budget: number;
  alertThreshold: number;
  createdAt: string;
}
interface PoolChangeRow extends BudgetChange {
  poolId: string;
  keyId: string | null;
}
interface State {
  version: number;
  loggedIn: boolean;
  users: User[];
  accounts: AccountRow[];
  keys: KeyRow[];
  budgets: BudgetRow[];
  pools: PoolRow[];
  poolChanges: PoolChangeRow[];
  notifications: NotificationSettings;
  logs: NotificationLog[];
  audit: AuditEntry[];
  settings: { syncIntervalMinutes: number; retentionDays: number };
  tokens: AccessToken[];
  notifiers: Record<string, PortalNotifier & { updatedAt: string }>;
}

function seed(): State {
  const admin: User = {
    id: uid(),
    username: 'admin',
    displayName: '管理员',
    role: 'admin',
    createdAt: isoAgo(60 * 24 * 62),
  };
  const owners: User[] = ['林合伙人', '设计团队', '海外业务组'].map((displayName, i) => ({
    id: uid(),
    username: `owner-${i}`,
    displayName,
    role: 'user',
    createdAt: isoAgo(60 * 24 * (61 - i)),
  }));
  const accounts: AccountRow[] = [
    {
      id: uid(),
      name: 'DeepSeek 主账号',
      email: 'team@example.com',
      currency: 'CNY',
      balance: 1280.85,
      grantedBalance: 100,
      toppedUpBalance: 1180.85,
      trackingDays: 59,
      hasUserToken: true,
      lastSyncAt: isoAgo(3),
      syncStatus: 'ok',
      syncError: null,
      syncErrorKind: null,
      createdAt: isoAgo(60 * 24 * 46),
    },
    {
      id: uid(),
      name: '研发专用账号',
      email: 'dev@example.com',
      currency: 'CNY',
      balance: 386.42,
      grantedBalance: 0,
      toppedUpBalance: 386.42,
      trackingDays: 59,
      hasUserToken: true,
      lastSyncAt: isoAgo(3),
      syncStatus: 'ok',
      syncError: null,
      syncErrorKind: null,
      createdAt: isoAgo(60 * 24 * 47),
    },
    {
      id: uid(),
      name: '海外项目账号',
      email: 'global@example.com',
      currency: 'USD',
      balance: 42.6,
      grantedBalance: 0,
      toppedUpBalance: 42.6,
      trackingDays: 44,
      hasUserToken: true,
      lastSyncAt: isoAgo(60 * 26),
      syncStatus: 'error',
      syncError: '官方登录 Token 已失效，请重新登录后更新 Token',
      syncErrorKind: 'auth',
      createdAt: isoAgo(60 * 24 * 48),
    },
  ];
  const [main, dev, global] = accounts as [AccountRow, AccountRow, AccountRow];
  const [partner, design, overseas] = owners as [User, User, User];
  const defs = [
    { name: '日常编程', account: main, owner: partner, budget: 300, threshold: 25 },
    { name: '产品实验', account: main, owner: partner, budget: 200, threshold: 25 },
    { name: '设计工作流', account: dev, owner: design, budget: 150, threshold: 25 },
    { name: '团队公共额度', account: dev, owner: null, budget: 100, threshold: 25 },
    { name: '海外客服机器人', account: global, owner: overseas, budget: 60, threshold: 10 },
  ];
  const keys: KeyRow[] = defs.map((def, i) => {
    const raw = DEMO_KEYS[i];
    return {
      id: uid(),
      accountId: def.account.id,
      name: def.name,
      officialKeyName: `demo-${i}`,
      keyHash: raw ? keyFingerprint(raw) : null,
      maskedKey: raw ? `sk-••••000${i}` : 'sk-abc1****9f2e',
      ownerId: def.owner?.id ?? null,
      poolId: null,
      budget: def.budget,
      alertThreshold: def.threshold,
      enabled: true,
      seed: i,
      lastSyncAt: def.account.lastSyncAt,
      // Lists are newest first; keep the seeded keys in this order.
      createdAt: isoAgo(60 * 24 * (40 + i)),
    };
  });
  const budgets: BudgetRow[] = keys.map((key, i) => ({
    id: uid(),
    keyId: key.id,
    actor: 'admin',
    oldBudget: null,
    newBudget: i === 0 ? 200 : key.budget,
    oldThreshold: null,
    newThreshold: key.alertThreshold,
    note: '登记 Key',
    createdAt: key.createdAt,
  }));
  budgets.push({
    id: uid(),
    keyId: keys[0]!.id,
    actor: 'admin',
    oldBudget: 200,
    newBudget: 300,
    oldThreshold: 25,
    newThreshold: 25,
    note: '本季度新增两个编程项目，预算上调',
    createdAt: isoAgo(60 * 24 * 20),
  });
  // 林合伙人's two keys share one pool; the others keep their own budgets.
  const sharedPool: PoolRow = {
    id: uid(),
    ownerId: partner.id,
    name: '合伙人共享',
    currency: 'CNY',
    budget: 500,
    alertThreshold: 50,
    createdAt: isoAgo(60 * 24 * 15),
  };
  const poolChanges: PoolChangeRow[] = [
    {
      id: uid(),
      poolId: sharedPool.id,
      keyId: null,
      actor: 'admin',
      oldBudget: null,
      newBudget: 500,
      oldThreshold: null,
      newThreshold: 50,
      note: '两个 Key 合并成一份预算',
      createdAt: sharedPool.createdAt,
    },
  ];
  for (const key of keys.slice(0, 2)) {
    key.poolId = sharedPool.id;
    poolChanges.push({
      id: uid(),
      poolId: sharedPool.id,
      keyId: key.id,
      actor: 'admin',
      oldBudget: 500,
      newBudget: 500,
      oldThreshold: 50,
      newThreshold: 50,
      note: '',
      createdAt: sharedPool.createdAt,
      membership: { action: 'join', poolName: sharedPool.name, keyName: key.name },
    });
  }
  const log = (kind: string, status: string, message: string, minutes: number): NotificationLog => ({
    id: uid(),
    kind,
    status,
    message,
    createdAt: isoAgo(minutes),
  });
  const audit = (actor: string, action: string, detail: string, minutes: number): AuditEntry => ({
    id: uid(),
    actor,
    action,
    detail,
    createdAt: isoAgo(minutes),
  });
  return {
    version: STATE_VERSION,
    loggedIn: true,
    users: [admin, ...owners],
    accounts,
    keys,
    budgets,
    pools: [sharedPool],
    poolChanges,
    notifications: {
      enabled: true,
      domain: 'feishu',
      appId: 'cli_a1b2c3d4e5f6a7b8',
      hasAppSecret: true,
      chatId: 'oc_3f9a2b7c1d4e5f60',
      chatName: '研发团队 · 预算通知',
      dailyEnabled: true,
      dailyTime: '09:30',
      timezone: 'Asia/Shanghai',
      anomalyEnabled: true,
      anomalyMultiplier: 3,
      anomalyMinCost: 5,
      authAlertEnabled: true,
      lastDailyDate: addDays(today(), -1),
      lastNotificationAt: isoAgo(60 * 3),
      lastError: null,
    },
    logs: [
      log('daily', 'sent', '昨日日报：5 个 Key 共消费 ¥12.48，请求 324 次', 60 * 3),
      log('sync', 'sent', '海外项目账号同步失败：官方登录 Token 已失效', 60 * 25),
      log('alert', 'sent', '团队公共额度 剩余预算低于 ¥25.00，已超出预算', 60 * 26),
      log('daily', 'sent', '昨日日报：5 个 Key 共消费 ¥13.02，请求 339 次', 60 * 27),
      log('anomaly', 'sent', '产品实验 今日消费达到近 7 天日均的 3.2 倍', 60 * 40),
      log('daily', 'sent', '昨日日报：5 个 Key 共消费 ¥11.87，请求 309 次', 60 * 51),
    ],
    audit: [
      audit('system', 'sync_account', '海外项目账号：官方登录 Token 已失效', 60 * 25),
      audit('admin', 'update_key', '日常编程', 60 * 24 * 20),
      audit('admin', 'update_notifications', '更新飞书应用与日报配置', 60 * 24 * 30),
      audit('admin', 'create_key', '海外客服机器人', 60 * 24 * 44),
      audit('admin', 'create_account', '海外项目账号', 60 * 24 * 45),
      audit('admin', 'create_key', '团队公共额度', 60 * 24 * 58),
      audit('admin', 'create_account', 'DeepSeek 主账号', 60 * 24 * 60),
      audit('system', 'demo_seed', '演示数据：不连接任何官方账号，通知仅在浏览器内模拟', 60 * 24 * 62),
    ],
    settings: { syncIntervalMinutes: 15, retentionDays: 365 },
    tokens: [{ id: uid(), name: '办公室 Chrome', createdAt: isoAgo(60 * 24 * 12), lastUsedAt: isoAgo(90) }],
    notifiers: {},
  };
}

let state: State = load();
function load(): State {
  try {
    const saved = JSON.parse(localStorage.getItem(STATE_KEY) || 'null') as State | null;
    if (saved?.version === STATE_VERSION) return saved;
  } catch {
    /* fall through to a fresh seed */
  }
  return seed();
}
function persist() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    /* storage blocked: edits last for this page only */
  }
}
export function resetDemo() {
  try {
    localStorage.removeItem(STATE_KEY);
  } catch {
    /* ignore */
  }
  state = seed();
}

// ---------- generated usage ----------
interface DayRecord {
  date: string;
  cost: number;
  input: number;
  output: number;
  cacheHit: number;
  requests: number;
  models: {
    model: string;
    cost: number;
    input: number;
    output: number;
    cacheHit: number;
    requests: number;
  }[];
}
const usageCache = new Map<string, DayRecord[]>();
/** 60 days of usage per seeded key, the same curve the server's DEMO_MODE generates, plus a model split. */
function records(key: KeyRow): DayRecord[] {
  if (key.seed === null) return [];
  const account = state.accounts.find((a) => a.id === key.accountId);
  const end = today();
  const cacheKey = `${key.seed}|${end}|${account?.trackingDays}`;
  const cached = usageCache.get(cacheKey);
  if (cached) return cached;
  const i = key.seed;
  const usd = account?.currency === 'USD';
  const list: DayRecord[] = [];
  for (let day = Math.min(59, account?.trackingDays ?? 59); day >= 0; day--) {
    const base =
      Math.max(0.12, Math.sin((day + i * 7) * 0.45) * 1.5 + 2.1 + i * 0.3) * (day === 0 ? 0.45 : 1);
    // A spike two days ago on 产品实验 so the anomaly alert in the logs has something to point at.
    const spike = i === 1 && day === 2 ? 3.2 : 1;
    const cost = r6(base * spike * (usd ? 0.14 : 1));
    const reasonerShare = 0.25 + 0.15 * Math.sin((day + i * 3) * 0.7) ** 2;
    const parts = [
      { model: 'deepseek-chat', share: 1 - reasonerShare, rate: 1 },
      { model: 'deepseek-reasoner', share: reasonerShare, rate: 0.55 },
    ];
    const scale = cost / (usd ? 0.14 : 1);
    const models = parts.map((p) => {
      const c = r6(cost * p.share);
      const s = scale * p.share;
      return {
        model: p.model,
        cost: c,
        input: Math.round(s * 190000 * p.rate),
        output: Math.round(s * 32000 * (p.model === 'deepseek-reasoner' ? 2.4 : 1)),
        cacheHit: Math.round(s * 85000 * p.rate),
        requests: Math.max(1, Math.round(s * 26 * p.rate)),
      };
    });
    list.push({
      date: addDays(end, -day),
      cost: r6(models.reduce((n, m) => n + m.cost, 0)),
      input: models.reduce((n, m) => n + m.input, 0),
      output: models.reduce((n, m) => n + m.output, 0),
      cacheHit: models.reduce((n, m) => n + m.cacheHit, 0),
      requests: models.reduce((n, m) => n + m.requests, 0),
      models,
    });
  }
  usageCache.set(cacheKey, list);
  return list;
}
const used = (key: KeyRow) => r6(records(key).reduce((n, r) => n + r.cost, 0));
const accountOf = (key: KeyRow) => state.accounts.find((a) => a.id === key.accountId)!;
const trackingFrom = (account: AccountRow) => addDays(today(), -account.trackingDays);

// ---------- public shapes ----------
function publicAccount(row: AccountRow): Account {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    trackingFrom: trackingFrom(row),
    currency: row.currency,
    balance: row.balance,
    grantedBalance: row.grantedBalance,
    toppedUpBalance: row.toppedUpBalance,
    hasUserToken: row.hasUserToken,
    maskedApiKey: 'sk-••••demo',
    lastSyncAt: row.lastSyncAt,
    syncStatus: row.syncStatus,
    syncError: row.syncError,
    syncErrorKind: row.syncErrorKind,
    createdAt: row.createdAt,
  };
}
/** Average daily spending over the last 7 complete days inside the key's accounting period. */
function pace(key: KeyRow): { average: number; days: number } {
  const end = today();
  const yesterday = addDays(end, -1);
  const windowStart = addDays(end, -7);
  const from = trackingFrom(accountOf(key));
  const start = from > windowStart ? from : windowStart;
  const days = start > yesterday ? 0 : daysBetween(start, yesterday) + 1;
  const sum = records(key)
    .filter((r) => r.date >= windowStart && r.date <= yesterday)
    .reduce((n, r) => n + r.cost, 0);
  return { average: days ? sum / days : 0, days };
}
function forecastOf(remaining: number, average: number, days: number): KeyForecast {
  const daysLeft = remaining <= 0 ? 0 : average > 0 ? Math.max(1, Math.floor(remaining / average)) : null;
  return {
    dailyAverage: r6(average),
    days,
    daysLeft,
    exhaustDate: daysLeft ? addDays(today(), daysLeft) : null,
  };
}
const poolKeys = (pool: PoolRow) => state.keys.filter((k) => k.poolId === pool.id);
const poolUsed = (pool: PoolRow) => r6(poolKeys(pool).reduce((n, k) => n + used(k), 0));
function poolForecast(pool: PoolRow): KeyForecast | null {
  if (pool.budget <= 0) return null;
  const paces = poolKeys(pool).map(pace);
  return forecastOf(
    pool.budget - poolUsed(pool),
    paces.reduce((n, p) => n + p.average, 0),
    Math.max(0, ...paces.map((p) => p.days)),
  );
}
const poolOf = (key: KeyRow) => (key.poolId ? state.pools.find((p) => p.id === key.poolId) : undefined);
function forecast(key: KeyRow): KeyForecast | null {
  const pool = poolOf(key);
  if (pool) return poolForecast(pool);
  if (key.budget <= 0) return null;
  const p = pace(key);
  return forecastOf(key.budget - used(key), p.average, p.days);
}
function poolRef(key: KeyRow): PoolRef | null {
  const pool = poolOf(key);
  return pool ? { id: pool.id, name: pool.name, keyCount: poolKeys(pool).length } : null;
}
function publicKey(key: KeyRow): ApiKey {
  const account = accountOf(key);
  const own = used(key);
  const pool = poolOf(key);
  const budget = pool ? pool.budget : key.budget;
  const spent = pool ? poolUsed(pool) : own;
  return {
    id: key.id,
    accountId: key.accountId,
    accountName: account.name,
    name: key.name,
    officialKeyName: key.officialKeyName,
    maskedKey: key.maskedKey,
    ownerId: key.ownerId,
    ownerName: state.users.find((u) => u.id === key.ownerId)?.displayName ?? null,
    budget,
    used: spent,
    remaining: r6(budget - spent),
    currency: account.currency,
    enabled: key.enabled,
    alertThreshold: pool ? pool.alertThreshold : key.alertThreshold,
    ownBudget: key.budget,
    ownAlertThreshold: key.alertThreshold,
    keyUsed: own,
    pool: poolRef(key),
    lastSyncAt: key.lastSyncAt,
    createdAt: key.createdAt,
    portalStatus: key.keyHash ? 'linked' : /^.{6}\*{4}.{4}$/.test(key.maskedKey) ? 'auto' : 'manual',
    forecast: forecast(key),
  };
}
function publicPool(pool: PoolRow): QuotaPool {
  const spent = poolUsed(pool);
  return {
    id: pool.id,
    ownerId: pool.ownerId,
    ownerName: state.users.find((u) => u.id === pool.ownerId)?.displayName ?? '',
    name: pool.name,
    currency: pool.currency,
    budget: pool.budget,
    used: spent,
    remaining: r6(pool.budget - spent),
    alertThreshold: pool.alertThreshold,
    keys: poolKeys(pool).map((k) => ({ id: k.id, name: k.name, maskedKey: k.maskedKey, used: used(k) })),
    forecast: poolForecast(pool),
    createdAt: pool.createdAt,
  };
}
const sortedKeys = () => [...state.keys].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
function portalKey(key: KeyRow): PortalKey {
  const p = publicKey(key);
  return {
    id: p.id,
    name: p.name,
    maskedKey: p.maskedKey,
    budget: p.budget,
    used: p.used,
    remaining: p.remaining,
    currency: p.currency,
    trackingFrom: trackingFrom(accountOf(key)),
    lastSyncAt: p.lastSyncAt,
    forecast: p.forecast,
    keyUsed: p.keyUsed,
    pool: p.pool,
  };
}

// ---------- usage aggregation (mirrors apps/server/src/queries.ts) ----------
const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
function previousWindow(from: string, to: string) {
  const month = from.slice(0, 7);
  if (from.endsWith('-01') && to.slice(0, 7) === month) {
    const prior = shiftMonth(month, -1);
    const priorEnd = monthEnd(prior);
    if (to === monthEnd(month)) return { from: `${prior}-01`, to: priorEnd, label: '上月' };
    const sameDay = `${prior}-${to.slice(8)}`;
    return { from: `${prior}-01`, to: sameDay < priorEnd ? sameDay : priorEnd, label: '上月同期' };
  }
  const days = daysBetween(from, to) + 1;
  return {
    from: addDays(from, -days),
    to: addDays(from, -1),
    label: days === 1 ? '前一天' : `前 ${days} 天`,
  };
}
/** How a demo day spreads over its hours: quiet nights, a working-day hump, a late-evening tail. */
const HOUR_SHARES = (() => {
  const weights = Array.from({ length: 24 }, (_, h) =>
    h < 7
      ? h === 0
        ? 0.6
        : 0.05
      : h < 9
        ? 0.3
        : h < 12
          ? 1.1
          : h < 14
            ? 0.6
            : h < 22
              ? 1.4 + (h % 3) * 0.5
              : 0.8,
  );
  const total = weights.reduce((n, w) => n + w, 0);
  return weights.map((w) => w / total);
})();
function usageFor(
  visible: KeyRow[],
  from: string,
  to: string,
  keyId?: string,
  currency?: string,
): UsageResponse {
  if (from > to) throw new HttpError(400, '日期区间无效');
  const count = daysBetween(from, to) + 1;
  if (count > 366) throw new HttpError(400, '单次最多查询 366 天');
  const dates = Array.from({ length: count }, (_, i) => addDays(from, i));
  const keys = visible.filter(
    (k) => (!keyId || k.id === keyId) && (!currency || accountOf(k).currency === currency),
  );
  if (keyId && !keys.length) throw new HttpError(404, 'API key 不存在或无权访问');
  const currencies = new Set(keys.map((k) => accountOf(k).currency));
  const mixed = currencies.size > 1;
  const rows = keys.flatMap((key) =>
    records(key)
      .filter((r) => r.date >= from && r.date <= to)
      .map((r) => ({ ...r, key })),
  );
  const modelRows = rows.flatMap((r) => r.models.map((m) => ({ ...m, date: r.date })));
  const byKey = keys.map((key) => {
    const own = rows.filter((r) => r.key === key);
    return {
      keyId: key.id,
      name: key.name,
      currency: accountOf(key).currency,
      cost: r6(own.reduce((n, r) => n + r.cost, 0)),
      inputTokens: own.reduce((n, r) => n + r.input, 0),
      outputTokens: own.reduce((n, r) => n + r.output, 0),
      cacheHitTokens: own.reduce((n, r) => n + r.cacheHit, 0),
      requests: own.reduce((n, r) => n + r.requests, 0),
    };
  });
  const byCurrency = [...currencies].map((c) => ({
    currency: c,
    cost: r6(byKey.filter((k) => k.currency === c).reduce((n, k) => n + k.cost, 0)),
  }));
  const series: UsagePoint[] = dates.map((date) => {
    const day = rows.filter((r) => r.date === date);
    const dayModels = modelRows.filter((r) => r.date === date);
    return {
      date,
      cost: mixed ? 0 : r6(day.reduce((n, r) => n + r.cost, 0)),
      inputTokens: day.reduce((n, r) => n + r.input, 0),
      outputTokens: day.reduce((n, r) => n + r.output, 0),
      cacheHitTokens: day.reduce((n, r) => n + r.cacheHit, 0),
      requests: day.reduce((n, r) => n + r.requests, 0),
      byKey: day
        .map((r) => ({
          keyId: r.key.id,
          name: r.key.name,
          cost: mixed ? 0 : r.cost,
          requests: r.requests,
          tokens: r.input + r.output,
        }))
        .filter((k) => k.cost > 0 || k.requests > 0)
        .sort((a, b) => b.cost - a.cost || b.requests - a.requests),
      byModel: [...new Set(dayModels.map((m) => m.model))]
        .map((model) => {
          const own = dayModels.filter((m) => m.model === model);
          return {
            keyId: model,
            name: model,
            cost: mixed ? 0 : r6(own.reduce((n, m) => n + m.cost, 0)),
            requests: own.reduce((n, m) => n + m.requests, 0),
            tokens: own.reduce((n, m) => n + m.input + m.output, 0),
          };
        })
        .sort((a, b) => b.cost - a.cost || b.requests - a.requests),
    };
  });
  const models: ModelUsageSummary[] = [...new Set(modelRows.map((m) => m.model))]
    .map((model) => {
      const own = modelRows.filter((m) => m.model === model);
      const sum = (pick: (m: (typeof own)[number]) => number, list = own) =>
        list.reduce((n, m) => n + pick(m), 0);
      return {
        model,
        cost: mixed ? 0 : r6(sum((m) => m.cost)),
        requests: sum((m) => m.requests),
        inputTokens: sum((m) => m.input),
        outputTokens: sum((m) => m.output),
        cacheHitTokens: sum((m) => m.cacheHit),
        series: dates.map((date) => {
          const day = own.filter((m) => m.date === date);
          return {
            date,
            cost: mixed ? 0 : r6(sum((m) => m.cost, day)),
            requests: sum((m) => m.requests, day),
            cacheHitTokens: sum((m) => m.cacheHit, day),
            cacheMissTokens: sum((m) => m.input - m.cacheHit, day),
            outputTokens: sum((m) => m.output, day),
          };
        }),
      };
    })
    .sort((a, b) => b.cost - a.cost || b.requests - a.requests);
  const totals = series.reduce(
    (t, p) => ({
      cost: r6(t.cost + p.cost),
      inputTokens: t.inputTokens + p.inputTokens,
      outputTokens: t.outputTokens + p.outputTokens,
      cacheHitTokens: t.cacheHitTokens + p.cacheHitTokens,
      requests: t.requests + p.requests,
    }),
    { cost: 0, inputTokens: 0, outputTokens: 0, cacheHitTokens: 0, requests: 0 },
  );
  const window = previousWindow(from, to);
  const prior = keys.flatMap((key) =>
    records(key).filter((r) => r.date >= window.from && r.date <= window.to),
  );
  const previous: PreviousPeriod = {
    ...window,
    cost: mixed ? 0 : r6(prior.reduce((n, r) => n + r.cost, 0)),
    requests: prior.reduce((n, r) => n + r.requests, 0),
    tokens: prior.reduce((n, r) => n + r.input + r.output, 0),
    complete: keys.length > 0 && keys.every((key) => trackingFrom(accountOf(key)) <= window.from),
  };
  // One day: chart it by hour, like the server does once a sync has read that day's hourly split.
  const hourly = from === to && keys.length > 0;
  if (hourly) {
    const split = rows.flatMap((r) =>
      r.models.flatMap((m) =>
        HOUR_SHARES.map((share, hour) => ({
          key: r.key,
          model: m.model,
          hour,
          cost: r6(m.cost * share),
          input: Math.round(m.input * share),
          output: Math.round(m.output * share),
          cacheHit: Math.round(m.cacheHit * share),
          requests: Math.round(m.requests * share * 3),
        })),
      ),
    );
    const sum = (list: typeof split, pick: (m: (typeof split)[number]) => number) =>
      list.reduce((n, m) => n + pick(m), 0);
    const parts = (
      list: typeof split,
      id: (m: (typeof split)[number]) => string,
      name: (id: string) => string,
    ) =>
      [...new Set(list.map(id))]
        .map((group) => {
          const own = list.filter((m) => id(m) === group);
          return {
            keyId: group,
            name: name(group),
            cost: mixed ? 0 : r6(sum(own, (m) => m.cost)),
            requests: sum(own, (m) => m.requests),
            tokens: sum(own, (m) => m.input + m.output),
          };
        })
        .filter((k) => k.cost > 0 || k.requests > 0)
        .sort((a, b) => b.cost - a.cost || b.requests - a.requests);
    const names = new Map(keys.map((k) => [k.id, k.name]));
    series.splice(
      0,
      series.length,
      ...HOUR_SHARES.map((_, hour): UsagePoint => {
        const own = split.filter((m) => m.hour === hour);
        return {
          date: from,
          hour,
          cost: mixed ? 0 : r6(sum(own, (m) => m.cost)),
          inputTokens: sum(own, (m) => m.input),
          outputTokens: sum(own, (m) => m.output),
          cacheHitTokens: sum(own, (m) => m.cacheHit),
          requests: sum(own, (m) => m.requests),
          byKey: parts(
            own,
            (m) => m.key.id,
            (id) => names.get(id) ?? id,
          ),
          byModel: parts(
            own,
            (m) => m.model,
            (model) => model,
          ),
        };
      }),
    );
    for (const m of models)
      m.series = HOUR_SHARES.map((_, hour) => {
        const own = split.filter((x) => x.hour === hour && x.model === m.model);
        return {
          date: from,
          hour,
          cost: mixed ? 0 : r6(sum(own, (x) => x.cost)),
          requests: sum(own, (x) => x.requests),
          cacheHitTokens: sum(own, (x) => x.cacheHit),
          cacheMissTokens: sum(own, (x) => x.input - x.cacheHit),
          outputTokens: sum(own, (x) => x.output),
        };
      });
  }
  return {
    from,
    to,
    currency: mixed ? 'MIXED' : [...currencies][0] || currency || 'CNY',
    totals,
    ...(hourly ? { granularity: 'hour' as const } : {}),
    series,
    byKey,
    byCurrency,
    models,
    previous,
  };
}
function firstUsageDate(keys: KeyRow[]): string | null {
  const dates = keys
    .flatMap((k) =>
      records(k)
        .slice(0, 1)
        .map((r) => r.date),
    )
    .sort();
  return dates[0] ?? null;
}

// ---------- routing ----------
class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
type Body = Record<string, unknown>;
type Handler = (ctx: { params: string[]; query: URLSearchParams; body: Body }) => unknown;
const routes: [string, RegExp, Handler][] = [];
function route(method: string, pattern: string, handler: Handler) {
  routes.push([method, new RegExp('^' + pattern.replace(/:\w+/g, '([^/]+)') + '$'), handler]);
}
const audit = (action: string, detail: string, actor = 'admin') =>
  state.audit.unshift({ id: uid(), actor, action, detail, createdAt: new Date().toISOString() });
const getKey = (id: string) => {
  const key = state.keys.find((k) => k.id === id);
  if (!key) throw new HttpError(404, 'API key 不存在');
  return key;
};
const getAccount = (id: string) => {
  const account = state.accounts.find((a) => a.id === id);
  if (!account) throw new HttpError(404, 'DeepSeek 账号不存在');
  return account;
};
const session = (): SessionResponse => ({ user: state.users[0]!, csrfToken: 'demo' });
const requireLogin = () => {
  if (!state.loggedIn) throw new HttpError(401, '请先登录');
};
const offline = (what: string) =>
  new HttpError(400, `演示环境不会连接 ${what}。部署自己的 DS Balance 后即可使用此功能。`);

// auth
route('GET', '/setup', () => ({ needsSetup: false, demo: true }));
route('POST', '/setup', () => {
  throw new HttpError(409, '管理员已存在');
});
route('POST', '/auth/login', ({ body }) => {
  if (body.username !== ADMIN.username || body.password !== ADMIN.password)
    throw new HttpError(401, '用户名或密码错误');
  state.loggedIn = true;
  return session();
});
route('GET', '/auth/me', () => {
  requireLogin();
  return session();
});
route('POST', '/auth/logout', () => {
  state.loggedIn = false;
  return { ok: true };
});

// usage
route('GET', '/usage', ({ query }) => {
  requireLogin();
  const to = query.get('to') || today();
  return usageFor(
    sortedKeys(),
    query.get('from') || addDays(to, -29),
    to,
    query.get('keyId') || undefined,
    query.get('currency') || undefined,
  );
});
route('GET', '/dashboard', ({ query }) => {
  requireLogin();
  const days = Number(query.get('days') || 7);
  const keys = sortedKeys();
  const result: Dashboard = {
    accounts: [...state.accounts].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(publicAccount),
    keys: keys.map(publicKey),
    usage: usageFor(keys, addDays(today(), 1 - days), today(), query.get('keyId') || undefined),
    usersCount: state.users.filter((u) => u.role === 'user').length,
    lastSyncAt:
      keys
        .map((k) => k.lastSyncAt)
        .filter((s): s is string => !!s)
        .sort()[0] ?? null,
    firstUsageDate: firstUsageDate(keys),
  };
  return result;
});

// accounts
route('GET', '/admin/accounts', () =>
  [...state.accounts].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(publicAccount),
);
route('POST', '/admin/accounts/login', () => {
  throw offline('DeepSeek 官方');
});
route('GET', '/admin/accounts/browser-login', () => ({
  available: false,
  reason: '演示环境没有服务端浏览器，无法打开 DeepSeek 登录窗口',
}));
route('POST', '/admin/accounts/browser-login', () => {
  throw offline('DeepSeek 官方');
});
route('GET', '/admin/accounts/browser-login/:id', () => {
  throw new HttpError(404, '登录会话不存在');
});
route('DELETE', '/admin/accounts/browser-login/:id', () => ({ ok: true }));
route('POST', '/admin/accounts', ({ body }) => {
  const account: AccountRow = {
    id: uid(),
    name: String(body.name || '新账号'),
    email: String(body.email || ''),
    currency: body.currency === 'USD' ? 'USD' : 'CNY',
    balance: null,
    grantedBalance: null,
    toppedUpBalance: null,
    trackingDays: 0,
    hasUserToken: Boolean(body.userToken),
    lastSyncAt: null,
    syncStatus: 'never',
    syncError: null,
    syncErrorKind: null,
    createdAt: new Date().toISOString(),
  };
  state.accounts.push(account);
  audit('create_account', account.name);
  return publicAccount(account);
});
route('PATCH', '/admin/accounts/:id', ({ params, body }) => {
  const account = getAccount(params[0]!);
  if (typeof body.name === 'string') account.name = body.name;
  if (typeof body.email === 'string') account.email = body.email;
  if (typeof body.userToken === 'string' && body.userToken) account.hasUserToken = true;
  audit('update_account', account.name);
  return publicAccount(account);
});
route('DELETE', '/admin/accounts/:id', ({ params }) => {
  const account = getAccount(params[0]!);
  if (state.keys.some((k) => k.accountId === account.id))
    throw new HttpError(409, '请先删除该账号下的 API key');
  state.accounts = state.accounts.filter((a) => a !== account);
  audit('delete_account', account.name);
  return { ok: true };
});
function officialKeys(account: AccountRow): OfficialKey[] {
  const own = state.keys.filter((k) => k.accountId === account.id);
  const list: OfficialKey[] = own.map((k, i) => ({
    id: `official-${k.id}`,
    name: k.officialKeyName,
    maskedKey: `sk-${k.id.slice(0, 3)}****${(1000 + i * 37).toString().slice(-4)}`,
    createdAt: k.createdAt,
    lastUsedAt: k.seed === null ? null : isoAgo(30 + i * 7),
  }));
  if (account.trackingDays > 0)
    list.push({
      id: `official-unregistered-${account.id}`,
      name: '临时测试 Key',
      maskedKey: 'sk-7d1e****a90c',
      createdAt: isoAgo(60 * 24 * 6),
      lastUsedAt: isoAgo(60 * 5),
    });
  return list;
}
route('GET', '/admin/accounts/:id/official-keys', ({ params }) => officialKeys(getAccount(params[0]!)));
route('GET', '/admin/accounts/:id/official-usage', ({ params, query }) => {
  const account = getAccount(params[0]!);
  if (account.syncStatus === 'error') throw new HttpError(502, account.syncError || '官方用量读取失败');
  if (!account.hasUserToken)
    throw new HttpError(400, '该账号还没有官方登录 Token，请先编辑接入并完成浏览器登录');
  const days = Math.min(366, Math.max(1, Number(query.get('days') || 30)));
  const to = today(),
    from = addDays(to, 1 - days);
  const keys: OfficialKeyUsage[] = officialKeys(account).map((official) => {
    const key = state.keys.find((k) => k.accountId === account.id && k.officialKeyName === official.name);
    const recs = key
      ? records(key).filter((r) => r.date >= from && r.date <= to)
      : Array.from({ length: Math.min(days, 6) }, (_, i) => ({
          cost: 0.35 + i * 0.12,
          requests: 9 + i * 2,
          input: 60000 + i * 9000,
          output: 9000 + i * 1200,
          cacheHit: 21000 + i * 3000,
        }));
    return {
      ...official,
      cost: r6(recs.reduce((n, r) => n + r.cost, 0)),
      requests: recs.reduce((n, r) => n + r.requests, 0),
      inputTokens: recs.reduce((n, r) => n + r.input, 0),
      outputTokens: recs.reduce((n, r) => n + r.output, 0),
      cacheHitTokens: recs.reduce((n, r) => n + r.cacheHit, 0),
      activeDays: recs.filter((r) => r.cost > 0 || r.requests > 0).length,
      exists: true,
      registered: Boolean(key),
    };
  });
  keys.sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
  return {
    accountId: account.id,
    currency: account.currency,
    from,
    to,
    totalCost: r6(keys.reduce((n, k) => n + k.cost, 0)),
    keys,
  };
});
function sync(account: AccountRow): SyncResult {
  if (account.syncStatus === 'error')
    return {
      accountId: account.id,
      ok: false,
      message: `${account.name}：${account.syncError}`,
      records: 0,
      errorKind: account.syncErrorKind ?? 'other',
    };
  const now = new Date().toISOString();
  account.lastSyncAt = now;
  if (account.syncStatus === 'never') account.syncStatus = 'ok';
  const keys = state.keys.filter((k) => k.accountId === account.id);
  keys.forEach((k) => (k.lastSyncAt = now));
  return {
    accountId: account.id,
    ok: true,
    message: `${account.name}：已同步 ${keys.length} 个 Key（演示数据）`,
    records: keys.reduce((n, k) => n + records(k).length, 0),
  };
}
route('POST', '/admin/accounts/:id/sync', ({ params }) => {
  const result = sync(getAccount(params[0]!));
  audit('sync_account', result.message);
  return result;
});
route('POST', '/admin/sync', () => state.accounts.map(sync));

// keys
route('GET', '/admin/keys', () => sortedKeys().map(publicKey));
route('GET', '/admin/keys/:id/budget-history', ({ params }) => {
  const key = getKey(params[0]!);
  return [
    ...state.budgets.filter((b) => b.keyId === key.id).map(({ keyId: _keyId, ...change }) => change),
    ...state.poolChanges
      .filter((c) => c.keyId === key.id && c.membership)
      .map(({ poolId: _poolId, keyId: _keyId, ...change }) => change),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
});
// pools
function getPool(id: string): PoolRow {
  const pool = state.pools.find((p) => p.id === id);
  if (!pool) throw new HttpError(404, '额度池不存在');
  return pool;
}
function setKeyPool(key: KeyRow, poolId: string | null, note = '') {
  if (key.poolId === poolId) return;
  const record = (pool: PoolRow, action: 'join' | 'leave') =>
    state.poolChanges.push({
      id: uid(),
      poolId: pool.id,
      keyId: key.id,
      actor: 'admin',
      oldBudget: pool.budget,
      newBudget: pool.budget,
      oldThreshold: pool.alertThreshold,
      newThreshold: pool.alertThreshold,
      note,
      createdAt: new Date().toISOString(),
      membership: { action, poolName: pool.name, keyName: key.name },
    });
  const old = poolOf(key);
  if (old) record(old, 'leave');
  key.poolId = poolId;
  if (poolId) record(getPool(poolId), 'join');
}
function verifyPool(poolId: string, ownerId: string | null, currency: string) {
  const pool = getPool(poolId);
  if (pool.ownerId !== ownerId)
    throw new HttpError(400, `额度池「${pool.name}」属于其他归属人，Key 的归属人需相同`);
  if (pool.currency !== currency)
    throw new HttpError(400, `额度池「${pool.name}」按 ${pool.currency} 记账，与这个 Key 的币种不同`);
}
function setPoolKeys(pool: PoolRow, keyIds: string[]) {
  const wanted = new Set(keyIds);
  for (const id of wanted) {
    const key = getKey(id);
    if (key.ownerId !== pool.ownerId) throw new HttpError(400, `「${key.name}」不属于这个归属人`);
    if (accountOf(key).currency !== pool.currency)
      throw new HttpError(
        400,
        `「${key.name}」按 ${accountOf(key).currency} 记账，额度池是 ${pool.currency}`,
      );
  }
  for (const key of state.keys) {
    if (key.poolId === pool.id && !wanted.has(key.id)) setKeyPool(key, null);
    else if (wanted.has(key.id)) setKeyPool(key, pool.id);
  }
}
function recordPool(pool: PoolRow, old: { budget: number; threshold: number } | null, note?: string) {
  if (old && old.budget === pool.budget && old.threshold === pool.alertThreshold) return;
  state.poolChanges.push({
    id: uid(),
    poolId: pool.id,
    keyId: null,
    actor: 'admin',
    oldBudget: old?.budget ?? null,
    newBudget: pool.budget,
    oldThreshold: old?.threshold ?? null,
    newThreshold: pool.alertThreshold,
    note: note?.trim() || '',
    createdAt: new Date().toISOString(),
  });
}
function deletePool(pool: PoolRow, note: string) {
  for (const key of poolKeys(pool)) setKeyPool(key, null, note);
  state.pools = state.pools.filter((p) => p !== pool);
}
route('GET', '/admin/pools', () => state.pools.map(publicPool));
route('GET', '/admin/pools/:id/budget-history', ({ params }) => {
  const pool = getPool(params[0]!);
  return state.poolChanges
    .filter((c) => c.poolId === pool.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(({ poolId: _poolId, keyId: _keyId, ...change }) => change);
});
route('POST', '/admin/pools', ({ body }) => {
  const input = body as unknown as PoolInput;
  if (!state.users.some((u) => u.id === input.ownerId && u.role === 'user'))
    throw new HttpError(404, '归属人不存在');
  if (!input.name?.trim()) throw new HttpError(400, '请填写名称');
  const pool: PoolRow = {
    id: uid(),
    ownerId: input.ownerId,
    name: input.name.trim(),
    currency: input.currency,
    budget: Number(input.budget) || 0,
    alertThreshold: Number(input.alertThreshold) || 0,
    createdAt: new Date().toISOString(),
  };
  state.pools.push(pool);
  try {
    setPoolKeys(pool, input.keyIds ?? []);
  } catch (error) {
    state.pools = state.pools.filter((p) => p !== pool);
    throw error;
  }
  recordPool(pool, null, input.budgetNote);
  audit('create_pool', pool.name);
  return publicPool(pool);
});
route('PATCH', '/admin/pools/:id', ({ params, body }) => {
  const pool = getPool(params[0]!);
  const input = body as Partial<PoolInput>;
  const old = { budget: pool.budget, threshold: pool.alertThreshold };
  if (input.currency && input.currency !== pool.currency && poolKeys(pool).length && !input.keyIds)
    throw new HttpError(400, '额度池里还有 Key，不能更换币种');
  if (input.keyIds) {
    const currency = pool.currency;
    pool.currency = input.currency ?? pool.currency;
    try {
      setPoolKeys(pool, input.keyIds);
    } catch (error) {
      pool.currency = currency;
      throw error;
    }
  }
  if (input.name) pool.name = input.name.trim();
  if (input.currency) pool.currency = input.currency;
  if (input.budget !== undefined) pool.budget = Number(input.budget);
  if (input.alertThreshold !== undefined) pool.alertThreshold = Number(input.alertThreshold);
  recordPool(pool, old, input.budgetNote);
  audit('update_pool', pool.name);
  return publicPool(pool);
});
route('DELETE', '/admin/pools/:id', ({ params }) => {
  const pool = getPool(params[0]!);
  deletePool(pool, '额度池已删除');
  audit('delete_pool', pool.name);
  return { ok: true };
});
function bind(input: Partial<KeyInput>): { hash: string; masked: string } | null {
  if (input.apiKeyHash) return { hash: input.apiKeyHash, masked: maskFrom(input.apiKeyMask) };
  if (input.apiKey)
    return { hash: keyFingerprint(input.apiKey), masked: maskFrom(officialKeyMask(input.apiKey)) };
  return null;
}
const maskFrom = (official?: string) =>
  official && official.length > 4 ? `sk-••••${official.slice(-4)}` : 'sk-••••••••';
function recordBudget(key: KeyRow, old: { budget: number; threshold: number } | null, note?: string) {
  if (old && old.budget === key.budget && old.threshold === key.alertThreshold) return;
  state.budgets.push({
    id: uid(),
    keyId: key.id,
    actor: 'admin',
    oldBudget: old?.budget ?? null,
    newBudget: key.budget,
    oldThreshold: old?.threshold ?? null,
    newThreshold: key.alertThreshold,
    note: note?.trim() || (old ? '' : '登记 Key'),
    createdAt: new Date().toISOString(),
  });
}
route('POST', '/admin/keys', ({ body }) => {
  const input = body as unknown as KeyInput;
  getAccount(input.accountId);
  if (!input.name?.trim()) throw new HttpError(400, '请填写名称');
  const bound = bind(input);
  const key: KeyRow = {
    id: uid(),
    accountId: input.accountId,
    name: input.name.trim(),
    officialKeyName: input.officialKeyName || input.name.trim(),
    keyHash: bound?.hash ?? null,
    maskedKey: bound?.masked ?? '未提供完整 key',
    ownerId: input.ownerId || null,
    poolId: null,
    budget: Number(input.budget) || 0,
    alertThreshold: input.alertThreshold ?? 10,
    enabled: input.enabled !== false,
    seed: null,
    lastSyncAt: null,
    createdAt: new Date().toISOString(),
  };
  if (input.poolId) verifyPool(input.poolId, key.ownerId, getAccount(key.accountId).currency);
  state.keys.push(key);
  recordBudget(key, null, input.budgetNote);
  if (input.poolId) setKeyPool(key, input.poolId);
  audit('create_key', key.name);
  return publicKey(key);
});
route('PATCH', '/admin/keys/:id', ({ params, body }) => {
  const key = getKey(params[0]!);
  const input = body as Partial<KeyInput>;
  if (input.accountId && input.accountId !== key.accountId)
    throw new HttpError(400, '请删除后重新创建以更换所属账号');
  const old = { budget: key.budget, threshold: key.alertThreshold };
  const bound = bind(input);
  if (input.name !== undefined) key.name = input.name.trim();
  if (input.officialKeyName) key.officialKeyName = input.officialKeyName;
  if (bound) {
    key.keyHash = bound.hash;
    key.maskedKey = bound.masked;
  }
  const ownerId = input.ownerId === undefined ? key.ownerId : input.ownerId || null;
  const poolId =
    input.poolId !== undefined ? input.poolId || null : ownerId === key.ownerId ? key.poolId : null;
  if (poolId && (poolId !== key.poolId || ownerId !== key.ownerId))
    verifyPool(poolId, ownerId, accountOf(key).currency);
  const ownerChanged = ownerId !== key.ownerId;
  const joining = poolId && poolId !== key.poolId ? getPool(poolId) : null;
  key.ownerId = ownerId;
  setKeyPool(key, poolId, ownerChanged && !poolId ? '更换归属人' : '');
  if (input.budget !== undefined) key.budget = Number(input.budget);
  if (input.alertThreshold !== undefined) key.alertThreshold = Number(input.alertThreshold);
  if (joining && input.addBudgetToPool && key.budget > 0) {
    const before = { budget: joining.budget, threshold: joining.alertThreshold };
    joining.budget = r6(joining.budget + key.budget);
    recordPool(
      joining,
      before,
      `「${key.name}」加入，并入它原有的预算 ${key.budget} ${accountOf(key).currency}`,
    );
  }
  if (input.enabled !== undefined) key.enabled = input.enabled;
  recordBudget(key, old, input.budgetNote);
  audit('update_key', key.name);
  return publicKey(key);
});
route('DELETE', '/admin/keys/:id', ({ params }) => {
  const key = getKey(params[0]!);
  setKeyPool(key, null, 'Key 已删除');
  state.keys = state.keys.filter((k) => k !== key);
  audit('delete_key', key.name);
  return { ok: true };
});

// browser extension tokens
route('GET', '/admin/access-tokens', () => state.tokens);
route('POST', '/admin/access-tokens', ({ body }) => {
  const token: AccessToken = {
    id: uid(),
    name: String(body.name || '浏览器插件'),
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  state.tokens.unshift(token);
  audit('create_access_token', token.name);
  return { ...token, token: `dsb_demo_${uid().replace(/-/g, '')}` };
});
route('DELETE', '/admin/access-tokens/:id', ({ params }) => {
  state.tokens = state.tokens.filter((t) => t.id !== params[0]);
  return { ok: true };
});

// owners
route('GET', '/admin/users', () => [...state.users].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
route('POST', '/admin/users', ({ body }) => {
  const user: User = {
    id: uid(),
    username: `owner-${Date.now()}`,
    displayName: String(body.displayName || '').trim() || '新归属人',
    role: 'user',
    createdAt: new Date().toISOString(),
  };
  state.users.push(user);
  audit('create_owner', user.displayName);
  return user;
});
route('PATCH', '/admin/users/:id', ({ params, body }) => {
  const user = state.users.find((u) => u.id === params[0] && u.role === 'user');
  if (!user) throw new HttpError(404, '归属人不存在');
  audit('update_owner', `${user.displayName} → ${body.displayName}`);
  user.displayName = String(body.displayName || user.displayName);
  return user;
});
route('DELETE', '/admin/users/:id', ({ params }) => {
  const user = state.users.find((u) => u.id === params[0] && u.role === 'user');
  if (!user) throw new HttpError(404, '归属人不存在');
  state.pools.filter((p) => p.ownerId === user.id).forEach((p) => deletePool(p, '归属人已删除'));
  state.keys.forEach((k) => k.ownerId === user.id && (k.ownerId = null));
  state.users = state.users.filter((u) => u !== user);
  audit('delete_owner', user.displayName);
  return { ok: true };
});

// notifications
const demoChats: FeishuChat[] = [
  { chatId: 'oc_3f9a2b7c1d4e5f60', name: '研发团队 · 预算通知' },
  { chatId: 'oc_8b2c4d6e8f0a1b2c', name: '管理层周会群' },
];
const logNotification = (kind: string, message: string) => {
  state.logs.unshift({ id: uid(), kind, status: 'sent', message, createdAt: new Date().toISOString() });
  state.notifications.lastNotificationAt = new Date().toISOString();
};
route('GET', '/admin/notifications', () => state.notifications);
route('PUT', '/admin/notifications', ({ body }) => {
  const { appSecret, ...rest } = body as Partial<NotificationSettings> & { appSecret?: string };
  state.notifications = {
    ...state.notifications,
    ...rest,
    hasAppSecret: state.notifications.hasAppSecret || Boolean(appSecret),
  };
  audit('update_notifications', '更新飞书应用与日报配置');
  return state.notifications;
});
route('POST', '/admin/notifications/chats', () => demoChats);
route('POST', '/admin/notifications/test', () => {
  logNotification('test', '测试消息（演示环境只记录，不会真的发到飞书）');
  return { ok: true };
});
route('POST', '/admin/notifications/auth-sample', () => {
  logNotification('auth_sample', '官方登录失效示例（演示环境只记录，不会真的发到飞书）');
  return { ok: true };
});
route('POST', '/admin/notifications/daily', () => {
  const y = addDays(today(), -1);
  const keys = state.keys.flatMap((k) => records(k).filter((r) => r.date === y));
  logNotification(
    'daily',
    `昨日日报：${state.keys.length} 个 Key 共消费 ¥${keys.reduce((n, r) => n + r.cost, 0).toFixed(2)}，请求 ${keys.reduce((n, r) => n + r.requests, 0)} 次（演示）`,
  );
  return { ok: true };
});
route('GET', '/admin/notifications/logs', () => state.logs.slice(0, 100));
route('GET', '/admin/settings', () => state.settings);
route('PUT', '/admin/settings', ({ body }) => {
  state.settings = {
    syncIntervalMinutes: Number(body.syncIntervalMinutes) || 15,
    retentionDays: Number(body.retentionDays) || 365,
  };
  audit('update_settings', '更新同步周期和日志保留时间');
  return state.settings;
});
route('GET', '/admin/audit', () => state.audit.slice(0, 200));

// user portal
function portalHashes(body: Body): string[] {
  const input = body as PortalLookupRequest;
  return input.keyHashes ?? (input.apiKeys ?? []).map((k) => keyFingerprint(k));
}
function proven(body: Body): KeyRow[] {
  const hashes = portalHashes(body);
  if (!hashes.length) throw new HttpError(400, '请至少填写一个 API Key');
  const rows = state.keys.filter((k) => k.keyHash && hashes.includes(k.keyHash));
  if (!rows.length) throw new HttpError(404, '没有找到可配置的 Key，请先在上方查询到自己的 Key');
  return rows;
}
function notifierState(keys: KeyRow[]): PortalNotifierState {
  const rows = keys.map((k) => state.notifiers[k.id]).filter((n): n is NonNullable<typeof n> => !!n);
  const latest = [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const sig = (n: PortalNotifier) =>
    [n.domain, n.appId, n.chatId, n.alertEnabled, n.alertThreshold, n.dailyEnabled, n.dailyTime].join('|');
  let config: PortalNotifier | null = null;
  if (latest) {
    const { updatedAt: _updatedAt, ...rest } = latest;
    config = rest;
  }
  return {
    keys: keys.map((k) => ({ keyId: k.id, configured: Boolean(state.notifiers[k.id]) })),
    config,
    mixed: rows.length !== keys.length || new Set(rows.map(sig)).size > 1,
  };
}
route('GET', '/portal/meta', () => ({ demo: true }));
route('POST', '/portal/lookup', ({ body }) => {
  const input = body as PortalLookupRequest;
  const hashes = portalHashes(body);
  const rows = sortedKeys().filter((k) => k.keyHash && hashes.includes(k.keyHash));
  const currencies = [...new Set(rows.map((k) => accountOf(k).currency))].sort();
  const currency = input.currency && currencies.includes(input.currency) ? input.currency : currencies[0];
  const keyId = input.keyId && rows.some((k) => k.id === input.keyId) ? input.keyId : undefined;
  const to = input.to || today();
  const from = input.from || addDays(to, -29);
  const response: PortalLookupResponse = {
    results: hashes.map((hash) => {
      const row = rows.find((k) => k.keyHash === hash);
      return row ? { status: 'ok', keyId: row.id } : { status: 'unknown', keyId: null };
    }),
    keys: rows.map(portalKey),
    usage: rows.length ? usageFor(rows, from, to, keyId, currency) : null,
    firstUsageDate: firstUsageDate(rows),
  };
  return response;
});
route('POST', '/portal/notifier', ({ body }) => notifierState(proven(body)));
route('PUT', '/portal/notifier', ({ body }) => {
  const keys = proven(body);
  const config = body.config as PortalNotifierInput;
  if (!/^cli_[a-zA-Z0-9]{8,64}$/.test(config.appId))
    throw new HttpError(400, 'App ID 格式不正确，应为 cli_ 开头');
  if (!/^oc_[a-zA-Z0-9]{8,64}$/.test(config.chatId))
    throw new HttpError(400, '群 ID 格式不正确，应为 oc_ 开头的 chat_id');
  const updatedAt = new Date().toISOString();
  for (const key of keys) {
    const previous = state.notifiers[key.id];
    state.notifiers[key.id] = {
      domain: config.domain,
      appId: config.appId,
      hasAppSecret: Boolean(config.appSecret?.trim()) || Boolean(previous?.hasAppSecret),
      chatId: config.chatId,
      chatName: config.chatName ?? '',
      alertEnabled: config.alertEnabled,
      alertThreshold: config.alertThreshold,
      dailyEnabled: config.dailyEnabled,
      dailyTime: config.dailyTime,
      lastSentAt: previous?.lastSentAt ?? null,
      lastError: null,
      updatedAt,
    };
  }
  return notifierState(keys);
});
route('DELETE', '/portal/notifier', ({ body }) => {
  const keys = proven(body);
  keys.forEach((k) => delete state.notifiers[k.id]);
  return notifierState(keys);
});
route('POST', '/portal/notifier/chats', ({ body }) => {
  proven(body);
  if (!/^cli_[a-zA-Z0-9]{8,64}$/.test(String(body.appId || '')))
    throw new HttpError(400, 'App ID 格式不正确，应为 cli_ 开头');
  return [{ chatId: 'oc_5e6f7a8b9c0d1e2f', name: '我的用量提醒' }] satisfies FeishuChat[];
});
route('POST', '/portal/notifier/test', ({ body }) => {
  const keys = proven(body);
  const now = new Date().toISOString();
  keys.forEach((k) => {
    const n = state.notifiers[k.id];
    if (n) n.lastSentAt = now;
  });
  return { ok: true };
});

// ---------- transport ----------
const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const pause = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
setTransport(async (input, init) => {
  const url = new URL(input, window.location.origin);
  const method = (init.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/api/, '');
  let body: Body = {};
  try {
    body = typeof init.body === 'string' ? (JSON.parse(init.body) as Body) : {};
  } catch {
    return json(400, { error: '请求格式不正确' });
  }
  // A little latency, so loading states look like they do against a real server.
  await pause(path === '/portal/lookup' || path.startsWith('/admin/accounts/') ? 450 : 160, init.signal);
  for (const [m, pattern, handler] of routes) {
    const match = m === method && pattern.exec(path);
    if (!match) continue;
    try {
      const data = handler({ params: match.slice(1).map(decodeURIComponent), query: url.searchParams, body });
      if (method !== 'GET') persist();
      return json(method === 'POST' && /^\/admin\/(keys|users|accounts)$/.test(path) ? 201 : 200, data);
    } catch (error) {
      if (error instanceof HttpError) return json(error.status, { error: error.message, code: error.code });
      console.error(error);
      return json(500, { error: '演示数据出错，请点「重置演示」后重试' });
    }
  }
  return json(404, { error: '接口不存在' });
});
