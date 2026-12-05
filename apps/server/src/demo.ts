import { randomUUID } from 'node:crypto';
import { db, transaction, audit } from './db.js';
import { config } from './config.js';
import { createUser } from './auth.js';
import { encrypt, fingerprint, money } from './security.js';
import { dateInZone, addDays } from './queries.js';
export function seedDemo(): void {
  if (!config.demo || db.prepare('SELECT id FROM users LIMIT 1').get()) return;
  transaction(() => {
    createUser('admin', 'DemoAdmin2026!', '管理员', 'admin');
    const partner = createUser('partner', 'DemoPartner2026!', '林合伙人');
    const other = createUser('designer', 'DemoDesigner2026!', '设计团队');
    const today = dateInZone(),
      now = new Date().toISOString();
    const accountIds = [randomUUID(), randomUUID()];
    const accountStmt = db.prepare(
      `INSERT INTO accounts (id,name,email,api_key,user_token,masked_key,tracking_from,currency,balance,granted_balance,topped_up_balance,last_sync_at,sync_status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    accountIds.forEach((id, index) =>
      accountStmt.run(
        id,
        ['DeepSeek 主账号', '研发专用账号'][index],
        ['team@example.com', 'dev@example.com'][index],
        encrypt('demo-key-not-real'),
        encrypt('demo-token-not-real'),
        'sk-••••demo',
        addDays(today, -59),
        'CNY',
        money(index ? 386.42 : 1280.85),
        money(index ? 0 : 100),
        money(index ? 386.42 : 1180.85),
        now,
        'ok',
        now,
      ),
    );
    const keyStmt = db.prepare(
      'INSERT INTO api_keys (id,account_id,name,official_key_name,key_hash,masked_key,owner_id,budget,alert_threshold,last_sync_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    );
    const usage = db.prepare('INSERT INTO usage_daily VALUES (?,?,?,?,?,?,?)');
    ['日常编程', '产品实验', '设计工作流', '团队公共额度'].forEach((name, index) => {
      const id = randomUUID(),
        raw = `sk-demo-key-${index}-for-preview-only`;
      keyStmt.run(
        id,
        accountIds[index > 1 ? 1 : 0],
        name,
        `demo-${index}`,
        fingerprint(raw),
        `sk-••••000${index}`,
        index < 2 ? partner.id : index === 2 ? other.id : null,
        money([300, 200, 150, 100][index]),
        money(25),
        now,
        now,
      );
      for (let day = 59; day >= 0; day--) {
        const cost = Number(
          (
            Math.max(0.12, Math.sin((day + index * 7) * 0.45) * 1.5 + 2.1 + index * 0.3) *
            (day === 0 ? 0.45 : 1)
          ).toFixed(6),
        );
        usage.run(
          id,
          addDays(today, -day),
          money(cost),
          Math.round(cost * 190000),
          Math.round(cost * 32000),
          Math.round(cost * 85000),
          Math.round(cost * 26),
        );
      }
    });
    audit('system', 'demo_seed', '演示数据：不连接任何官方账号，通知仅由用户主动测试触发');
  });
}
