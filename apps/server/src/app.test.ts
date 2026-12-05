import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import supertest from 'supertest';
const temp = mkdtempSync(path.join(os.tmpdir(), 'ds-balance-test-'));
process.env.DATA_DIR = temp;
process.env.DEMO_MODE = 'false';
const { createApp } = await import('./app.js');
const { db } = await import('./db.js');
const { dateInZone } = await import('./queries.js');
const { syncAccount } = await import('./sync.js');
const { checkBalanceAlerts } = await import('./notifications.js');
const originalFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = originalFetch;
  db.close();
  assert.equal(path.dirname(temp), os.tmpdir());
  assert.ok(path.basename(temp).startsWith('ds-balance-test-'));
  rmSync(temp, { recursive: true });
});
const app = createApp();
const admin = supertest.agent(app);
let adminCsrf = '';
/** The admin view of one key (members no longer have their own API). */
const adminKey = async (id: string) =>
  (await admin.get('/api/admin/keys')).body.find((k: { id: string }) => k.id === id);
const secretApiKey = 'sk-real-secret-api-key-12345';
const secretToken = 'official-user-token-test-secret';
const today = dateInZone();
let broken = false,
  sent = 0,
  feishuTokenRequests = 0,
  lastCard: {
    header: { title: { content: string }; template: string };
    elements: Record<string, unknown>[];
  } | null = null;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('https://open.feishu.cn/open-apis/')) {
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.endsWith('/auth/v3/tenant_access_token/internal')) {
      const body = JSON.parse(String(init?.body));
      feishuTokenRequests++;
      return body.app_id === 'cli_testapp00001' && body.app_secret === 'feishu-app-secret-123'
        ? reply({ code: 0, msg: 'ok', tenant_access_token: 't-test-tenant-token', expire: 7200 })
        : reply({ code: 10014, msg: 'app secret invalid' }, 400);
    }
    if (new Headers(init?.headers).get('authorization') !== 'Bearer t-test-tenant-token')
      return reply({ code: 99991663, msg: 'token invalid' }, 400);
    if (url.includes('/im/v1/chats'))
      return reply({
        code: 0,
        data: { items: [{ chat_id: 'oc_teamchat0001', name: '研发群' }], has_more: false },
      });
    if (url.includes('/im/v1/messages?receive_id_type=chat_id')) {
      const body = JSON.parse(String(init?.body));
      if (body.receive_id !== 'oc_teamchat0001') return reply({ code: 230002, msg: 'bot not in chat' }, 400);
      assert.equal(body.msg_type, 'interactive');
      lastCard = JSON.parse(body.content);
      assert.ok(lastCard!.header.title.content);
      sent++;
      return reply({ code: 0, data: { message_id: 'om_1' } });
    }
  }
  if (url.includes('/api/v0/users/get_user_summary'))
    return new Response(
      JSON.stringify({
        code: 0,
        data: {
          biz_code: 0,
          biz_data: {
            normal_wallets: [{ currency: 'CNY', balance: '190' }],
            bonus_wallets: [{ currency: 'CNY', balance: '10' }],
          },
        },
      }),
      { headers: { 'Content-Type': 'application/json' } },
    );
  if (url.includes('/user/balance'))
    return new Response(
      JSON.stringify({
        balance_infos: [
          { currency: 'CNY', total_balance: '200', granted_balance: '10', topped_up_balance: '190' },
        ],
      }),
    );
  if (url.includes('/api/v0/users/get_api_keys'))
    return new Response(
      JSON.stringify({
        code: 0,
        data: {
          biz_code: 0,
          biz_data: {
            api_keys: [
              { name: 'alice-main', tracking_id: 'track-alice', sensitive_id: 'sk-ali********main' },
              { name: 'auto-imported', tracking_id: 'track-auto', sensitive_id: 'sk-aut********auto' },
            ],
          },
        },
      }),
      { headers: { 'Content-Type': 'application/json' } },
    );
  if (url.includes('/usage/by_api_key/')) {
    if (broken) return new Response('unexpected upstream schema');
    const parsed = new URL(url);
    const start = Number(parsed.searchParams.get('start'));
    const end = Number(parsed.searchParams.get('end'));
    const times: number[] = [];
    for (let time = start; time < end; time += 86400) times.push(time);
    const key = { name: 'alice-main', tracking_id: 'track-alice' };
    const biz = url.includes('/amount')
      ? {
          series: [
            {
              api_key: key,
              model: 'deepseek-chat',
              buckets: times.map((time) => ({
                time,
                usage: { PROMPT_CACHE_MISS_TOKEN: 1000, COMPLETION_TOKEN: 500, REQUEST: 2 },
              })),
            },
          ],
        }
      : {
          data: [
            {
              currency: 'CNY',
              series: [
                {
                  api_key: key,
                  model: 'deepseek-chat',
                  buckets: times.map((time) => ({ time, cost: '0.002' })),
                },
              ],
            },
          ],
        };
    return new Response(JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: biz } }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  throw new Error('Unexpected external request');
}) as typeof fetch;

