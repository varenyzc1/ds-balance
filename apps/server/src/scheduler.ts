import { db, getSetting, setSetting } from './db.js';
import { config } from './config.js';
import { syncAll } from './sync.js';
import { checkBalanceAlerts, storedNotifications, sendDailyReport } from './notifications.js';
import { checkPortalAlerts, portalDailyTick } from './portalNotify.js';
import { dateInZone } from './queries.js';
import { defaultSettings } from './app.js';
import type { AppSettings } from '@ds-balance/shared';
let running = false,
  lastSync = 0,
  lastDailyAttempt = 0;
export async function schedulerTick(now = new Date()): Promise<void> {
  if (running || config.demo) return;
  running = true;
  try {
    const settings = getSetting<AppSettings>('app', defaultSettings);
    if (now.getTime() - lastSync >= settings.syncIntervalMinutes * 60000) {
      lastSync = now.getTime();
      await syncAll();
      await checkBalanceAlerts().catch(() => {});
      await checkPortalAlerts().catch(() => {});
    }
    // Users' own Feishu daily reports (portal); failures are recorded per config and retried.
    await portalDailyTick(now).catch(() => {});
    const notifications = storedNotifications();
    const localDate = dateInZone(now, notifications.timezone);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: notifications.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const clock = ['hour', 'minute'].map((type) => parts.find((p) => p.type === type)!.value).join(':');
    if (
      notifications.dailyEnabled &&
      notifications.appId &&
      notifications.appSecret &&
      notifications.chatId &&
      notifications.lastDailyDate !== localDate &&
      clock >= notifications.dailyTime &&
      now.getTime() - lastDailyAttempt >= 5 * 60000
    ) {
      lastDailyAttempt = now.getTime();
      // Fresh data before scheduled daily report; upstream failures are noted in the report.
      if (now.getTime() - lastSync > 5 * 60000) {
        lastSync = now.getTime();
        await syncAll();
      }
      try {
        await sendDailyReport();
        setSetting('notifications', { ...storedNotifications(), lastDailyDate: localDate });
      } catch {
        /* Retry in five minutes; detailed failure persisted by sender. */
      }
    }
    const cutoff = new Date(now.getTime() - settings.retentionDays * 86400000).toISOString();
    db.prepare('DELETE FROM sessions WHERE expires_at<?').run(now.toISOString());
    db.prepare('DELETE FROM notification_logs WHERE created_at<?').run(cutoff);
    db.prepare('DELETE FROM audit_logs WHERE created_at<?').run(cutoff);
    // Usage history is retained: deleting it would incorrectly increase allocated balances.
  } finally {
    running = false;
  }
}
export function startScheduler(): () => void {
  const tick = () => {
    schedulerTick().catch((error) =>
      console.error('[scheduler]', error instanceof Error ? error.name : 'unknown'),
    );
  };
  const timer = setInterval(tick, 30000);
  timer.unref();
  queueMicrotask(tick);
  return () => clearInterval(timer);
}
