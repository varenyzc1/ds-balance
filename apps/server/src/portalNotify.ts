import { randomUUID } from 'node:crypto';
import { db, transaction } from './db.js';
import { addDays, dateInZone, getKey, limitOf } from './queries.js';
import { AppError, amount, decrypt, encrypt, money } from './security.js';
import {
  buildCard,
  cardSummary,
  color,
  count,
  money as cardMoney,
  pageUrl,
  remainingText,
  usageBar,
  type CardSpec,
} from './feishuCards.js';
import {
  feishuChats,
  feishuSendCard,
  validateAppId,
  validateChatId,
  type FeishuCredentials,
  type FeishuDomain,
} from './notifications.js';
import type {
  FeishuChat,
  PortalNotifier,
  PortalNotifierInput,
  PortalNotifierState,
} from '@ds-balance/shared';

/**
 * Feishu notifications that portal users configure for their own keys with their own Feishu app.
 * There is no account: a config belongs to a key and only someone sending that full key can read,
 * change or delete it. One save writes the same config to every key the visitor proved.
 */
interface NotifierRow {
  key_id: string;
  domain: FeishuDomain;
  app_id: string;
  app_secret: string;
  chat_id: string;
  chat_name: string;
  alert_enabled: number;
  alert_threshold: number;
  last_alert_at: string | null;
  daily_enabled: number;
  daily_time: string;
  last_daily_date: string | null;
  last_sent_at: string | null;
  last_error: string | null;
  updated_at: string;
}
const TIMEZONE = 'Asia/Shanghai';
const select = (keyIds: string[]) =>
  db
    .prepare(`SELECT * FROM key_notifiers WHERE key_id IN (${keyIds.map(() => '?').join(',')})`)
    .all(...keyIds) as unknown as NotifierRow[];
function publicNotifier(row: NotifierRow): PortalNotifier {
  return {
    domain: row.domain,
    appId: row.app_id,
    hasAppSecret: !!row.app_secret,
    chatId: row.chat_id,
    chatName: row.chat_name,
    alertEnabled: !!row.alert_enabled,
    alertThreshold: amount(row.alert_threshold),
    dailyEnabled: !!row.daily_enabled,
    dailyTime: row.daily_time,
    lastSentAt: row.last_sent_at,
    lastError: row.last_error,
  };
}
export function notifierState(keyIds: string[]): PortalNotifierState {
  if (!keyIds.length) return { keys: [], config: null, mixed: false };
  const rows = select(keyIds);
  const byKey = new Map(rows.map((row) => [row.key_id, row]));
  const latest = [...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  const signature = (row: NotifierRow) =>
    [
      row.domain,
      row.app_id,
      row.chat_id,
      row.alert_enabled,
      row.alert_threshold,
      row.daily_enabled,
      row.daily_time,
    ].join('|');
  return {
    keys: keyIds.map((keyId) => ({ keyId, configured: byKey.has(keyId) })),
    config: latest ? publicNotifier(latest) : null,
    mixed: rows.length !== keyIds.length || new Set(rows.map(signature)).size > 1,
  };
}
/** The secret to use: the one submitted, else one already saved for the same app on these keys. */
function resolveSecret(keyIds: string[], domain: FeishuDomain, appId: string, submitted?: string): string {
  if (submitted?.trim()) return submitted.trim();
  const saved = select(keyIds).find((row) => row.domain === domain && row.app_id === appId && row.app_secret);
  if (!saved) throw new AppError(400, '请填写 App Secret');
  return decrypt(saved.app_secret);
}
export function saveNotifier(keyIds: string[], input: PortalNotifierInput): PortalNotifierState {
  if (!keyIds.length) throw new AppError(400, '没有可配置的 Key');
  const appId = input.appId.trim();
  const chatId = input.chatId.trim();
  validateAppId(appId);
  validateChatId(chatId);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.dailyTime)) throw new AppError(400, '日报时间格式不正确');
  if (!input.alertEnabled && !input.dailyEnabled)
    throw new AppError(400, '请至少开启低余额告警或每日日报中的一项');
  const secret = encrypt(resolveSecret(keyIds, input.domain, appId, input.appSecret));
  const now = new Date().toISOString();
  const upsert = db.prepare(
    `INSERT INTO key_notifiers (key_id,domain,app_id,app_secret,chat_id,chat_name,alert_enabled,alert_threshold,last_alert_at,daily_enabled,daily_time,last_daily_date,last_sent_at,last_error,updated_at)
     VALUES (?,?,?,?,?,?,?,?,NULL,?,?,NULL,NULL,NULL,?)
     ON CONFLICT(key_id) DO UPDATE SET domain=excluded.domain,app_id=excluded.app_id,app_secret=excluded.app_secret,
       chat_id=excluded.chat_id,chat_name=excluded.chat_name,alert_enabled=excluded.alert_enabled,
       alert_threshold=excluded.alert_threshold,last_alert_at=NULL,daily_enabled=excluded.daily_enabled,
       daily_time=excluded.daily_time,last_error=NULL,updated_at=excluded.updated_at`,
  );
  transaction(() => {
    for (const keyId of keyIds)
      upsert.run(
        keyId,
        input.domain,
        appId,
        secret,
        chatId,
        (input.chatName ?? '').slice(0, 120),
        Number(input.alertEnabled),
        money(input.alertThreshold),
        Number(input.dailyEnabled),
        input.dailyTime,
        now,
      );
  });
  return notifierState(keyIds);
}
export function deleteNotifier(keyIds: string[]): PortalNotifierState {
  if (keyIds.length)
    db.prepare(`DELETE FROM key_notifiers WHERE key_id IN (${keyIds.map(() => '?').join(',')})`).run(
      ...keyIds,
    );
  return notifierState(keyIds);
}
export async function notifierChats(
  keyIds: string[],
  input: { domain: FeishuDomain; appId: string; appSecret?: string },
): Promise<FeishuChat[]> {
  const appId = input.appId.trim();
  validateAppId(appId);
  return feishuChats({
    domain: input.domain,
    appId,
    appSecret: resolveSecret(keyIds, input.domain, appId, input.appSecret),
  });
}