test('full API workflow preserves scoped access, exact accounting, secret protection and notifications', async (t) => {
  await t.test('first-run setup and authentication protection', async () => {
    assert.equal((await admin.get('/api/setup')).body.needsSetup, true);
    await supertest(app).get('/api/dashboard').expect(401);
    const setup = await admin
      .post('/api/setup')
      .send({ username: 'admin', password: 'AdminPass2026!', displayName: '管理员' })
      .expect(201);
    adminCsrf = setup.body.csrfToken;
    assert.equal(setup.body.user.role, 'admin');
    assert.ok(!('password_hash' in setup.body.user));
    await supertest(app)
      .post('/api/setup')
      .send({ username: 'other', password: 'OtherPass2026!', displayName: '其他' })
      .expect(409);
    await admin.post('/api/admin/users').send({ displayName: 'Alice' }).expect(403);
    await admin
      .post('/api/admin/users')
      .set('X-CSRF-Token', adminCsrf)
      .set('Origin', 'https://attacker.example')
      .send({ displayName: 'Alice' })
      .expect(403);
  });
  let aliceId = '',
    bobId = '',
    accountId = '',
    keyId = '';
  await t.test('create key owners, encrypted account credentials and budget allocation', async () => {
    const alice = await admin
      .post('/api/admin/users')
      .set('X-CSRF-Token', adminCsrf)
      .send({ displayName: 'Alice' })
      .expect(201);
    aliceId = alice.body.id;
    assert.equal(alice.body.role, 'user');
    bobId = (
      await admin
        .post('/api/admin/users')
        .set('X-CSRF-Token', adminCsrf)
        .send({ displayName: 'Bob' })
        .expect(201)
    ).body.id;
    const a = await admin
      .post('/api/admin/accounts')
      .set('X-CSRF-Token', adminCsrf)
      .send({ name: '主账号', apiKey: secretApiKey, userToken: secretToken, trackingFrom: today })
      .expect(201);
    accountId = a.body.id;
    assert.ok(!JSON.stringify(a.body).includes(secretApiKey));
    assert.ok(!JSON.stringify(a.body).includes(secretToken));
    const row = db.prepare('SELECT api_key,user_token FROM accounts WHERE id=?').get(accountId) as {
      api_key: string;
      user_token: string;
    };
    assert.notEqual(row.api_key, secretApiKey);
    assert.notEqual(row.user_token, secretToken);
    const k = await admin
      .post('/api/admin/keys')
      .set('X-CSRF-Token', adminCsrf)
      .send({
        accountId,
        name: 'Alice的key',
        officialKeyName: 'alice-main',
        apiKey: 'sk-alice-secret-key-54321',
        ownerId: aliceId,
        budget: 100,
        alertThreshold: 101,
      })
      .expect(201);
    keyId = k.body.id;
    assert.equal(k.body.remaining, 100);
    await admin
      .post('/api/admin/keys')
      .set('X-CSRF-Token', adminCsrf)
      .send({ accountId, name: '重复', officialKeyName: 'alice-main', budget: 2 })
      .expect(409);
    await admin.delete(`/api/admin/accounts/${accountId}`).set('X-CSRF-Token', adminCsrf).expect(409);
  });
  await t.test('only administrators can sign in; members and owners are rejected', async () => {
    const { hashPassword } = await import('./security.js');
    // A member account left over from the old login-based user portal.
    db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?)').run(
      'legacy-member',
      'legacy',
      'Legacy',
      hashPassword('LegacyPass2026!'),
      'user',
      new Date().toISOString(),
    );
    const legacy = await supertest(app)
      .post('/api/auth/login')
      .send({ username: 'legacy', password: 'LegacyPass2026!' })
      .expect(403);
    assert.match(legacy.body.error, /用户端/);
    // An old session of that member no longer authenticates anything.
    const { issueSession } = await import('./auth.js');
    const fake = { cookie: () => undefined } as unknown as import('express').Response;
    let cookie = '';
    (fake as unknown as { cookie: (n: string, v: string) => void }).cookie = (_n, v) => (cookie = v);
    issueSession(db.prepare("SELECT * FROM users WHERE id='legacy-member'").get() as never, fake);
    await supertest(app).get('/api/auth/me').set('Cookie', `ds_session=${cookie}`).expect(401);
    await supertest(app).get('/api/dashboard').set('Cookie', `ds_session=${cookie}`).expect(401);
    db.prepare("DELETE FROM users WHERE id='legacy-member'").run();
    // Owners have no password at all.
    const owner = db.prepare('SELECT username FROM users WHERE id=?').get(aliceId) as { username: string };
    await supertest(app).post('/api/auth/login').send({ username: owner.username, password: '' }).expect(400);
    await supertest(app)
      .post('/api/auth/login')
      .send({ username: owner.username, password: 'x' })
      .expect(401);
    // The member endpoints are gone.
    await admin.get('/api/keys').expect(404);
    await admin
      .post('/api/keys/claim')
      .set('X-CSRF-Token', adminCsrf)
      .send({ apiKey: 'sk-x-1234567890' })
      .expect(404);
  });
  await t.test('official usage synchronization is idempotent, precise and atomic on failure', async () => {
    const first = await syncAccount(accountId);
    assert.equal(first.ok, true, first.message);
    let key = await adminKey(keyId);
    assert.equal(key.used, 0.002);
    assert.equal(key.remaining, 99.998);
    const repeat = await syncAccount(accountId);
    assert.equal(repeat.ok, true);
    key = await adminKey(keyId);
    assert.equal(key.used, 0.002);
    const usage = (await admin.get(`/api/usage?from=${today}&to=${today}&keyId=${keyId}`)).body;
    assert.equal(usage.totals.cost, 0.002);
    assert.equal(usage.totals.requests, 2);
    assert.equal(usage.totals.inputTokens, 1000);
    broken = true;
    const failed = await syncAccount(accountId);
    assert.equal(failed.ok, false);
    // An unreadable usage response means the upstream contract changed, not that the token expired.
    assert.equal(failed.errorKind, 'schema');
    const brokenAccount = (await admin.get('/api/admin/accounts')).body.find(
      (a: { id: string }) => a.id === accountId,
    );
    assert.equal(brokenAccount.syncErrorKind, 'schema');
    broken = false;
    assert.equal((await adminKey(keyId)).used, 0.002);
    await admin.get('/api/usage?from=2026-02-30&to=2026-03-01').expect(400);
  });
  await t.test('partial edits preserve currency, alert threshold and monitoring state', async () => {
    const usd = await admin
      .post('/api/admin/accounts')
      .set('X-CSRF-Token', adminCsrf)
      .send({ name: 'USD account', apiKey: '{{SECRET_6cogbjri}}', currency: 'USD' })
      .expect(201);
    const renamed = await admin
      .patch(`/api/admin/accounts/${usd.body.id}`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ name: 'renamed' })
      .expect(200);
    assert.equal(renamed.body.currency, 'USD');
    await admin
      .patch(`/api/admin/keys/${keyId}`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ enabled: false, alertThreshold: 3 })
      .expect(200);
    const edited = await admin
      .patch(`/api/admin/keys/${keyId}`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ name: 'Alice的key' })
      .expect(200);
    assert.equal(edited.body.enabled, false);
    assert.equal(edited.body.alertThreshold, 3);
    await admin
      .patch(`/api/admin/keys/${keyId}`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ enabled: true, alertThreshold: 101 })
      .expect(200);
    await admin
      .post('/api/admin/keys')
      .set('X-CSRF-Token', adminCsrf)
      .send({ accountId: usd.body.id, name: 'USD key', officialKeyName: 'usd', ownerId: aliceId, budget: 20 })
      .expect(201);
    const mixed = (await admin.get('/api/usage')).body;
    assert.equal(mixed.currency, 'MIXED');
    assert.equal(mixed.totals.cost, 0);
    assert.equal(mixed.byCurrency.length, 2);
    const filtered = (await admin.get('/api/usage?currency=CNY')).body;
    assert.equal(filtered.currency, 'CNY');
    assert.ok(filtered.byKey.every((k: { currency: string }) => k.currency === 'CNY'));
    assert.equal(filtered.totals.cost, 0.002);
  });
  await t.test('backfills longer than one year are segmented without losing history', async () => {
    const start = new Date(Date.parse(today + 'T00:00:00Z') - 400 * 86400000).toISOString().slice(0, 10);
    db.prepare('UPDATE accounts SET tracking_from=? WHERE id=?').run(start, accountId);
    db.prepare('UPDATE api_keys SET last_sync_at=NULL WHERE account_id=?').run(accountId);
    const result = await syncAccount(accountId);
    assert.equal(result.ok, true, result.message);
    const key = await adminKey(keyId);
    assert.equal(key.used, 0.802);
  });
  await t.test(
    'notifications go through a Feishu app (App ID / Secret), protect the secret and deduplicate alerts',
    async () => {
      const base = { enabled: true, dailyEnabled: true, dailyTime: '09:00', timezone: 'Asia/Shanghai' };
      const put = (body: object) =>
        admin
          .put('/api/admin/notifications')
          .set('X-CSRF-Token', adminCsrf)
          .send({ ...base, ...body });
      await put({ appId: 'not-an-app-id', appSecret: 'x', chatId: 'oc_teamchat0001' }).expect(400);
      await put({ appId: 'cli_testapp00001', appSecret: 'feishu-app-secret-123' }).expect(400); // no chat yet
      // Wrong secret: chat listing reports Feishu's error without echoing the secret.
      const denied = await admin
        .post('/api/admin/notifications/chats')
        .set('X-CSRF-Token', adminCsrf)
        .send({ appId: 'cli_testapp00001', appSecret: 'wrong-secret' })
        .expect(502);
      assert.match(denied.body.error, /App Secret/);
      assert.ok(!JSON.stringify(denied.body).includes('wrong-secret'));
      const chats = await admin
        .post('/api/admin/notifications/chats')
        .set('X-CSRF-Token', adminCsrf)
        .send({ appId: 'cli_testapp00001', appSecret: 'feishu-app-secret-123' })
        .expect(200);
      assert.deepEqual(chats.body, [{ chatId: 'oc_teamchat0001', name: '研发群' }]);
      const result = await put({
        domain: 'feishu',
        appId: 'cli_testapp00001',
        appSecret: 'feishu-app-secret-123',
        chatId: 'oc_teamchat0001',
        chatName: '研发群',
      }).expect(200);
      assert.equal(result.body.hasAppSecret, true);
      assert.equal(result.body.chatName, '研发群');
      assert.ok(!JSON.stringify(result.body).includes('feishu-app-secret-123'));
      const stored = db.prepare("SELECT value FROM settings WHERE key='notifications'").get() as {
        value: string;
      };
      assert.ok(!stored.value.includes('feishu-app-secret-123'), 'secret must be encrypted at rest');
      // Saved secret is reused for listing chats of the same app.
      await admin.post('/api/admin/notifications/chats').set('X-CSRF-Token', adminCsrf).send({}).expect(200);
      await admin.post('/api/admin/notifications/test').set('X-CSRF-Token', adminCsrf).expect(200);
      assert.equal(sent, 1);
      const tokensBefore = feishuTokenRequests;
      await Promise.all([checkBalanceAlerts(), checkBalanceAlerts()]);
      assert.equal(sent, 2);
      await checkBalanceAlerts();
      assert.equal(sent, 2);
      await admin.post('/api/admin/notifications/daily').set('X-CSRF-Token', adminCsrf).expect(200);
      assert.equal(sent, 3);
      assert.equal(feishuTokenRequests, tokensBefore, 'tenant token is cached between messages');
      assert.equal((await admin.get('/api/admin/notifications/logs')).body.length, 3);
      // Switching to another app drops the old secret instead of pairing it with the new App ID.
      await put({ appId: 'cli_otherapp0002' }).expect(400);
      await put({ appId: 'cli_testapp00001' }).expect(200);
      assert.equal((await admin.get('/api/admin/notifications')).body.hasAppSecret, true);
    },
  );
  await t.test('daily scheduler sends once per local day after the configured time', async () => {
    const { schedulerTick } = await import('./scheduler.js');
    await admin
      .put('/api/admin/notifications')
      .set('X-CSRF-Token', adminCsrf)
      .send({ enabled: true, dailyEnabled: true, dailyTime: '00:00', timezone: 'Asia/Shanghai' })
      .expect(200);
    const now = new Date(today + 'T13:00:00+08:00');
    await schedulerTick(now);
    // The tick syncs first: the misconfigured USD account fails and the admin group is told once,
    // then the daily report goes out.
    assert.equal(sent, 5);
    assert.equal(lastCard!.header.template, 'blue');
    const kinds = (await admin.get('/api/admin/notifications/logs')).body.map(
      (l: { kind: string }) => l.kind,
    );
    assert.ok(kinds.includes('sync_error'));
    assert.equal((await admin.get('/api/admin/notifications')).body.lastDailyDate, today);
    await schedulerTick(new Date(now.getTime() + 60000));
    assert.equal(sent, 5);
  });
  await t.test('successful logins from one team IP do not exhaust the failed-login allowance', async () => {
    for (let index = 0; index < 22; index++) {
      await supertest(app)
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'AdminPass2026!' })
        .expect(200);
    }
  });
  await t.test(
    'owners can be renamed and deleted; deleting unassigns their keys; logout ends the session',
    async () => {
      const renamed = await admin
        .patch(`/api/admin/users/${aliceId}`)
        .set('X-CSRF-Token', adminCsrf)
        .send({ displayName: 'Alice Wang' })
        .expect(200);
      assert.equal(renamed.body.displayName, 'Alice Wang');
      assert.equal((await adminKey(keyId)).ownerName, 'Alice Wang');
      await admin.delete(`/api/admin/users/${bobId}`).set('X-CSRF-Token', adminCsrf).expect(200);
      await admin.delete(`/api/admin/users/${bobId}`).set('X-CSRF-Token', adminCsrf).expect(404);
      // Administrators are not owners and cannot be deleted through this endpoint.
      const me = (await admin.get('/api/auth/me')).body.user.id;
      await admin.delete(`/api/admin/users/${me}`).set('X-CSRF-Token', adminCsrf).expect(404);
      const second = supertest.agent(app);
      const login = await second
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'AdminPass2026!' })
        .expect(200);
      await second.post('/api/auth/logout').set('X-CSRF-Token', login.body.csrfToken).expect(200);
      await second.get('/api/auth/me').expect(401);
      const audit = await admin.get('/api/admin/audit');
      assert.ok(audit.body.length > 5);
      assert.ok(!JSON.stringify(audit.body).includes(secretApiKey));
    },
  );
});

