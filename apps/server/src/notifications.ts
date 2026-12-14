import { randomUUID } from 'node:crypto';
import { db, getSetting, setSetting } from './db.js';
import { decrypt, encrypt, AppError, amount, money } from './security.js';
import { keyRows, dateInZone, addDays, limitOf, poolRows } from './queries.js';
import type { KeyRow } from './db.js';
import type { NotificationSettings, SyncErrorKind } from '@ds-balance/shared';
import {
  buildCard,
  cardSummary,
  color,
  count,
  md as cardMd,
  money as cardMoney,
  pageUrl,
  remainingText,
  usageBar,
  type CardSpec,
  type FeishuCard,
} from './feishuCards.js';
export type FeishuDomain = 'feishu' | 'lark';
export interface StoredNotifications {
  enabled: boolean;
  domain: FeishuDomain;
  appId: string;
  /** Encrypted. */
  appSecret: string;
  chatId: string;
  chatName: string;
  dailyEnabled: boolean;
  dailyTime: string;
  timezone: string;
  anomalyEnabled: boolean;
  anomalyMultiplier: number;
  anomalyMinCost: number;
  /** 官方登录失效提醒; null = never set, follows enabled (how it worked before it had its own switch). */
  authAlertEnabled: boolean | null;
  lastDailyDate: string | null;
  lastNotificationAt: string | null;
  lastError: string | null;
}
const defaults: StoredNotifications = {
  enabled: false,
  domain: 'feishu',
  appId: '',
  appSecret: '',
  chatId: '',
  chatName: '',
  dailyEnabled: false,
  dailyTime: '09:00',
  timezone: 'Asia/Shanghai',
  anomalyEnabled: false,
  anomalyMultiplier: 3,
  anomalyMinCost: 5,
  authAlertEnabled: null,
  lastDailyDate: null,
  lastNotificationAt: null,
  lastError: null,
};
// Settings saved by the old webhook version carry extra fields; they are dropped on read.
export const storedNotifications = (): StoredNotifications => {
  const saved = getSetting<Partial<StoredNotifications>>('notifications', {});
  const merged = { ...defaults, ...saved };
  return {
    enabled: merged.enabled,
    domain: merged.domain === 'lark' ? 'lark' : 'feishu',
    appId: merged.appId,
    appSecret: merged.appSecret,
    chatId: merged.chatId,
    chatName: merged.chatName,
    dailyEnabled: merged.dailyEnabled,
    dailyTime: merged.dailyTime,
    timezone: merged.timezone,
    anomalyEnabled: merged.anomalyEnabled === true,
    anomalyMultiplier: merged.anomalyMultiplier,
    anomalyMinCost: merged.anomalyMinCost,
    authAlertEnabled: typeof merged.authAlertEnabled === 'boolean' ? merged.authAlertEnabled : null,
    lastDailyDate: merged.lastDailyDate,
    lastNotificationAt: merged.lastNotificationAt,
    lastError: merged.lastError,
  };
};
export function publicNotifications(): NotificationSettings {
  const { appSecret, authAlertEnabled, ...settings } = storedNotifications();
  return { ...settings, authAlertEnabled: authAlertEnabled ?? settings.enabled, hasAppSecret: !!appSecret };
}
const BASE: Record<FeishuDomain, string> = {
  feishu: 'https://open.feishu.cn',
  lark: 'https://open.larksuite.com',
};
const appIdPattern = /^cli_[a-zA-Z0-9]{8,64}$/;
const chatIdPattern = /^oc_[a-zA-Z0-9]{8,64}$/;
export function validateAppId(value: string): void {
  if (!appIdPattern.test(value)) throw new AppError(400, 'App ID 格式不正确，应为 cli_ 开头');
}
export function validateChatId(value: string): void {
  if (!chatIdPattern.test(value)) throw new AppError(400, '群 ID 格式不正确，应为 oc_ 开头的 chat_id');
}
export interface FeishuCredentials {
  domain: FeishuDomain;
  appId: string;
  appSecret: string;
}
/** Feishu answers errors with HTTP 4xx plus {code,msg}; msg never contains our credentials. */
async function feishu<T>(
  creds: FeishuCredentials,
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<T & { code: number; msg?: string }> {
  let response: Response;
  try {
    response = await fetch(`${BASE[creds.domain]}${path}`, {
      method: init.method ?? 'GET',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new FeishuError(-1, '无法连接飞书开放平台，请检查服务端网络');
  }
  const data = (await response.json().catch(() => null)) as (T & { code?: number; msg?: string }) | null;
  if (!data || typeof data.code !== 'number') throw new FeishuError(-1, `飞书返回 HTTP ${response.status}`);
  if (data.code !== 0) throw new FeishuError(data.code, explain(data.code, data.msg));
  return data as T & { code: number; msg?: string };
}
class FeishuError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}
function explain(code: number, msg = ''): string {
  const hint: Record<number, string> = {
    10003: 'App ID 或 App Secret 错误',
    10014: 'App Secret 错误',
    99991663: '访问凭证已失效',
    99991672:
      '应用缺少接口权限，请在飞书开放平台为应用开通 im:message:send_as_bot 和 im:chat:readonly 并发布版本',
    99991679:
      '应用缺少接口权限，请在飞书开放平台为应用开通 im:message:send_as_bot 和 im:chat:readonly 并发布版本',
    230001: '群 ID 无效',
    230002: '机器人不在该群，请先把应用机器人拉进群',
    230006: '应用未开启机器人能力，请在飞书开放平台「添加应用能力」中启用机器人',
    230013: '机器人对该群没有发言权限',
  };
  const text = msg.replace(/[\r\n]+/g, ' ').slice(0, 200);
  return `飞书错误 ${code}：${hint[code] || text || '请求被拒绝'}`;
}
const tokens = new Map<string, { token: string; expiresAt: number }>();
async function tenantToken(creds: FeishuCredentials, fresh = false): Promise<string> {
  const cacheKey = `${creds.domain}:${creds.appId}:${creds.appSecret.length}`;
  const cached = tokens.get(cacheKey);
  if (!fresh && cached && cached.expiresAt - Date.now() > 5 * 60000) return cached.token;
  const data = await feishu<{ tenant_access_token: string; expire: number }>(
    creds,
    '/open-apis/auth/v3/tenant_access_token/internal',
    { method: 'POST', body: { app_id: creds.appId, app_secret: creds.appSecret } },
  );
  if (typeof data.tenant_access_token !== 'string' || !data.tenant_access_token)
    throw new FeishuError(-1, '飞书未返回访问凭证');
  tokens.set(cacheKey, {
    token: data.tenant_access_token,
    expiresAt: Date.now() + Math.max(60, Number(data.expire) || 0) * 1000,
  });
  return data.tenant_access_token;
}
/** Calls with a cached tenant token, refreshing it once if Feishu reports it expired. */
async function withToken<T>(creds: FeishuCredentials, call: (token: string) => Promise<T>): Promise<T> {
  try {
    return await call(await tenantToken(creds));
  } catch (error) {
    if (error instanceof FeishuError && [99991661, 99991663, 99991668].includes(error.code))
      return call(await tenantToken(creds, true));
    throw error;
  }
}
function savedCredentials(): FeishuCredentials {
  const settings = storedNotifications();
  if (!settings.appId || !settings.appSecret)
    throw new AppError(400, '尚未配置飞书应用 App ID 和 App Secret');
  return { domain: settings.domain, appId: settings.appId, appSecret: decrypt(settings.appSecret) };
}
/** Groups the app's bot has joined, for picking the notification target. Unsaved credentials may be tried. */
export async function listFeishuChats(input: {
  domain?: FeishuDomain;
  appId?: string;
  appSecret?: string;
}): Promise<{ chatId: string; name: string }[]> {
  const saved = storedNotifications();
  const domain = input.domain ?? saved.domain;
  const appId = input.appId || saved.appId;
  // A secret saved for another app or domain must never be sent along with a different App ID.
  const sameApp = appId === saved.appId && domain === saved.domain;
  const appSecret = input.appSecret || (sameApp && saved.appSecret ? decrypt(saved.appSecret) : '');
  if (!appId || !appSecret) throw new AppError(400, '请填写 App ID 和 App Secret');
  validateAppId(appId);
  return feishuChats({ domain, appId, appSecret });
}
/** Groups the app's bot has joined. Feishu errors become AppError(502) with a readable reason. */
export async function feishuChats(creds: FeishuCredentials): Promise<{ chatId: string; name: string }[]> {
  try {
    const chats: { chatId: string; name: string }[] = [];
    let pageToken = '';
    for (let page = 0; page < 10; page++) {
      const query = new URLSearchParams({
        page_size: '100',
        ...(pageToken ? { page_token: pageToken } : {}),
      });
      const data = await withToken(creds, (token) =>
        feishu<{
          data?: { items?: { chat_id: string; name?: string }[]; has_more?: boolean; page_token?: string };
        }>(creds, `/open-apis/im/v1/chats?${query}`, { token }),
      );
      for (const item of data.data?.items ?? [])
        if (typeof item.chat_id === 'string')
          chats.push({ chatId: item.chat_id, name: item.name || '未命名群' });
      if (!data.data?.has_more || !data.data.page_token) break;
      pageToken = data.data.page_token;
    }
    return chats;
  } catch (error) {
    if (error instanceof FeishuError) throw new AppError(502, error.message);
    throw error;
  }
}
export function updateNotifications(input: {
  enabled: boolean;
  domain?: FeishuDomain;
  appId?: string;
  appSecret?: string;
  chatId?: string;
  chatName?: string;
  dailyEnabled: boolean;
  dailyTime: string;
  timezone: string;
  anomalyEnabled?: boolean;
  anomalyMultiplier?: number;
  anomalyMinCost?: number;
  authAlertEnabled?: boolean;
}): NotificationSettings {
  const previous = storedNotifications();
  const domain = input.domain ?? previous.domain;
  const appId = input.appId === undefined ? previous.appId : input.appId.trim();
  if (appId) validateAppId(appId);
  const chatId = input.chatId === undefined ? previous.chatId : input.chatId.trim();
  if (chatId) validateChatId(chatId);
  // Changing the app or domain without a new secret would pair the old secret with another app.
  const appChanged = appId !== previous.appId || domain !== previous.domain;
  const appSecret = input.appSecret ? encrypt(input.appSecret.trim()) : appChanged ? '' : previous.appSecret;
  const authAlertEnabled = input.authAlertEnabled ?? previous.authAlertEnabled ?? input.enabled;
  if ((input.enabled || input.dailyEnabled || authAlertEnabled) && (!appId || !appSecret || !chatId))
    throw new AppError(400, '启用通知前请填写 App ID、App Secret 并选择接收群');
  try {
    new Intl.DateTimeFormat('en', { timeZone: input.timezone }).format();
  } catch {
    throw new AppError(400, '无效的 IANA 时区');
  }
  const next: StoredNotifications = {
    ...previous,
    enabled: input.enabled,
    domain,
    appId,
    appSecret,
    chatId,
    chatName:
      chatId === previous.chatId && input.chatName === undefined
        ? previous.chatName
        : (input.chatName ?? '').slice(0, 120),
    dailyEnabled: input.dailyEnabled,
    dailyTime: input.dailyTime,
    timezone: input.timezone,
    anomalyEnabled: input.anomalyEnabled ?? previous.anomalyEnabled,
    anomalyMultiplier: input.anomalyMultiplier ?? previous.anomalyMultiplier,
    anomalyMinCost: input.anomalyMinCost ?? previous.anomalyMinCost,
    authAlertEnabled,
  };
  setSetting('notifications', next);
  return publicNotifications();
}
function record(kind: string, status: string, message: string): void {
  db.prepare('INSERT INTO notification_logs VALUES (?,?,?,?,?)').run(
    randomUUID(),
    kind,
    status,
    message,
    new Date().toISOString(),
  );
  const current = storedNotifications();
  setSetting('notifications', {
    ...current,
    lastNotificationAt: status === 'sent' ? new Date().toISOString() : current.lastNotificationAt,
    lastError: status === 'failed' ? message : null,
  });
}
/** Sends a card message as the app's bot to a group. Feishu errors become AppError(502). */
export async function feishuSendCard(
  creds: FeishuCredentials,
  chatId: string,
  card: FeishuCard,
): Promise<void> {
  try {
    await withToken(creds, (token) =>
      feishu(creds, '/open-apis/im/v1/messages?receive_id_type=chat_id', {
        method: 'POST',
        token,
        body: { receive_id: chatId, msg_type: 'interactive', content: JSON.stringify(card) },
      }),
    );
  } catch (error) {
    throw new AppError(
      502,
      error instanceof FeishuError ? error.message : '飞书通知发送失败，请检查服务端网络及应用配置',
    );
  }
}
export async function sendNotification(kind: string, spec: CardSpec): Promise<void> {
  const settings = storedNotifications();
  const creds = savedCredentials();
  if (!settings.chatId) throw new AppError(400, '尚未选择接收通知的飞书群');
  try {
    await feishuSendCard(creds, settings.chatId, buildCard(spec));
    record(kind, 'sent', cardSummary(spec));
  } catch (error) {
    const message = error instanceof AppError ? error.message : '飞书通知发送失败';
    record(kind, 'failed', message);
    throw error;
  }
}
export function sendTestNotification(): Promise<void> {
  const link = pageUrl('admin');
  return sendNotification('test', {
    title: '✅ 飞书通知已连接',
    template: 'green',
    intro: '机器人连接成功。低余额告警和每日消费报告将发送到本群。',
    notes: ['DeepSeek Balance · 管理端通知'],
    ...(link ? { link: { text: '打开管理端', url: link } } : {}),
  });
}
const SYNC_ALERT_INTERVAL = 12 * 3600000;
/** Last reported failure per account; older versions stored only the time as a string. */
type SyncAlert = { at: string; kind: SyncErrorKind };
const syncAlertState = (): Record<string, SyncAlert> =>
  Object.fromEntries(
    Object.entries(getSetting<Record<string, string | SyncAlert>>('sync_alerts', {})).map(([id, value]) => [
      id,
      typeof value === 'string' ? { at: value, kind: 'other' } : value,
    ]),
  );
const syncFailureCards: Record<SyncErrorKind, { title: string; template: 'red' | 'orange'; intro: string }> =
  {
    auth: {
      title: '⚠️ 官方登录已失效',
      template: 'red',
      intro:
        '官方登录 Token 已过期或被 DeepSeek 拒绝，余额和用量停止更新。处理方法任选其一：在浏览器登录 DeepSeek 开放平台，用 DS Balance 助手插件点「用当前登录更新 Token」；或在管理端「官方账号」编辑该账号，重新登录后保存。',
    },
    schema: {
      title: '🧩 DeepSeek 接口可能已调整',
      template: 'orange',
      intro:
        'DeepSeek 返回的数据和本程序预期的格式不一致，为避免记错账，同步已暂停。重新登录一般无法解决：请把 DeepSeek Balance 升级到最新版本；如果已经是最新版本，请到项目仓库提交 Issue 并附上错误信息。',
    },
    network: {
      title: '⚠️ 暂时无法连接 DeepSeek',
      template: 'orange',
      intro:
        'DeepSeek 暂时无法访问、限流或出错，系统会按同步周期自动重试。如果长时间未恢复，请检查服务器网络。',
    },
    other: {
      title: '⚠️ 官方账号同步失败',
      template: 'red',
      intro: '无法从 DeepSeek 拉取最新余额和用量，成员看到的仍是上次同步的数据。',
    },
  };
/** Whether the Feishu app is fully configured. */
function feishuReady(settings = storedNotifications()): boolean {
  return !!settings.appId && !!settings.appSecret && !!settings.chatId;
}
/** Whether admin alerts are switched on and the Feishu app is fully configured. */
function alertsReady(): boolean {
  const settings = storedNotifications();
  return settings.enabled && feishuReady(settings);
}
/** 官方登录失效提醒 has its own switch; until it is set it follows 「启用告警」. */
function authAlertsReady(): boolean {
  const settings = storedNotifications();
  return (settings.authAlertEnabled ?? settings.enabled) && feishuReady(settings);
}
function syncFailureCard(
  account: { name: string },
  message: string,
  kind: SyncErrorKind,
  sample = false,
): CardSpec {
  const card = syncFailureCards[kind];
  const link = pageUrl('admin');
  return {
    title: `${card.title} · ${account.name}${sample ? '（示例）' : ''}`,
    template: card.template,
    intro: card.intro,
    stats: [
      { label: '官方账号', value: `**${cardMd(account.name)}**` },
      { label: '错误', value: color(cardMd(message.slice(0, 200)), 'red') },
    ],
    notes: [
      sample
        ? '这是一条示例消息：官方登录真的失效时，会发出这样的提醒。'
        : '同一账号同类错误 12 小时内不重复提醒；恢复同步后会再通知一次。',
    ],
    ...(link ? { link: { text: '处理官方账号', url: link.replace(/overview$/, 'accounts') } } : {}),
  };
}
/** 「发送示例」 for 官方登录失效提醒, with the first account's name. */
export async function sendAuthAlertSample(): Promise<void> {
  if (!feishuReady()) throw new AppError(400, '请先填写 App ID、App Secret 并选择接收群');
  const account = db.prepare('SELECT name FROM accounts ORDER BY created_at LIMIT 1').get() as
    { name: string } | undefined;
  await sendNotification(
    'auth_sample',
    syncFailureCard(
      account ?? { name: '示例账号' },
      'DeepSeek 凭据无效或过期；平台接口需要 userToken',
      'auth',
      true,
    ),
  );
}
/**
 * Tells the admin group that an official account stopped syncing (usually an expired login token).
 * At most once per account every 12 hours; never throws.
 */
export async function notifySyncFailure(
  account: { id: string; name: string },
  message: string,
  kind: SyncErrorKind = 'other',
): Promise<void> {
  if (!(kind === 'auth' ? authAlertsReady() : alertsReady())) return;
  const state = syncAlertState();
  const last = state[account.id];
  // A different kind of failure (e.g. token renewed but the interface changed) is news: report it at once.
  if (last && last.kind === kind && Date.now() - Date.parse(last.at) < SYNC_ALERT_INTERVAL) return;
  setSetting('sync_alerts', { ...state, [account.id]: { at: new Date().toISOString(), kind } });
  await sendNotification(
    kind === 'schema' ? 'upstream_changed' : kind === 'auth' ? 'auth_expired' : 'sync_error',
    syncFailureCard(account, message, kind),
  ).catch(() => {});
}
/** Clears the failure state and announces recovery if a failure had been reported. Never throws. */
export async function notifySyncRecovered(account: { id: string; name: string }): Promise<void> {
  const state = syncAlertState();
  const reported = state[account.id];
  if (!reported) return;
  const { [account.id]: _reported, ...rest } = state;
  setSetting('sync_alerts', rest);
  if (!(reported.kind === 'auth' ? authAlertsReady() : alertsReady())) return;
  await sendNotification('sync_ok', {
    title: `✅ 官方账号已恢复同步 · ${account.name}`,
    template: 'green',
    intro: '余额和用量已重新同步，成员看到的数据已更新。',
  }).catch(() => {});
}
/** Balance and usage-anomaly alerts for the admin group, after a sync. Never throws. */
export async function checkAdminAlerts(): Promise<void> {
  await checkBalanceAlerts().catch(() => {});
  await checkUsageAnomalies().catch(() => {});
}
const ANOMALY_BASELINE_DAYS = 7;
let checkingAnomalies = false;
/**
 * Flags monitored keys whose spending today has reached anomalyMultiplier × their average over the
 * previous complete days (inside the accounting period), and at least anomalyMinCost. A key without
 * earlier spending is flagged once it reaches anomalyMinCost. Each key at most once per day.
 */
export async function checkUsageAnomalies(today = dateInZone()): Promise<void> {
  const settings = storedNotifications();
  if (checkingAnomalies || !settings.anomalyEnabled || !alertsReady()) return;
  checkingAnomalies = true;
  try {
    const keys = keyRows().filter((k) => k.enabled && k.last_sync_at && k.tracking_from <= today);
    if (!keys.length) return;
    const from = addDays(today, -ANOMALY_BASELINE_DAYS);
    const rows = db
      .prepare(
        `SELECT key_id,date,cost FROM usage_daily WHERE date>=? AND date<=? AND key_id IN (${keys.map(() => '?').join(',')})`,
      )
      .all(from, today, ...keys.map((k) => k.id)) as { key_id: string; date: string; cost: number }[];
    const state = Object.fromEntries(
      Object.entries(getSetting<Record<string, string>>('anomaly_alerts', {})).filter(
        ([, day]) => day === today,
      ),
    );
    const flagged = keys
      .map((key) => {
        const own = rows.filter((r) => r.key_id === key.id);
        const todayCost = own.find((r) => r.date === today)?.cost ?? 0;
        const start = key.tracking_from > from ? key.tracking_from : from;
        const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(start)) / 86400000));
        const baseline = days ? own.filter((r) => r.date < today).reduce((n, r) => n + r.cost, 0) / days : 0;
        const limit = Math.max(baseline * settings.anomalyMultiplier, money(settings.anomalyMinCost));
        return { key, todayCost, baseline, flagged: todayCost > 0 && todayCost >= limit };
      })
      .filter((item) => item.flagged && state[item.key.id] !== today)
      .sort((a, b) => b.todayCost - a.todayCost);
    if (!flagged.length) return;
    const link = pageUrl('admin');
    for (let start = 0; start < flagged.length; start += 20) {
      const batch = flagged.slice(start, start + 20);
      await sendNotification('anomaly', {
        title: `📈 用量异常 · ${batch.length} 个 Key 今日消费突增`,
        template: 'orange',
        intro: `以下 Key 今日消费已达到近 ${ANOMALY_BASELINE_DAYS} 天日均的 ${settings.anomalyMultiplier} 倍以上，请确认是否为正常使用，必要时在 DeepSeek 平台停用 Key。`,
        items: batch.map(({ key, todayCost, baseline }) => ({
          title: key.name,
          subtitle: `${key.owner_name || '未分配'} · ${key.masked_key}`,
          fields: [
            { label: '今日消费', value: color(`**${cardMoney(amount(todayCost), key.currency)}**`, 'red') },
            {
              label: `近 ${ANOMALY_BASELINE_DAYS} 天日均`,
              value: baseline > 0 ? cardMoney(amount(Math.round(baseline)), key.currency) : '此前无消费',
            },
            {
              label: '倍数',
              value: baseline > 0 ? `${(todayCost / baseline).toFixed(1)} 倍` : '—',
            },
            {
              label: key.pool_id ? `额度池「${key.pool_name}」剩余` : '剩余额度',
              value: remainingText(amount(limitOf(key).remaining), amount(limitOf(key).budget), key.currency),
            },
          ],
        })),
        notes: [`今日为北京时间 ${today}，金额为截至最近一次同步的数据。同一 Key 每天最多提醒一次。`],
        ...(link ? { link: { text: '查看用量详情', url: link } } : {}),
      });
      for (const { key } of batch) state[key.id] = today;
      setSetting('anomaly_alerts', state);
    }
  } finally {
    checkingAnomalies = false;
  }
}
let checkingAlerts = false;
const alertDue = (lastAlertAt: string | null) =>
  !lastAlertAt || Date.now() - Date.parse(lastAlertAt) > 24 * 3600000;