function log(kind: string, status: 'sent' | 'failed', message: string): void {
  db.prepare('INSERT INTO notification_logs VALUES (?,?,?,?,?)').run(
    randomUUID(),
    kind,
    status,
    message.slice(0, 2000),
    new Date().toISOString(),
  );
}
/** Rows that send to the same app and chat become one message. */
function groupByTarget(
  rows: NotifierRow[],
): { creds: FeishuCredentials; chatId: string; rows: NotifierRow[] }[] {
  const groups = new Map<string, { creds: FeishuCredentials; chatId: string; rows: NotifierRow[] }>();
  for (const row of rows) {
    const id = [row.domain, row.app_id, row.app_secret, row.chat_id].join('|');
    let group = groups.get(id);
    if (!group) {
      group = {
        creds: { domain: row.domain, appId: row.app_id, appSecret: decrypt(row.app_secret) },
        chatId: row.chat_id,
        rows: [],
      };
      groups.set(id, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()];
}
async function deliver(
  group: { creds: FeishuCredentials; chatId: string; rows: NotifierRow[] },
  kind: string,
  spec: CardSpec,
): Promise<boolean> {
  const ids = group.rows.map((row) => row.key_id);
  const where = `key_id IN (${ids.map(() => '?').join(',')})`;
  try {
    await feishuSendCard(group.creds, group.chatId, buildCard(spec));
    db.prepare(`UPDATE key_notifiers SET last_sent_at=?,last_error=NULL WHERE ${where}`).run(
      new Date().toISOString(),
      ...ids,
    );
    log(kind, 'sent', cardSummary(spec));
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : '飞书通知发送失败';
    db.prepare(`UPDATE key_notifiers SET last_error=? WHERE ${where}`).run(message.slice(0, 500), ...ids);
    log(kind, 'failed', `${spec.title}：${message}`);
    return false;
  }
}
export async function testNotifier(keyIds: string[]): Promise<void> {
  const rows = keyIds.length ? select(keyIds) : [];
  if (!rows.length) throw new AppError(400, '请先保存飞书通知设置');
  for (const group of groupByTarget(rows)) {
    const row = group.rows[0]!;
    const link = pageUrl('portal');
    const ok = await deliver(group, 'portal_test', {
      title: '✅ 飞书通知已连接',
      template: 'green',
      intro: `机器人连接成功，以下 **${group.rows.length}** 个 Key 的通知将发送到本群。`,
      items: group.rows.map((r) => {
        const key = getKey(r.key_id);
        return { title: key.name, subtitle: key.masked_key, fields: [] };
      }),
      notes: [
        [
          row.alert_enabled ? `低余额告警：剩余额度 ≤ ${amount(row.alert_threshold).toFixed(2)} 时提醒` : '',
          row.daily_enabled ? `每日日报：每天 ${row.daily_time}（北京时间）` : '',
        ]
          .filter(Boolean)
          .join('；'),
      ],
      ...(link ? { link: { text: '查看我的用量', url: link } } : {}),
    });
    if (!ok) {
      const error = (
        db.prepare('SELECT last_error FROM key_notifiers WHERE key_id=?').get(group.rows[0]!.key_id) as {
          last_error: string;
        }
      ).last_error;
      throw new AppError(502, error);
    }
  }
}

let checking = false;
/**
 * Low-balance alerts for portal configs: synced keys with a budget (their pool's when in one) at or
 * under the user's threshold. Keys of one pool in the same chat make one entry.
 */
export async function checkPortalAlerts(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    const rows = db
      .prepare(
        `SELECT n.* FROM key_notifiers n JOIN api_keys k ON k.id=n.key_id
         WHERE n.alert_enabled=1 AND k.last_sync_at IS NOT NULL`,
      )
      .all() as unknown as NotifierRow[];
    const due = rows.filter((row) => {
      const limit = limitOf(getKey(row.key_id));
      return (
        limit.budget > 0 &&
        limit.remaining <= row.alert_threshold &&
        (!row.last_alert_at || Date.now() - Date.parse(row.last_alert_at) > 24 * 3600000)
      );
    });
    for (const group of groupByTarget(due)) {
      const link = pageUrl('portal');
      const seenPools = new Set<string>();
      const entries = group.rows
        .map((row) => ({ row, key: getKey(row.key_id) }))
        .filter(({ key }) => !key.pool_id || (!seenPools.has(key.pool_id) && !!seenPools.add(key.pool_id)));
      const spec: CardSpec = {
        title: `⚠️ 余额预警 · ${entries.length} ${seenPools.size ? '项额度' : '个 Key'}低于预警线`,
        template: 'red',
        intro: '你的 Key 剩余额度已低于设定的预警线，请注意用量或联系管理员追加预算。',
        items: entries.map(({ row, key }) => {
          const limit = limitOf(key);
          return {
            title: key.pool_id ? `额度池「${key.pool_name}」` : key.name,
            subtitle: key.pool_id ? `${key.masked_key} 等 ${key.pool_keys} 个 Key 共享` : key.masked_key,
            fields: [
              {
                label: '剩余额度',
                value: remainingText(
                  amount(limit.remaining),
                  amount(limit.budget),
                  key.currency,
                  amount(row.alert_threshold),
                ),
              },
              { label: '预警线', value: cardMoney(amount(row.alert_threshold), key.currency) },
              {
                label: '已用 / 预算',
                value: `${cardMoney(amount(limit.used), key.currency)} / ${cardMoney(amount(limit.budget), key.currency)}`,
              },
              { label: '预算使用', value: usageBar(limit.used, limit.budget) },
            ],
          };
        }),
        notes: ['同一 Key 24 小时内最多提醒一次。剩余额度是团队内部预算，不是官方钱包余额。'],
        ...(link ? { link: { text: '查看我的用量', url: link } } : {}),
      };
      if (await deliver(group, 'portal_balance', spec)) {
        const at = new Date().toISOString();
        for (const row of group.rows)
          db.prepare('UPDATE key_notifiers SET last_alert_at=? WHERE key_id=?').run(at, row.key_id);
      }
    }
  } finally {
    checking = false;
  }
}
const dailyAttempts = new Map<string, number>();
/** Daily usage report for portal configs, in Beijing time, once per day, retried every 5 minutes. */
export async function portalDailyTick(now = new Date()): Promise<void> {
  const today = dateInZone(now, TIMEZONE);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const clock = ['hour', 'minute'].map((type) => parts.find((p) => p.type === type)!.value).join(':');
  const due = (
    db
      .prepare(
        'SELECT * FROM key_notifiers WHERE daily_enabled=1 AND (last_daily_date IS NULL OR last_daily_date<>?)',
      )
      .all(today) as unknown as NotifierRow[]
  ).filter((row) => clock >= row.daily_time);
  const date = addDays(today, -1);
  const usage = db.prepare('SELECT cost,requests FROM usage_daily WHERE key_id=? AND date=?');
  const dayEnd = Date.parse(`${today}T00:00:00+08:00`);
  for (const group of groupByTarget(due)) {
    const attemptKey = group.rows
      .map((row) => row.key_id)
      .sort()
      .join(',');
    if (now.getTime() - (dailyAttempts.get(attemptKey) ?? 0) < 5 * 60000) continue;
    dailyAttempts.set(attemptKey, now.getTime());
    let pending = 0;
    const days = group.rows.map((row) => {
      const key = getKey(row.key_id);
      const day = (usage.get(key.id, date) as { cost: number; requests: number } | undefined) ?? {
        cost: 0,
        requests: 0,
      };
      const late = !key.last_sync_at || Date.parse(key.last_sync_at) < dayEnd;
      if (late) pending++;
      return { key, day, late };
    });
    const totals = new Map<string, number>();
    for (const { key, day } of days) totals.set(key.currency, (totals.get(key.currency) ?? 0) + day.cost);
    const link = pageUrl('portal');
    const spec: CardSpec = {
      title: `📊 我的用量日报 · ${date}`,
      template: 'blue',
      stats: [
        ...[...totals].map(([currency, cost]) => ({
          label: `昨日消费（${currency}）`,
          value: `**${cardMoney(amount(cost), currency)}**`,
        })),
        { label: '请求次数', value: `**${count(days.reduce((n, d) => n + d.day.requests, 0))}**` },
      ],
      items: days.map(({ key, day, late }) => {
        const limit = limitOf(key);
        return {
          title: key.name,
          subtitle: key.pool_id
            ? `${key.masked_key} · 共享额度池「${key.pool_name}」（${key.pool_keys} 个 Key）`
            : key.masked_key,
          fields: [
            {
              label: '昨日消费',
              value: `**${cardMoney(amount(day.cost), key.currency)}**${late ? ` ${color('待更新', 'grey')}` : ''}`,
            },
            { label: '请求次数', value: count(day.requests) },
            {
              label: key.pool_id ? '额度池剩余' : '剩余额度',
              value: remainingText(amount(limit.remaining), amount(limit.budget), key.currency),
            },
            { label: '预算使用', value: usageBar(limit.used, limit.budget) },
          ],
        };
      }),
      notes: [
        '统计口径：北京时间昨日，按官方同步数据。剩余额度是团队内部预算，不是官方钱包余额。',
        ...(pending ? [`⚠️ ${pending} 个 Key 尚未完成该日同步，金额为当前已记录值。`] : []),
      ],
      ...(link ? { link: { text: '查看用量详情', url: link } } : {}),
    };
    if (await deliver(group, 'portal_daily', spec))
      for (const row of group.rows)
        db.prepare('UPDATE key_notifiers SET last_daily_date=? WHERE key_id=?').run(today, row.key_id);
  }
}