test('browser login is admin-only and reports when it cannot open a window', async () => {
  const anonymous = await supertest(app).get('/api/admin/accounts/browser-login');
  assert.equal(anonymous.status, 401);
  process.env.BROWSER_LOGIN = 'false';
  try {
    const status = await admin.get('/api/admin/accounts/browser-login');
    assert.deepEqual(status.body.available, false);
    assert.match(status.body.reason, /BROWSER_LOGIN=false/);
    const start = await admin
      .post('/api/admin/accounts/browser-login')
      .set('X-CSRF-Token', adminCsrf)
      .send({});
    assert.equal(start.status, 409);
    const missing = await admin.get('/api/admin/accounts/browser-login/unknown');
    assert.equal(missing.status, 404);
  } finally {
    delete process.env.BROWSER_LOGIN;
  }
});

test('sync mirrors official keys that were never registered, without budget or alerts', async () => {
  const row = db
    .prepare(
      "SELECT budget, enabled, alert_threshold, owner_id, masked_key FROM api_keys WHERE official_key_name='auto-imported'",
    )
    .get() as
    | {
        budget: number;
        enabled: number;
        alert_threshold: number;
        owner_id: string | null;
        masked_key: string;
      }
    | undefined;
  assert.ok(row, 'official key should be imported during sync');
  assert.equal(row.budget, 0);
  assert.equal(row.enabled, 0);
  assert.equal(row.alert_threshold, 0);
  assert.equal(row.owner_id, null);
  assert.doesNotMatch(row.masked_key, /aut\*{8}auto/);
});

