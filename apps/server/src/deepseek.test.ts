import assert from 'node:assert/strict';
import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import { test } from 'node:test';
import {
  DELETED_KEY_NAME,
  encryptLoginBody,
  fetchBalance,
  fetchHourlyUsage,
  fetchOfficialKeys,
  fetchUsage,
  loginOfficial,
  normalizeUserToken,
} from './deepseek.js';

const creds = { apiKey: 'secret-api-key', userToken: 'secret-user-token', currency: 'CNY' };
const day = Date.parse('2025-12-01T16:00:00Z') / 1000;
function wrap(biz: unknown, bizCode = 0): Response {
  return Response.json({ code: 0, data: { biz_code: bizCode, biz_data: biz } });
}
function keyedUsage(url: URL, amountBiz: unknown, costBiz: unknown): Response {
  assert.equal(url.searchParams.get('tz'), '28800');
  assert.equal(new URL(url).origin, 'https://platform.deepseek.com');
  return wrap(url.pathname.endsWith('/amount') ? amountBiz : costBiz);
}

test('public balance selects currency and uses API key exclusively', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, 'https://api.deepseek.com/user/balance');
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${creds.apiKey}`);
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal);
    return Response.json({
      balance_infos: [
        { currency: 'USD', total_balance: '10', granted_balance: '2', topped_up_balance: '8' },
        { currency: 'CNY', total_balance: '-0.01', granted_balance: '0', topped_up_balance: '-0.01' },
      ],
    });
  });
  assert.deepEqual(await fetchBalance({ apiKey: creds.apiKey, currency: 'CNY' }), {
    currency: 'CNY',
    balance: -0.01,
    grantedBalance: 0,
    toppedUpBalance: -0.01,
  });
});

test('balance refuses ambiguous currencies and malformed numeric strings', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      balance_infos: [
        { currency: 'CNY', total_balance: '10oops', granted_balance: '0', topped_up_balance: '10' },
      ],
    }),
  );
  await assert.rejects(fetchBalance({ apiKey: creds.apiKey, currency: 'CNY' }), /数值格式/);
});

test('keys follow official tracking_id and sensitive_id schema without leaking keys', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.pathname, '/api/v0/users/get_api_keys');
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${creds.userToken}`);
    return wrap({
      api_keys: [
        {
          tracking_id: 'id1',
          name: 'alpha',
          sensitive_id: 'sk-accidentally-full-key-1234',
          created_at: 1793280780,
          last_use: null,
        },
      ],
    });
  });
  assert.deepEqual(await fetchOfficialKeys(creds), [
    {
      id: 'id1',
      name: 'alpha',
      maskedKey: 'sk-acc****1234',
      createdAt: new Date(1793280780 * 1000).toISOString(),
      lastUsedAt: null,
    },
  ]);
});

test('login body encryption round-trips the official AES and RSA wrapping', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const payload = { email: 'me@example.com', password: 'password', device_id: 'device', os: 'web' };
  const encrypted = encryptLoginBody(payload, spki);
  const wrapped = privateDecrypt(
    { key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    Buffer.from(encrypted.encryptionKey, 'base64'),
  );
  assert.equal(wrapped.length, 32);
  const decipher = createDecipheriv('aes-128-cbc', wrapped.subarray(0, 16), wrapped.subarray(16));
  const plain = Buffer.concat([decipher.update(encrypted.body), decipher.final()]).toString('utf8');
  assert.deepEqual(JSON.parse(plain), payload);
});

test('official login uses current email payload and extracts user token', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.pathname, '/auth-api/v0/users/login');
    assert.equal(init.method, 'POST');
    const headers = new Headers(init.headers);
    assert.match(headers.get('x-device-id') ?? '', /^[0-9a-f-]{36}$/i);
    assert.equal(headers.get('x-device-model'), '');
    assert.ok(headers.get('x-request-encryption-key'));
    assert.equal(headers.get('referer'), 'https://platform.deepseek.com/sign_in');
    const raw = Buffer.from(init.body as Buffer);
    assert.equal(raw.includes('password'), false);
    assert.equal(raw.includes('me@example.com'), false);
    assert.equal(headers.get('authorization'), null);
    return wrap({ user: { token: 'returned-user-token' } });
  });
  assert.deepEqual(await loginOfficial({ email: 'me@example.com', password: 'password', areaCode: '+86' }), {
    userToken: 'returned-user-token',
  });
});