/**
 * Low-balance alerts to the admin group: monitored keys with their own budget, and pools (one entry
 * each, whatever the number of keys) that have a monitored, synced key.
 */
export async function checkBalanceAlerts(): Promise<void> {
  if (checkingAlerts || !storedNotifications().enabled) return;
  checkingAlerts = true;
  try {
    const rows = keyRows();
    type Candidate = {
      kind: 'key' | 'pool';
      id: string;
      title: string;
      subtitle: string;
      currency: string;
      budget: number;
      used: number;
      threshold: number;
    };
    const candidates: Candidate[] = [
      ...rows
        .filter(
          (k) =>
            !k.pool_id &&
            k.enabled &&
            k.last_sync_at &&
            k.budget - k.used <= k.alert_threshold &&
            alertDue(k.last_alert_at),
        )
        .map((k): Candidate => ({
          kind: 'key',
          id: k.id,
          title: k.name,
          subtitle: `${k.owner_name || '未分配'} · ${k.masked_key}`,
          currency: k.currency,
          budget: k.budget,
          used: k.used,
          threshold: k.alert_threshold,
        })),
      ...poolRows()
        .map((pool) => ({ pool, members: rows.filter((k) => k.pool_id === pool.id) }))
        .filter(
          ({ pool, members }) =>
            members.some((k) => k.enabled && k.last_sync_at) &&
            pool.budget - pool.used <= pool.alert_threshold &&
            alertDue(pool.last_alert_at),
        )
        .map(({ pool, members }): Candidate => ({
          kind: 'pool',
          id: pool.id,
          title: `额度池「${pool.name}」`,
          subtitle: `${pool.owner_name} · ${members.length} 个 Key：${members.map((k) => k.name).join('、')}`,
          currency: pool.currency,
          budget: pool.budget,
          used: pool.used,
          threshold: pool.alert_threshold,
        })),
    ];
    const link = pageUrl('admin');
    for (let start = 0; start < candidates.length; start += 20) {
      const batch = candidates.slice(start, start + 20);
      const pools = batch.filter((c) => c.kind === 'pool').length;
      await sendNotification('balance', {
        title: `⚠️ 余额预警 · ${batch.length} ${pools ? '项额度' : '个 Key'}低于预警线`,
        template: 'red',
        intro: '以下 Key 或额度池的剩余预算已低于预警线，请及时调整预算或提醒使用人。',
        items: batch.map((c) => ({
          title: c.title,
          subtitle: c.subtitle,
          fields: [
            {
              label: '剩余额度',
              value: remainingText(
                amount(c.budget - c.used),
                amount(c.budget),
                c.currency,
                amount(c.threshold),
              ),
            },
            { label: '预警线', value: cardMoney(amount(c.threshold), c.currency) },
            {
              label: '已用 / 预算',
              value: `${cardMoney(amount(c.used), c.currency)} / ${cardMoney(amount(c.budget), c.currency)}`,
            },
            { label: '预算使用', value: usageBar(c.used, c.budget) },
          ],
        })),
        notes: ['同一 Key 或额度池 24 小时内最多提醒一次；调整预算或预警线后会重新计算。'],
        ...(link ? { link: { text: '查看 Key 与预算', url: link } } : {}),
      });
      const at = new Date().toISOString();
      for (const c of batch)
        db.prepare(
          `UPDATE ${c.kind === 'pool' ? 'quota_pools' : 'api_keys'} SET last_alert_at=?,last_alert_remaining=? WHERE id=?`,
        ).run(at, c.budget - c.used, c.id);
    }
  } finally {
    checkingAlerts = false;
  }
}
const REPORT_ITEMS = 30;
export async function sendDailyReport(): Promise<void> {
  const date = addDays(dateInZone(), -1);
  const day = new Map(
    (
      db.prepare('SELECT key_id,cost,requests FROM usage_daily WHERE date=?').all(date) as {
        key_id: string;
        cost: number;
        requests: number;
      }[]
    ).map((row) => [row.key_id, row]),
  );
  const syncStatus = new Map(
    (db.prepare('SELECT id,sync_status FROM accounts').all() as { id: string; sync_status: string }[]).map(
      (a) => [a.id, a.sync_status],
    ),
  );
  const rows = keyRows()
    .map((key) => ({ key, cost: day.get(key.id)?.cost ?? 0, requests: day.get(key.id)?.requests ?? 0 }))
    .sort((a, b) => a.key.currency.localeCompare(b.key.currency) || b.cost - a.cost);
  const dayEnd = Date.parse(`${addDays(date, 1)}T00:00:00+08:00`);
  const isPending = ({ key }: { key: KeyRow }) =>
    key.tracking_from <= date &&
    (!key.last_sync_at || Date.parse(key.last_sync_at) < dayEnd || syncStatus.get(key.account_id) !== 'ok');
  const pending = rows.filter(isPending);
  const totals = new Map<string, number>();
  rows.forEach((row) => totals.set(row.key.currency, (totals.get(row.key.currency) || 0) + row.cost));
  const accounts = db.prepare("SELECT COUNT(*) as count FROM accounts WHERE sync_status='error'").get() as {
    count: number;
  };
  // Keys with activity first; idle keys are only counted to keep the card short.
  const active = rows.filter((row) => row.cost > 0 || row.requests > 0);
  const idle = rows.length - active.length;
  // A pool is one entry: its active keys' spending added up against the pool's budget.
  type Entry = { rows: typeof active; key: KeyRow };
  const entries: Entry[] = [];
  for (const row of active) {
    const shared = row.key.pool_id && entries.find((e) => e.key.pool_id === row.key.pool_id);
    if (shared) shared.rows.push(row);
    else entries.push({ rows: [row], key: row.key });
  }
  const link = pageUrl('admin');
  await sendNotification('daily', {
    title: `📊 DeepSeek 消耗日报 · ${date}`,
    template: 'blue',
    stats: [
      ...(totals.size
        ? [...totals].map(([currency, cost]) => ({
            label: `昨日消费（${currency}）`,
            value: `**${cardMoney(amount(cost), currency)}**`,
          }))
        : [{ label: '昨日消费', value: '**¥0.00**' }]),
      { label: '请求次数', value: `**${count(rows.reduce((n, r) => n + r.requests, 0))}**` },
      { label: '活跃 Key', value: `**${active.length}** / ${rows.length}` },
    ],
    items: entries.slice(0, REPORT_ITEMS).map(({ rows: own, key }) => {
      const limit = limitOf(key);
      const currency = key.currency;
      const cost = own.reduce((n, r) => n + r.cost, 0);
      const late = own.some(isPending);
      return {
        title: key.pool_id ? `额度池「${key.pool_name}」` : key.name,
        subtitle: key.pool_id
          ? `${key.owner_name || '未分配'} · ${key.pool_keys} 个 Key`
          : `${key.owner_name || '未分配'} · ${key.masked_key}`,
        fields: [
          {
            label: '昨日消费',
            value: `**${cardMoney(amount(cost), currency)}**${late ? ` ${color('待更新', 'grey')}` : ''}`,
          },
          { label: '请求次数', value: count(own.reduce((n, r) => n + r.requests, 0)) },
          {
            label: '剩余额度',
            value: remainingText(amount(limit.remaining), amount(limit.budget), currency),
          },
          { label: '预算使用', value: usageBar(limit.used, limit.budget) },
          ...(key.pool_id
            ? [
                {
                  label: '各 Key 昨日消费',
                  value: own
                    .map((r) => `${cardMd(r.key.name)} ${cardMoney(amount(r.cost), currency)}`)
                    .join('；'),
                },
              ]
            : []),
        ],
      };
    }),
    notes: [
      '统计口径：北京时间昨日，按官方同步数据。',
      ...(entries.length > REPORT_ITEMS
        ? [`另有 ${entries.length - REPORT_ITEMS} 项有消费的 Key 或额度池未展开，请在管理端查看。`]
        : []),
      ...(idle ? [`${idle} 个 Key 昨日无调用。`] : []),
      ...(!rows.length ? ['尚无已登记的 API Key。'] : []),
      ...(pending.length ? [`⚠️ ${pending.length} 个 Key 尚未完成该日同步，金额为当前已记录值。`] : []),
      ...(accounts.count ? [`⚠️ ${accounts.count} 个官方账号同步异常，数据可能不完整。`] : []),
    ],
    ...(link ? { link: { text: '查看用量详情', url: link } } : {}),
  });
}