test('daily usage points carry a per-key breakdown that adds up to the day total', async () => {
  const response = await admin.get(`/api/usage?from=${today}&to=${today}&currency=CNY`);
  assert.equal(response.status, 200);
  const point = response.body.series.at(-1);
  assert.ok(Array.isArray(point.byKey));
  assert.ok(point.byKey.length > 0);
  const sum = point.byKey.reduce((n: number, k: { cost: number }) => n + k.cost, 0);
  assert.ok(Math.abs(sum - point.cost) < 1e-6);
  assert.ok(point.byKey.every((k: { name: string; requests: number }) => k.name && k.requests >= 0));
});

test('usage response includes per-model daily detail stored during sync', async () => {
  const response = await admin.get(`/api/usage?from=${today}&to=${today}&currency=CNY`);
  assert.equal(response.status, 200);
  const models = response.body.models as {
    model: string;
    requests: number;
    cost: number;
    series: { cacheHitTokens: number; cacheMissTokens: number; outputTokens: number; requests: number }[];
  }[];
  assert.ok(models.length > 0);
  assert.equal(models[0]!.model, 'deepseek-chat');
  const day = models[0]!.series.at(-1)!;
  assert.equal(
    day.cacheMissTokens + day.cacheHitTokens,
    1000 * response.body.byKey.filter((k: { requests: number }) => k.requests > 0).length,
  );
  assert.ok(response.body.series.at(-1).byModel.some((m: { name: string }) => m.name === 'deepseek-chat'));
});

test('dashboard reports the earliest synced day for the 「全部」 range, scoped to visible keys', async () => {
  const response = await admin.get('/api/dashboard');
  assert.equal(response.status, 200);
  const first = response.body.firstUsageDate as string | null;
  assert.match(first ?? '', /^\d{4}-\d{2}-\d{2}$/);
  const earliest = db.prepare('SELECT MIN(date) AS d FROM usage_daily').get() as { d: string };
  assert.equal(first, earliest.d);
});