test('MFA and captcha failures provide manual token fallback without upstream secrets', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
    const raw = Buffer.from(init.body as Buffer);
    assert.equal(raw.includes('sensitive-password'), false);
    return wrap({ mfa_session_id: 'sensitive-session' }, 14);
  });
  await assert.rejects(
    loginOfficial({ email: 'me@example.com', password: 'sensitive-password' }),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /localStorage.getItem/);
      assert.doesNotMatch(error.message, /sensitive-password|sensitive-session/);
      return true;
    },
  );
});

test('wrong official password reports the credential error code', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => wrap(null, 2));
  await assert.rejects(loginOfficial({ email: 'me@example.com', password: 'bad' }), /邮箱或密码不正确/);
});

test('keyed usage keeps unequal per-key costs, input/cache split, and the Beijing window', async (t) => {
  const alpha = { name: 'alpha, one', tracking_id: 'track-alpha' };
  const beta = { name: 'beta', tracking_id: 'track-beta' };
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${creds.userToken}`);
    assert.equal(Number(url.searchParams.get('start')), day);
    assert.equal(Number(url.searchParams.get('end')), day + 86400);
    return keyedUsage(
      url,
      {
        series: [
          {
            api_key: alpha,
            model: 'deepseek-chat',
            buckets: [
              { time: day - 86400, usage: { PROMPT_CACHE_HIT_TOKEN: 999 } },
              {
                time: day,
                usage: {
                  PROMPT_CACHE_HIT_TOKEN: 100,
                  PROMPT_CACHE_MISS_TOKEN: '200',
                  COMPLETION_TOKEN: 50,
                  REQUEST: 2,
                },
              },
            ],
          },
          {
            api_key: beta,
            model: 'deepseek-chat',
            buckets: [{ time: day, usage: { COMPLETION_TOKEN: 10, REQUEST: 1 } }],
          },
        ],
      },
      {
        data: [
          {
            currency: 'CNY',
            series: [
              { api_key: alpha, model: 'deepseek-chat', buckets: [{ time: day, cost: '0.00057' }] },
              { api_key: beta, model: 'deepseek-reasoner', buckets: [{ time: day, cost: 0.00003 }] },
            ],
          },
          { currency: 'USD', series: [] },
        ],
      },
    );
  });
  const results = await fetchUsage(creds, '2025-12-02', '2025-12-02');
  assert.equal(results.length, 2);
  assert.deepEqual(
    { ...results[0], cost: undefined, models: undefined },
    {
      date: '2025-12-02',
      officialKeyName: 'alpha, one',
      cost: undefined,
      inputTokens: 300,
      cacheHitTokens: 100,
      outputTokens: 50,
      requests: 2,
      currency: 'CNY',
      models: undefined,
    },
  );
  assert.ok(Math.abs(results[0]!.cost - 0.00057) < 1e-12);
  assert.equal(results[1]!.officialKeyName, 'beta');
  assert.ok(Math.abs(results[1]!.cost - 0.00003) < 1e-12);
  assert.equal(results[1]!.requests, 1);
  // Per-model slices follow the official series model and add up to the day totals.
  assert.deepEqual(
    results[0]!.models.map((m) => [m.model, m.inputTokens, m.cacheHitTokens, m.outputTokens, m.requests]),
    [['deepseek-chat', 300, 100, 50, 2]],
  );
  const betaModels = results[1]!.models;
  assert.deepEqual(
    betaModels.map((m) => m.model),
    ['deepseek-chat', 'deepseek-reasoner'],
  );
  assert.equal(betaModels.find((m) => m.model === 'deepseek-chat')!.requests, 1);
  assert.ok(Math.abs(betaModels.find((m) => m.model === 'deepseek-reasoner')!.cost - 0.00003) < 1e-12);
  for (const record of results) {
    assert.ok(Math.abs(record.models.reduce((n, m) => n + m.cost, 0) - record.cost) < 1e-12);
    assert.equal(
      record.models.reduce((n, m) => n + m.requests, 0),
      record.requests,
    );
  }
});

test('unknown token types fail closed, and the usage page output and tool series are kept', async (t) => {
  let amount: unknown = {
    series: [{ api_key: { name: 'a', tracking_id: 'a' }, buckets: [{ time: day, usage: { NEW_TOKEN: 1 } }] }],
  };
  let cost: unknown = { data: [{ currency: 'CNY', series: [] }] };
  t.mock.method(globalThis, 'fetch', async (url: URL) => keyedUsage(url, amount, cost));
  await assert.rejects(fetchUsage(creds, '2025-12-02', '2025-12-02'), /计费类型不支持/);
  amount = {
    series: [
      {
        api_key: { name: 'a', tracking_id: 'a' },
        buckets: [{ time: day, usage: { COMPLETION_TOKEN: 4, RESPONSE_TOKEN: 1, REQUEST: 0 } }],
      },
    ],
    function_series: [
      {
        api_key: { name: 'a', tracking_id: 'a' },
        unit: 'call',
        buckets: [{ time: day, usage: { FUNCTION_CALL: 9, REQUEST: 3 } }],
      },
    ],
  };
  cost = {
    data: [
      {
        currency: 'CNY',
        series: [],
        function_series: [
          {
            api_key: { name: 'a', tracking_id: 'a' },
            buckets: [{ time: day, cost: '0.4' }],
          },
        ],
      },
    ],
  };
  const [both] = await fetchUsage(creds, '2025-12-02', '2025-12-02');
  assert.equal(both?.outputTokens, 1);
  assert.equal(both?.requests, 3);
  assert.equal(both?.cost, 0.4);
  amount = {};
  await assert.rejects(fetchUsage(creds, '2025-12-02', '2025-12-02'), /用量响应结构不支持/);
  amount = { series: [] };
  cost = { data: [{ currency: 'USD', series: [] }] };
  await assert.rejects(fetchUsage(creds, '2025-12-02', '2025-12-02'), /币种/);
});

test('empty keyed series are valid and USD cost is kept when the currency matches', async (t) => {
  let usd = false;
  t.mock.method(globalThis, 'fetch', async (url: URL) =>
    keyedUsage(
      url,
      { series: [] },
      {
        data: usd
          ? [
              {
                currency: 'USD',
                series: [
                  {
                    api_key: { name: 'usd-key', tracking_id: 'usd' },
                    buckets: [{ time: day, cost: '1.25' }],
                  },
                ],
              },
            ]
          : [],
      },
    ),
  );
  assert.deepEqual(await fetchUsage(creds, '2025-12-02', '2025-12-02'), []);
  usd = true;
  const [row] = await fetchUsage({ ...creds, currency: 'USD' }, '2025-12-02', '2025-12-02');
  assert.equal(row?.officialKeyName, 'usd-key');
  assert.equal(row?.currency, 'USD');
  assert.equal(row?.cost, 1.25);
  assert.equal(row?.requests, 0);
});

test('a login token reads the platform wallet summary and skips the public balance API', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.notEqual(url.origin, 'https://api.deepseek.com');
    assert.equal(url.pathname, '/api/v0/users/get_user_summary');
    return wrap({
      normal_wallets: [{ currency: 'CNY', balance: '3' }],
      bonus_wallets: [{ currency: 'CNY', balance: '1' }],
      total_costs: [{ currency: 'CNY', amount: '9' }],
    });
  });
  assert.equal((await fetchBalance(creds)).balance, 4);
});

test('login token reads platform wallets when no API key is stored', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.pathname, '/api/v0/users/get_user_summary');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer platform-token');
    return wrap({
      normal_wallets: [{ currency: 'CNY', balance: '12.5' }],
      bonus_wallets: [{ currency: 'CNY', balance: 1 }],
    });
  });
  assert.deepEqual(await fetchBalance({ userToken: 'platform-token', currency: 'CNY' }), {
    currency: 'CNY',
    balance: 13.5,
    grantedBalance: 1,
    toppedUpBalance: 12.5,
  });
});

test('date validation and missing userToken prevent requests', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    assert.fail('must not fetch');
  });
  await assert.rejects(fetchUsage(creds, '2025-02-30', '2025-03-01'), /日期无效/);
  await assert.rejects(fetchUsage(creds, '2025-03-02', '2025-03-01'), /日期窗口/);
  await assert.rejects(fetchUsage({ apiKey: 'key' }, '2025-03-01', '2025-03-01'), /userToken/);
});

test('network errors do not expose upstream data', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('secret-api-key sensitive-password');
  });
  await assert.rejects(fetchBalance(creds), (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /网络请求失败/);
    assert.doesNotMatch(error.message, /secret-api-key|sensitive-password/);
    return true;
  });
});

test('usage windows stay within two in-flight requests and keep Beijing dates ordered', async (t) => {
  let inflight = 0,
    peak = 0,
    count = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    inflight++;
    peak = Math.max(peak, inflight);
    count++;
    await new Promise<void>((resolve) => setImmediate(resolve));
    inflight--;
    const start = Number(url.searchParams.get('start'));
    const end = Number(url.searchParams.get('end'));
    const buckets = [];
    for (let time = start; time < end; time += 86400)
      buckets.push(url.pathname.endsWith('/amount') ? { time, usage: { REQUEST: 1 } } : { time, cost: 0 });
    return keyedUsage(
      url,
      { series: [{ api_key: { name: 'a', tracking_id: 'a' }, buckets }] },
      { data: [{ currency: 'CNY', series: [{ api_key: { name: 'a', tracking_id: 'a' }, buckets }] }] },
    );
  });
  const week = await fetchUsage(creds, '2025-12-01', '2025-12-08');
  assert.equal(count, 2);
  assert.equal(peak, 2);
  assert.deepEqual(
    week.map((row) => row.date),
    [
      '2025-12-01',
      '2025-12-02',
      '2025-12-03',
      '2025-12-04',
      '2025-12-05',
      '2025-12-06',
      '2025-12-07',
      '2025-12-08',
    ],
  );
  count = 0;
  peak = 0;
  const month = await fetchUsage(creds, '2025-12-01', '2026-01-01');
  assert.equal(count, 4);
  assert.equal(peak, 2);
  assert.equal(month.length, 32);
  assert.equal(month[0]?.date, '2025-12-01');
  assert.equal(month.at(-1)?.date, '2026-01-01');
});

test('oversized HTTP responses and private error envelopes are rejected safely', async (t) => {
  let mode = 'length';
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (mode === 'length') return new Response('secret-body', { headers: { 'content-length': '99999999' } });
    if (mode === 'http') return new Response('secret-body', { status: 401 });
    if (mode === 'business') return wrap({ secret: 'secret-body' }, 40003);
    return mode === 'xlsx' ? new Response('not-json') : Response.json({ code: 40003, msg: 'secret-body' });
  });
  await assert.rejects(fetchBalance(creds), /响应过大/);
  mode = 'http';
  await assert.rejects(fetchBalance({ apiKey: creds.apiKey }), /凭据无效/);
  mode = 'business';
  await assert.rejects(fetchOfficialKeys(creds), /平台接口拒绝/);
  mode = 'xlsx';
  await assert.rejects(fetchUsage(creds, '2025-12-02', '2025-12-02'), /JSON 响应结构不支持/);
  mode = 'json';
  await assert.rejects(fetchUsage(creds, '2025-12-02', '2025-12-02'), /平台接口拒绝/);
});

test('usage of deleted keys (tracking_id null) is grouped instead of failing the sync', async (t) => {
  const deleted = { name: '', tracking_id: null, sensitive_id: '' };
  t.mock.method(globalThis, 'fetch', async (url: URL) =>
    keyedUsage(
      url,
      {
        series: [
          { api_key: deleted, model: 'deepseek-chat', buckets: [{ time: day, usage: { REQUEST: 3 } }] },
        ],
      },
      {
        data: [
          {
            currency: 'CNY',
            series: [{ api_key: deleted, model: 'deepseek-chat', buckets: [{ time: day, cost: 0.5 }] }],
          },
        ],
      },
    ),
  );
  const rows = await fetchUsage(creds, '2025-12-02', '2025-12-02');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.officialKeyName, DELETED_KEY_NAME);
  assert.equal(rows[0]!.requests, 3);
  assert.equal(rows[0]!.cost, 0.5);
});

test('key list tolerates hosted keys without a name and keys without sensitive_id', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    wrap({
      api_keys: [
        { name: '', key_type: 'DSH', tracking_id: 't1', sensitive_id: '' },
        { name: null, tracking_id: 't2' },
      ],
    }),
  );
  assert.deepEqual(await fetchOfficialKeys(creds), [
    { id: 't1', name: 'DeepSeek 托管 Key', maskedKey: '****', createdAt: null, lastUsedAt: null },
    { id: 't2', name: 't2', maskedKey: '****', createdAt: null, lastUsedAt: null },
  ]);
});

test('userToken from localStorage is accepted bare, quoted, or wrapped in JSON', () => {
  assert.equal(normalizeUserToken('abc123'), 'abc123');
  assert.equal(normalizeUserToken('"abc123"'), 'abc123');
  assert.equal(normalizeUserToken('{"value":"abc123","__version":"0"}'), 'abc123');
  assert.equal(normalizeUserToken(null), '');
  assert.equal(normalizeUserToken('null'), '');
  assert.equal(normalizeUserToken('a b'), '');
});

test('a one-day window is split by Beijing hour, and refused when it cannot be told from a daily bucket', async (t) => {
  const key = { name: 'alpha', tracking_id: 'track-alpha' };
  let buckets: { time: number; cost?: string; usage?: unknown }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(Number(url.searchParams.get('start')), day);
    assert.equal(Number(url.searchParams.get('end')), day + 86400);
    return keyedUsage(
      url,
      {
        series: [
          {
            api_key: key,
            model: 'deepseek-chat',
            buckets: buckets.map(({ time, usage }) => ({ time, usage })),
          },
        ],
      },
      {
        data: [
          {
            currency: 'CNY',
            series: [
              {
                api_key: key,
                model: 'deepseek-chat',
                buckets: buckets.map(({ time, cost }) => ({ time, cost })),
              },
            ],
          },
        ],
      },
    );
  });
  const zero = { PROMPT_CACHE_MISS_TOKEN: 0, COMPLETION_TOKEN: 0, REQUEST: 0 };
  // Zero-filled hours like the usage page, with activity at 00:00 and 15:00 Beijing time.
  buckets = Array.from({ length: 24 }, (_, hour) => ({ time: day + hour * 3600, cost: '0', usage: zero }));
  buckets[0] = {
    time: day,
    cost: '1.25',
    usage: { PROMPT_CACHE_MISS_TOKEN: 100, COMPLETION_TOKEN: 10, REQUEST: 1 },
  };
  buckets[15] = { time: day + 15 * 3600, cost: '0.5', usage: { COMPLETION_TOKEN: 7, REQUEST: 2 } };
  const hours = (await fetchHourlyUsage(creds, '2025-12-02'))!;
  const active = hours.filter((r) => r.requests > 0);
  assert.deepEqual(
    active.map((r) => [r.date, r.hour, r.cost, r.requests, r.models[0]!.model]),
    [
      ['2025-12-02', 0, 1.25, 1, 'deepseek-chat'],
      ['2025-12-02', 15, 0.5, 2, 'deepseek-chat'],
    ],
  );
  // One bucket at midnight could be a daily total: no split rather than a wrong one.
  buckets = [{ time: day, cost: '3', usage: { REQUEST: 5 } }];
  assert.equal(await fetchHourlyUsage(creds, '2025-12-02'), null);
  // Buckets off the hour are some other granularity.
  buckets = [{ time: day + 1800, cost: '3', usage: { REQUEST: 5 } }];
  assert.equal(await fetchHourlyUsage(creds, '2025-12-02'), null);
  // A day without usage has an (empty) split.
  buckets = [];
  assert.deepEqual(await fetchHourlyUsage(creds, '2025-12-02'), []);
});