test('user portal looks keys up by full value only, without login or other users’ data', async () => {
  const portal = supertest(app);
  assert.deepEqual((await portal.get('/api/portal/meta').expect(200)).body, { demo: false });
  // Anonymous visitors get nothing beyond the portal routes.
  await portal.get('/api/admin/accounts').expect(401);
  await portal.get('/api/portal/accounts').expect(404);
  // An admin session cookie on the same origin neither helps nor breaks a portal lookup (no CSRF needed).
  await admin
    .post('/api/portal/lookup')
    .send({ apiKeys: ['sk-alice-secret-key-54321'] })
    .expect(200);
  await portal.post('/api/portal/lookup').send({ apiKeys: [] }).expect(400);
  await portal
    .post('/api/portal/lookup')
    .send({ apiKeys: Array.from({ length: 21 }, (_, i) => `sk-too-many-keys-${i}`) })
    .expect(400);
  const response = await portal
    .post('/api/portal/lookup')
    .send({
      apiKeys: ['sk-alice-secret-key-54321', 'sk-not-registered-anywhere-1', ' sk-alice-secret-key-54321 '],
    })
    .expect(200);
  const body = response.body;
  assert.deepEqual(
    body.results.map((r: { status: string }) => r.status),
    ['ok', 'unknown', 'ok'],
  );
  assert.equal(body.keys.length, 1, 'duplicate submissions collapse to one key');
  const key = body.keys[0];
  assert.equal(key.name, 'Alice的key');
  const adminView = (await admin.get('/api/admin/keys')).body.find((k: { id: string }) => k.id === key.id);
  assert.equal(key.used, adminView.used);
  assert.equal(key.remaining, adminView.remaining);
  for (const hidden of [
    'ownerId',
    'ownerName',
    'accountId',
    'accountName',
    'officialKeyName',
    'alertThreshold',
  ])
    assert.ok(!(hidden in key), `${hidden} must not be exposed`);
  assert.ok(!JSON.stringify(body).includes('sk-alice-secret-key-54321'));
  assert.equal(body.usage.byKey.length, 1);
  assert.equal(body.usage.byKey[0].keyId, key.id);
  assert.match(body.firstUsageDate, /^\d{4}-\d{2}-\d{2}$/);
  // The admin 「监控」 switch only controls alerts; it does not hide the key from its holder.
  db.prepare('UPDATE api_keys SET enabled=0 WHERE id=?').run(key.id);
  try {
    const paused = (
      await portal
        .post('/api/portal/lookup')
        .send({ apiKeys: ['sk-alice-secret-key-54321'] })
        .expect(200)
    ).body;
    assert.equal(paused.results[0].status, 'ok');
    assert.equal(paused.keys.length, 1);
  } finally {
    db.prepare('UPDATE api_keys SET enabled=1 WHERE id=?').run(key.id);
  }
  // keyId of someone else's key is ignored instead of leaking it.
  const other = db.prepare('SELECT id FROM api_keys WHERE id<>? LIMIT 1').get(key.id) as { id: string };
  const scoped = (
    await portal
      .post('/api/portal/lookup')
      .send({ apiKeys: ['sk-alice-secret-key-54321'], keyId: other.id })
      .expect(200)
  ).body;
  assert.deepEqual(
    scoped.usage.byKey.map((k: { keyId: string }) => k.keyId),
    [key.id],
  );
  await portal
    .post('/api/portal/lookup')
    .set('Sec-Fetch-Site', 'cross-site')
    .send({ apiKeys: ['sk-alice-secret-key-54321'] })
    .expect(403);
});

test('user portal binds a sync-imported key (no fingerprint) after DeepSeek accepts the full key', async () => {
  const portal = supertest(app);
  const accountId = (
    db.prepare("SELECT account_id AS id FROM api_keys WHERE name='Alice的key'").get() as { id: string }
  ).id;
  const insert = db.prepare(
    `INSERT INTO api_keys (id,account_id,name,official_key_name,key_hash,masked_key,budget,enabled,alert_threshold,created_at)
     VALUES (?,?,?,?,NULL,?,?,0,0,?)`,
  );
  const real = 'sk-b1nd0000000000000000000000009999';
  insert.run(
    'imported-bind',
    accountId,
    '导入的Key',
    'imported-bind',
    'sk-b1n****9999',
    42_000_000,
    new Date().toISOString(),
  );
  insert.run('twin-a', accountId, '同掩码A', 'twin-a', 'sk-tw1****0000', 0, new Date().toISOString());
  insert.run('twin-b', accountId, '同掩码B', 'twin-b', 'sk-tw1****0000', 0, new Date().toISOString());
  const upstream = globalThis.fetch;
  const seen: string[] = [];
  let down = false;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (String(input) === 'https://api.deepseek.com/user/balance') {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      seen.push(auth);
      if (down) return new Response('busy', { status: 503 });
      return new Response('{}', { status: auth === `Bearer ${real}` ? 200 : 401 });
    }
    return upstream(input, init);
  }) as typeof fetch;
  try {
    const lookup = async (apiKey: string) =>
      (
        await portal
          .post('/api/portal/lookup')
          .send({ apiKeys: [apiKey] })
          .expect(200)
      ).body;
    // Same mask, but DeepSeek rejects it: nothing is bound.
    const forged = await lookup('sk-b1ndXXXXXXXXXXXXXXXXXXXXXXXX9999');
    assert.equal(forged.results[0].status, 'unknown');
    assert.equal(
      (db.prepare("SELECT key_hash FROM api_keys WHERE id='imported-bind'").get() as { key_hash: null })
        .key_hash,
      null,
    );
    // Upstream unavailable: reported as unverified, still unbound.
    down = true;
    assert.equal((await lookup(real)).results[0].status, 'unverified');
    down = false;
    // Genuine key: bound, visible with its budget although monitoring is off.
    const ok = await lookup(real);
    assert.equal(ok.results[0].status, 'ok');
    assert.equal(ok.keys[0].name, '导入的Key');
    assert.equal(ok.keys[0].budget, 42);
    // Afterwards the fingerprint answers directly, without calling DeepSeek.
    const calls = seen.length;
    assert.equal((await lookup(real)).results[0].status, 'ok');
    assert.equal(seen.length, calls);
    // Ambiguous masks are never bound, and never verified upstream.
    assert.equal((await lookup('sk-tw1n11111111111111111111110000')).results[0].status, 'unknown');
    assert.equal(seen.length, calls);
    // A key without any matching record never reaches DeepSeek either.
    await lookup('sk-nothing-matches-this-key-1234');
    assert.equal(seen.length, calls);
  } finally {
    globalThis.fetch = upstream;
    db.prepare("DELETE FROM api_keys WHERE id IN ('imported-bind','twin-a','twin-b')").run();
  }
});

test('user portal syncs a stale account from DeepSeek before answering, at most once per 5 minutes', async () => {
  const portal = supertest(app);
  const key = db
    .prepare('SELECT id,account_id FROM api_keys WHERE key_hash IS NOT NULL AND name=?')
    .get('Alice的key') as {
    id: string;
    account_id: string;
  };
  const lastSync = () =>
    (
      db.prepare('SELECT last_sync_at FROM accounts WHERE id=?').get(key.account_id) as {
        last_sync_at: string;
      }
    ).last_sync_at;
  const lookup = async () =>
    (
      await portal
        .post('/api/portal/lookup')
        .send({ apiKeys: ['sk-alice-secret-key-54321'] })
        .expect(200)
    ).body;
  // Fresh ledger: answered from the database, no sync.
  const fresh = lastSync();
  await lookup();
  assert.equal(lastSync(), fresh);
  // Stale ledger: synced first, so the lookup sees the new sync time.
  const stale = new Date(Date.now() - 10 * 60000).toISOString();
  db.prepare('UPDATE accounts SET last_sync_at=? WHERE id=?').run(stale, key.account_id);
  const body = await lookup();
  assert.ok(lastSync() > stale, 'stale account should be synced on lookup');
  assert.equal(body.syncWarning, undefined);
  assert.equal(body.keys[0].lastSyncAt > stale, true);
  // Failing upstream: reported, old ledger kept, and not retried on every lookup.
  db.prepare('UPDATE accounts SET last_sync_at=? WHERE id=?').run(stale, key.account_id);
  broken = true;
  try {
    const again = await lookup();
    assert.equal(lastSync(), stale, 'just synced from the portal; must not sync again within 5 minutes');
    assert.equal(again.syncWarning, undefined);
  } finally {
    broken = false;
  }
});

test('user portal reports a failed on-demand sync and still answers from the old ledger', async () => {
  const { fingerprint } = await import('./security.js');
  const portal = supertest(app);
  const key = db.prepare("SELECT id,account_id FROM api_keys WHERE name='USD key'").get() as {
    id: string;
    account_id: string;
  };
  const raw = 'sk-usd-portal-sync-failure-0001';
  db.prepare('UPDATE api_keys SET key_hash=? WHERE id=?').run(fingerprint(raw), key.id);
  const stale = new Date(Date.now() - 10 * 60000).toISOString();
  db.prepare('UPDATE accounts SET last_sync_at=? WHERE id=?').run(stale, key.account_id);
  broken = true;
  try {
    const body = (
      await portal
        .post('/api/portal/lookup')
        .send({ apiKeys: [raw] })
        .expect(200)
    ).body;
    assert.match(body.syncWarning, /未能从官方获取最新数据/);
    assert.equal(body.keys.length, 1);
    assert.equal(body.results[0].status, 'ok');
  } finally {
    broken = false;
    db.prepare('UPDATE api_keys SET key_hash=NULL WHERE id=?').run(key.id);
  }
});

test('portal users configure Feishu alerts and daily reports for their own keys only', async () => {
  const { checkPortalAlerts, portalDailyTick } = await import('./portalNotify.js');
  const portal = supertest(app);
  const alice = ['sk-alice-secret-key-54321'];
  const config = {
    domain: 'feishu',
    appId: 'cli_testapp00001',
    appSecret: 'feishu-app-secret-123',
    chatId: 'oc_teamchat0001',
    chatName: '研发群',
    alertEnabled: true,
    alertThreshold: 1000,
    dailyEnabled: true,
    dailyTime: '00:00',
  };
  // Unknown keys cannot read or write any config.
  await portal
    .post('/api/portal/notifier')
    .send({ apiKeys: ['sk-not-a-registered-key-000'] })
    .expect(404);
  const empty = (await portal.post('/api/portal/notifier').send({ apiKeys: alice }).expect(200)).body;
  assert.equal(empty.config, null);
  // Wrong secret: Feishu error is shown, secret is not echoed.
  const denied = await portal
    .post('/api/portal/notifier/chats')
    .send({ apiKeys: alice, domain: 'feishu', appId: config.appId, appSecret: 'wrong-secret' })
    .expect(502);
  assert.ok(!JSON.stringify(denied.body).includes('wrong-secret'));
  const chats = await portal
    .post('/api/portal/notifier/chats')
    .send({ apiKeys: alice, domain: 'feishu', appId: config.appId, appSecret: config.appSecret })
    .expect(200);
  assert.equal(chats.body[0].chatId, 'oc_teamchat0001');
  await portal
    .put('/api/portal/notifier')
    .send({ apiKeys: alice, config: { ...config, appSecret: '' } })
    .expect(400);
  await portal
    .put('/api/portal/notifier')
    .send({ apiKeys: alice, config: { ...config, alertEnabled: false, dailyEnabled: false } })
    .expect(400);
  const saved = (await portal.put('/api/portal/notifier').send({ apiKeys: alice, config }).expect(200)).body;
  assert.equal(saved.config.hasAppSecret, true);
  assert.equal(saved.config.alertThreshold, 1000);
  assert.ok(!JSON.stringify(saved).includes(config.appSecret));
  const stored = db.prepare('SELECT app_secret FROM key_notifiers').get() as { app_secret: string };
  assert.notEqual(stored.app_secret, config.appSecret);
  // Blank secret on a later save keeps the saved one for the same app.
  await portal
    .put('/api/portal/notifier')
    .send({ apiKeys: alice, config: { ...config, appSecret: '' } })
    .expect(200);
  const before = sent;
  await portal.post('/api/portal/notifier/test').send({ apiKeys: alice }).expect(200);
  assert.equal(sent, before + 1);
  assert.equal(lastCard!.header.template, 'green');
  // Alert: remaining budget is under the threshold → one message, then deduplicated for 24 h.
  await checkPortalAlerts();
  assert.equal(sent, before + 2);
  assert.equal(lastCard!.header.template, 'red');
  const alertText = JSON.stringify(lastCard);
  assert.match(alertText, /剩余额度/);
  assert.match(alertText, /<font color='red'>/);
  assert.ok(lastCard!.elements.some((e) => e.tag === 'div' && Array.isArray(e.fields)));
  await checkPortalAlerts();
  assert.equal(sent, before + 2);
  // Daily report once per Beijing day.
  const now = new Date(`${today}T10:00:00+08:00`);
  await portalDailyTick(now);
  assert.equal(sent, before + 3);
  assert.equal(lastCard!.header.template, 'blue');
  assert.match(lastCard!.header.title.content, /我的用量日报/);
  await portalDailyTick(new Date(now.getTime() + 10 * 60000));
  assert.equal(sent, before + 3);
  const logs = (await admin.get('/api/admin/notifications/logs')).body as { kind: string; status: string }[];
  assert.ok(logs.some((l) => l.kind === 'portal_daily' && l.status === 'sent'));
  // Delete removes the config.
  const removed = (await portal.delete('/api/portal/notifier').send({ apiKeys: alice }).expect(200)).body;
  assert.equal(removed.config, null);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM key_notifiers').get() as { c: number }).c, 0);
});

test('Feishu cards escape user text and render budget figures', async () => {
  const { buildCard, md, usageBar, remainingText, money } = await import('./feishuCards.js');
  assert.equal(
    md('**bold** <at id=all></at> [x](http://evil)'),
    '&#42;&#42;bold&#42;&#42; &#60;at id=all&#62;&#60;/at&#62; &#91;x&#93;&#40;http://evil&#41;',
  );
  assert.equal(money(0.0021, 'CNY'), '¥0.0021');
  assert.equal(money(12, 'USD'), '$12.00');
  assert.match(usageBar(95, 100), /<font color='red'>█{10}░{0} 95%<\/font>|█{9}░ 95%/);
  assert.match(usageBar(50, 100), /^█{5}░{5} 50%$/);
  assert.match(remainingText(5, 100, 'CNY', 10), /color='red'/);
  assert.match(remainingText(50, 100, 'CNY', 10), /color='green'/);
  const card = buildCard({
    title: 't',
    template: 'blue',
    items: [{ title: 'a*b', subtitle: 'sk-***', fields: [{ label: 'x', value: '1' }] }],
    notes: ['n'],
    link: { text: 'go', url: 'https://example.com/' },
  }) as { elements: { tag: string; text?: { content: string } }[] };
  assert.deepEqual(
    card.elements.map((e) => e.tag),
    ['hr', 'div', 'div', 'hr', 'note', 'action'],
  );
  assert.equal(card.elements[1]!.text!.content, "**a&#42;b**  <font color='grey'>sk-&#42;&#42;&#42;</font>");
});

test('rate limits see the client IP forwarded by a local reverse proxy', async () => {
  const { config } = await import('./config.js');
  assert.equal(config.trustProxy, 'loopback');
  // supertest connects over loopback, like nginx on the same host: X-Forwarded-For is honoured.
  const seen = await import('express').then(({ default: express }) => {
    const probe = express();
    probe.set('trust proxy', config.trustProxy);
    probe.get('/', (req, res) => res.json({ ip: req.ip }));
    return supertest(probe).get('/').set('X-Forwarded-For', '203.0.113.7');
  });
  assert.equal(seen.body.ip, '203.0.113.7');
  // Login failures from one client do not lock out another one behind the same proxy.
  for (let i = 0; i < 21; i++)
    await supertest(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.50')
      .send({ username: 'nobody', password: 'wrong' });
  const locked = await supertest(app)
    .post('/api/auth/login')
    .set('X-Forwarded-For', '203.0.113.50')
    .send({ username: 'nobody', password: 'wrong' });
  assert.equal(locked.status, 429);
  const other = await supertest(app)
    .post('/api/auth/login')
    .set('X-Forwarded-For', '203.0.113.51')
    .send({ username: 'nobody', password: 'wrong' });
  assert.equal(other.status, 401);
});

test('a failing official account is reported to the admin group once per 12 hours, then its recovery', async () => {
  const { notifySyncFailure, notifySyncRecovered } = await import('./notifications.js');
  const account = { id: 'acct-sync-alert', name: '测试账号' };
  const before = sent;
  await notifySyncFailure(account, 'DeepSeek 凭据无效或过期；平台接口需要 userToken', 'auth');
  assert.equal(sent, before + 1);
  assert.equal(lastCard!.header.template, 'red');
  assert.match(JSON.stringify(lastCard), /Token 可能已过期/);
  await notifySyncFailure(account, 'DeepSeek 凭据无效或过期；平台接口需要 userToken', 'auth');
  assert.equal(sent, before + 1, 'repeated failures within 12 hours are not re-sent');
  // A different kind of failure is reported at once: here the interface changed after a new login.
  await notifySyncFailure(account, 'DeepSeek 用量响应结构不支持', 'schema');
  assert.equal(sent, before + 2);
  assert.equal(lastCard!.header.template, 'orange');
  assert.match(lastCard!.header.title.content, /接口可能已调整/);
  assert.match(JSON.stringify(lastCard), /升级到最新版本/);
  await notifySyncRecovered(account);
  assert.equal(sent, before + 3);
  assert.equal(lastCard!.header.template, 'green');
  await notifySyncRecovered(account);
  assert.equal(sent, before + 3, 'recovery is only announced after a reported failure');
  // After recovery, a new failure is reported again right away.
  await notifySyncFailure(account, 'DeepSeek 接口 HTTP 500', 'network');
  assert.equal(sent, before + 4);
  assert.match(lastCard!.header.title.content, /暂时无法连接/);
  await notifySyncRecovered(account);
});

test('previous-period windows compare months with months and other ranges with the days before', async () => {
  const { previousWindow } = await import('./queries.js');
  assert.deepEqual(previousWindow('2026-12-01', '2026-12-06'), {
    from: '2026-11-01',
    to: '2026-11-06',
    label: '上月同期',
  });
  assert.deepEqual(previousWindow('2026-11-01', '2026-11-30'), {
    from: '2026-10-01',
    to: '2026-10-31',
    label: '上月',
  });
  // Month-to-date past the end of a shorter previous month stops at that month's last day.
  assert.deepEqual(previousWindow('2026-03-01', '2026-03-30'), {
    from: '2026-02-01',
    to: '2026-02-28',
    label: '上月同期',
  });
  assert.deepEqual(previousWindow('2026-12-06', '2026-12-06'), {
    from: '2026-12-05',
    to: '2026-12-05',
    label: '前一天',
  });
  assert.deepEqual(previousWindow('2026-11-30', '2026-12-06'), {
    from: '2026-11-23',
    to: '2026-11-29',
    label: '前 7 天',
  });
});

test('keys carry a spending forecast, usage a previous period, and budget changes a history', async () => {
  const { addDays } = await import('./queries.js');
  const { encrypt } = await import('./security.js');
  const accountId = 'acct-forecast';
  db.prepare(
    `INSERT INTO accounts (id,name,api_key,user_token,masked_key,tracking_from,currency,last_sync_at,sync_status,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    accountId,
    '预估账号',
    encrypt(''),
    encrypt(''),
    '用户 Token 接入',
    addDays(today, -20),
    'CNY',
    new Date().toISOString(),
    'ok',
    new Date().toISOString(),
  );
  const created = await admin
    .post('/api/admin/keys')
    .set('X-CSRF-Token', adminCsrf)
    .send({
      accountId,
      name: '预估 Key',
      officialKeyName: 'forecast-key',
      budget: 100,
      alertThreshold: 10,
      budgetNote: '初始预算',
    })
    .expect(201);
  const keyId = created.body.id as string;
  // No spending yet: nothing to extrapolate.
  assert.deepEqual(created.body.forecast, { dailyAverage: 0, days: 7, daysLeft: null, exhaustDate: null });
  const usage = db.prepare(
    'INSERT INTO usage_daily (key_id,date,cost,input_tokens,output_tokens,cache_hit_tokens,requests) VALUES (?,?,?,?,?,?,?)',
  );
  // Two yuan a day for the 13 days before today, one yuan so far today.
  for (let day = 13; day >= 1; day--) usage.run(keyId, addDays(today, -day), 2_000_000, 100, 50, 0, 3);
  usage.run(keyId, today, 1_000_000, 50, 25, 0, 1);
  db.prepare('UPDATE api_keys SET last_sync_at=? WHERE id=?').run(new Date().toISOString(), keyId);

  const key = await adminKey(keyId);
  assert.equal(key.remaining, 100 - 27);
  assert.deepEqual(key.forecast, {
    dailyAverage: 2,
    days: 7,
    daysLeft: 36,
    exhaustDate: addDays(today, 36),
  });

  const week = (
    await admin
      .get(`/api/usage?from=${addDays(today, -6)}&to=${today}&keyId=${keyId}&currency=CNY`)
      .expect(200)
  ).body;
  assert.equal(week.totals.cost, 13);
  assert.deepEqual(week.previous, {
    from: addDays(today, -13),
    to: addDays(today, -7),
    label: '前 7 天',
    cost: 14,
    requests: 21,
    tokens: 1050,
    complete: true,
  });
  // A window reaching back before the accounting start cannot say "there was no spending".
  const longer = (
    await admin
      .get(`/api/usage?from=${addDays(today, -19)}&to=${today}&keyId=${keyId}&currency=CNY`)
      .expect(200)
  ).body;
  assert.equal(longer.previous.complete, false);

  await admin
    .patch(`/api/admin/keys/${keyId}`)
    .set('X-CSRF-Token', adminCsrf)
    .send({ budget: 150, budgetNote: '追加 50' })
    .expect(200);
  await admin
    .patch(`/api/admin/keys/${keyId}`)
    .set('X-CSRF-Token', adminCsrf)
    .send({ name: '预估 Key（改名）' })
    .expect(200);
  const history = (await admin.get(`/api/admin/keys/${keyId}/budget-history`).expect(200)).body;
  assert.equal(history.length, 2, 'renaming does not touch the budget history');
  assert.deepEqual(
    history.map((h: { oldBudget: number | null; newBudget: number; note: string; actor: string }) => [
      h.oldBudget,
      h.newBudget,
      h.note,
      h.actor,
    ]),
    [
      [100, 150, '追加 50', 'admin'],
      [null, 100, '初始预算', 'admin'],
    ],
  );
  await admin.get('/api/admin/keys/unknown/budget-history').expect(404);
  await supertest(app).get(`/api/admin/keys/${keyId}/budget-history`).expect(401);

  // Usage anomalies: today's spending against the recent daily average, once per key and day.
  const { checkUsageAnomalies } = await import('./notifications.js');
  const settings = (await admin.get('/api/admin/notifications').expect(200)).body;
  assert.equal(settings.anomalyEnabled, false);
  await admin
    .put('/api/admin/notifications')
    .set('X-CSRF-Token', adminCsrf)
    .send({
      enabled: true,
      dailyEnabled: settings.dailyEnabled,
      dailyTime: settings.dailyTime,
      timezone: settings.timezone,
      anomalyEnabled: true,
      anomalyMultiplier: 3,
      anomalyMinCost: 5,
    })
    .expect(200);
  const before = sent;
  await checkUsageAnomalies(today);
  assert.equal(sent, before, 'one yuan against a two-yuan average is normal');
  db.prepare('UPDATE usage_daily SET cost=? WHERE key_id=? AND date=?').run(7_000_000, keyId, today);
  await checkUsageAnomalies(today);
  assert.equal(sent, before + 1);
  assert.match(lastCard!.header.title.content, /用量异常/);
  assert.match(JSON.stringify(lastCard), /预估 Key/);
  assert.match(JSON.stringify(lastCard), /3\.5 倍/);
  await checkUsageAnomalies(today);
  assert.equal(sent, before + 1, 'the same key is reported at most once a day');
  const kinds = (await admin.get('/api/admin/notifications/logs')).body.map((l: { kind: string }) => l.kind);
  assert.ok(kinds.includes('anomaly'));
  await admin
    .put('/api/admin/notifications')
    .set('X-CSRF-Token', adminCsrf)
    .send({
      enabled: settings.enabled,
      dailyEnabled: settings.dailyEnabled,
      dailyTime: settings.dailyTime,
      timezone: settings.timezone,
      anomalyEnabled: false,
    })
    .expect(200);
});
