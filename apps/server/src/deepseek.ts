import { constants, createCipheriv, publicEncrypt, randomBytes, randomUUID } from 'node:crypto';

export interface DeepSeekCredentials {
  apiKey?: string;
  userToken?: string;
  currency?: string;
}
export interface BalanceResult {
  currency: string;
  balance: number;
  grantedBalance: number;
  toppedUpBalance: number;
}
export interface DailyUsageRecord {
  date: string;
  /** Beijing hour 0–23, only on records from fetchHourlyUsage. */
  hour?: number;
  officialKeyName: string;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  requests: number;
  currency: string;
  /** Same day and key, split by official model (or tool/function name for function series). */
  models: ModelUsageRecord[];
}
export interface ModelUsageRecord {
  model: string;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  requests: number;
}

/** Private protocol evidence (reviewed 2026-12-05):
 * Login: POST /auth-api/v0/users/login. The page does not send the JSON in the clear: AES-128-CBC
 * encrypts it, RSA-OAEP SHA-256 wraps the 16-byte key and IV, and x-request-encryption-key carries
 * that wrap. Body fields are {email,mobile:'',area_code:'',password,device_id,os:'web',credential_id:''},
 * with the same id in x-device-id; without credential_id the route answers HTTP 422.
 * Success: data.biz_data.user.token. biz_code 2 wrong credentials, 13/14 MFA; no captcha/MFA automation.
 * After login the same userToken is the only credential for the two account reads below.
 * Keys: GET /api/v0/users/get_api_keys -> biz_data.api_keys[].{name,sensitive_id,tracking_id}.
 * sensitive_id is redacted. The full secret is not returned and is not required for usage.
 * Usage is the usage-page series, grouped by those API keys, not the account-total month
 * endpoints and not the ZIP export:
 *   GET /api/v0/usage/by_api_key/amount?start=<unix>&end=<unix>&tz=28800
 *   GET /api/v0/usage/by_api_key/cost?start=<unix>&end=<unix>&tz=28800
 * tz is offset seconds (Beijing 28800). end is exclusive. Cost carries currency.
 * Amount buckets: usage.{PROMPT_CACHE_HIT_TOKEN,PROMPT_CACHE_MISS_TOKEN,COMPLETION_TOKEN,REQUEST}.
 * An API key cannot call these platform routes. With a login token, balance is the usage page's
 * GET /api/v0/users/get_user_summary (normal_wallets topped up, bonus_wallets granted), not GET /user/balance.
 * The public balance endpoint is used only when an account has an API key and no login token.
 * Dates here are inclusive Asia/Shanghai dates. Unknown schemas and token types fail closed.
 * No passwords or tokens are stored or logged.
 */
const PLATFORM = 'https://platform.deepseek.com';
const MANUAL_TOKEN =
  '请在 https://platform.deepseek.com/sign_in 完成浏览器登录及验证码/MFA，再从浏览器控制台 localStorage.getItem("userToken") 获取 userToken 并手动填写。';
const DSH_KEY_NAME = 'DeepSeek 托管 Key';
/** Usage of keys that were deleted is reported under api_key.tracking_id = null with an empty name. */
export const DELETED_KEY_NAME = '已删除的 API Key';
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_USAGE_BYTES = 8 * 1024 * 1024;
const DAY = 86_400_000;
const USAGE_CHUNK_DAYS = 31;
const BEIJING_OFFSET = 28_800;

export type DeepSeekErrorKind = 'auth' | 'schema' | 'network' | 'other';
/**
 * kind tells the admin what to do: auth → log in again; schema → the response no longer matches what
 * this version understands (upstream changed, upgrade DeepSeek Balance); network → retried by itself.
 * Unrecognised shapes default to schema: every parser here fails closed on anything unexpected.
 */
export class DeepSeekError extends Error {
  constructor(
    message: string,
    public kind: DeepSeekErrorKind = 'schema',
  ) {
    super(message);
  }
}
function fail(message: string, kind?: DeepSeekErrorKind): never {
  throw new DeepSeekError(message, kind);
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('DeepSeek 响应结构不支持');
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) fail('DeepSeek 响应字段无效');
  return value;
}
function secret(value: string | undefined, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 || /[\r\n]/.test(value))
    fail(`缺少或无效的 ${label}`, 'auth');
  return value.trim();
}
function numeric(value: unknown, integer = false, allowNegative = false): number {
  if (
    typeof value !== 'number' &&
    (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value))
  )
    fail('DeepSeek 数值格式不支持');
  const n = Number(value);
  if (!Number.isFinite(n) || (!allowNegative && n < 0) || (integer && !Number.isSafeInteger(n)))
    fail('DeepSeek 数值超出支持范围');
  return n;
}
function currency(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) fail('DeepSeek 币种未知，无法解析计费');
  return value;
}

// Production SPKI from the current platform bundle. It only wraps a random AES key, never a password.
const LOGIN_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0RLAhx1TOJhAQBHS1LHX' +
  'lnkfOg86O+uhsmKWNNkmugVrRqO6cl13SnjBs2otRYZGJd50xpBG4We2i6/oCJCw' +
  'xA/49YZfIwaeDmTx+WBIN7qrwhwP7vGCi6Osesmn/Ddgdye6mifYkRpRMonQjGY6' +
  'VPaUMTw1jjOAIKph5YZn0bDVmGLvs5eH6CoQYHM5/Z1Nfhj36VL28eZi3elJHoz/' +
  'L6Tzi2wY1rCYqYHfepq3Ysy8y5Y5BeFJXN60RYLlbs+MRC+2kyJqcfApUnn1O/W2' +
  'om9dhxc6Rc5dqas1YB4X4CWCttrKk/suhpIx9zpQY9kqtotbe5zweYaKv0rCVeqx' +
  '8wIDAQAB';
export function encryptLoginBody(
  payload: unknown,
  publicKeyB64 = LOGIN_PUBLIC_KEY,
): { body: Buffer; encryptionKey: string } {
  const pem = `-----BEGIN PUBLIC KEY-----\n${publicKeyB64.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----`;
  const aesKey = randomBytes(16);
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-128-cbc', aesKey, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const encryptionKey = publicEncrypt(
    { key: pem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    Buffer.concat([aesKey, iv]),
  ).toString('base64');
  return { body, encryptionKey };
}
async function request(
  path: string,
  token?: string,
  body?: Record<string, unknown>,
  publicApi = false,
  wire?: { rawBody: Buffer; headers: Record<string, string> },
): Promise<Buffer> {
  // All callers supply constant paths; redirects must never carry credentials to another origin.
  const url = new URL(path, publicApi ? 'https://api.deepseek.com' : PLATFORM);
  if (url.origin !== (publicApi ? 'https://api.deepseek.com' : PLATFORM))
    fail('DeepSeek 请求地址无效', 'other');
  try {
    const response = await fetch(url, {
      method: body || wire ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        accept: 'application/json',
        origin: PLATFORM,
        referer: `${PLATFORM}/usage`,
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        ...(publicApi ? {} : { 'x-client-platform': 'web' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body || wire ? { 'content-type': 'application/json' } : {}),
        ...wire?.headers,
      },
      ...(wire ? { body: new Uint8Array(wire.rawBody) } : body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403)
        fail(
          publicApi
            ? 'DeepSeek 凭据无效或过期；公开余额只接受 sk- 开头的 API Key，登录密码不能填在这里'
            : 'DeepSeek 凭据无效或过期；平台接口需要 userToken',
          'auth',
        );
      fail(`DeepSeek 接口 HTTP ${response.status}`, httpKind(response.status));
    }
    const limit = path.includes('/usage/by_api_key/') ? MAX_USAGE_BYTES : MAX_JSON_BYTES;
    if (Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      fail('DeepSeek 响应过大');
    }
    const reader = response.body?.getReader();
    if (!reader) fail('DeepSeek 返回空响应');
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > limit) {
          await reader.cancel();
          fail('DeepSeek 响应过大');
        }
        chunks.push(Buffer.from(part.value));
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  } catch (error) {
    // Never expose fetch errors, response bodies, credentials or password payloads.
    if (error instanceof Error && error.message.startsWith('DeepSeek ')) throw error;
    fail('DeepSeek 网络请求失败或超时', 'network');
  }
}
/** 429 and 5xx are transient; other statuses (404, 410, 422…) usually mean the route or contract changed. */
function httpKind(status: number): DeepSeekErrorKind {
  return status === 429 || status >= 500 ? 'network' : 'schema';
}
function json(buffer: Buffer): Record<string, unknown> {
  try {
    return object(JSON.parse(buffer.toString('utf8')));
  } catch {
    fail('DeepSeek JSON 响应结构不支持');
  }
}
function business(response: Record<string, unknown>): unknown {
  if (response.code !== 0) fail('DeepSeek 平台接口拒绝请求；请检查 userToken 或重新登录', 'auth');
  const data = object(response.data);
  if (data.biz_code !== undefined && data.biz_code !== 0)
    fail('DeepSeek 平台接口拒绝请求；请检查 userToken 或重新登录', 'auth');
  if (!('biz_data' in data)) fail('DeepSeek 私有接口响应结构不支持');
  return data.biz_data;
}

function wallets(value: unknown, label: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) fail(`DeepSeek ${label}结构不支持`);
  return value.map(object);
}
function sumWallets(rows: Record<string, unknown>[], unit: string): number {
  return rows
    .filter((row) => currency(row.currency) === unit)
    .reduce((sum, row) => sum + numeric(row.balance, false, true), 0);
}
async function fetchApiBalance(creds: DeepSeekCredentials): Promise<BalanceResult> {
  const data = json(await request('/user/balance', secret(creds.apiKey, 'API Key'), undefined, true));
  if (!Array.isArray(data.balance_infos) || !data.balance_infos.length) fail('DeepSeek 余额响应结构不支持');
  const infos = data.balance_infos.map(object);
  const chosen = creds.currency
    ? infos.find((info) => info.currency === currency(creds.currency))
    : infos.length === 1
      ? infos[0]
      : undefined;
  if (!chosen) fail('DeepSeek 余额币种不明确或没有所选币种', 'other');
  return {
    currency: currency(chosen.currency),
    balance: numeric(chosen.total_balance, false, true),
    grantedBalance: numeric(chosen.granted_balance, false, true),
    toppedUpBalance: numeric(chosen.topped_up_balance, false, true),
  };
}
async function fetchTokenBalance(creds: DeepSeekCredentials): Promise<BalanceResult> {
  const biz = object(
    business(json(await request('/api/v0/users/get_user_summary', secret(creds.userToken, 'userToken')))),
  );
  const normal = wallets(biz.normal_wallets, '充值钱包');
  const bonus = wallets(biz.bonus_wallets, '赠送钱包');
  const units = new Set([...normal, ...bonus].map((row) => currency(row.currency)));
  const unit = creds.currency ? currency(creds.currency) : units.size === 1 ? [...units][0] : undefined;
  if (!unit || (units.size > 0 && !units.has(unit))) fail('DeepSeek 余额币种不明确或没有所选币种', 'other');
  const grantedBalance = sumWallets(bonus, unit);
  const toppedUpBalance = sumWallets(normal, unit);
  return { currency: unit, balance: grantedBalance + toppedUpBalance, grantedBalance, toppedUpBalance };
}
export async function fetchBalance(creds: DeepSeekCredentials): Promise<BalanceResult> {
  // The usage page reads wallets from the platform summary. Do not send a login session to the public API.
  if (creds.userToken?.trim()) return fetchTokenBalance(creds);
  if (creds.apiKey?.trim()) return fetchApiBalance(creds);
  fail('缺少或无效的 userToken', 'auth');
}

function unixIso(value: unknown): string | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? new Date(value * 1000).toISOString()
    : null;
}
/** localStorage values may be a bare token, a quoted string, or JSON like {"value":"..."}. */
export function normalizeUserToken(raw: string | null | undefined): string {
  let value = (raw ?? '').trim();
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === 'string') value = parsed;
    else if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as { value?: unknown }).value === 'string'
    )
      value = (parsed as { value: string }).value;
  } catch {
    /* plain token */
  }
  value = value.trim();
  return value && value !== 'null' && value.length <= 4096 && !/[\s"]/.test(value) ? value : '';
}
/** Cheap authenticated read used to confirm a token before accepting it. */
export async function verifyUserToken(userToken: string): Promise<void> {
  object(business(json(await request('/api/v0/users/get_user_summary', secret(userToken, 'userToken')))));
}

export async function fetchOfficialKeys(
  creds: DeepSeekCredentials,
): Promise<
  { id: string; name: string; maskedKey: string; createdAt: string | null; lastUsedAt: string | null }[]
> {
  const biz = object(
    business(json(await request('/api/v0/users/get_api_keys', secret(creds.userToken, 'userToken')))),
  );
  if (!Array.isArray(biz.api_keys)) fail('DeepSeek 密钥列表响应结构不支持');
  return biz.api_keys.map((value) => {
    const key = object(value);
    const id = text(key.tracking_id);
    // DSH (DeepSeek-hosted) keys may come without a name; the official page substitutes a label.
    const name =
      typeof key.name === 'string' && key.name.trim()
        ? text(key.name)
        : key.key_type === 'DSH'
          ? DSH_KEY_NAME
          : id;
    const masked = typeof key.sensitive_id === 'string' ? key.sensitive_id : '';
    // sensitive_id is the official redacted key. Always mask again, including if upstream accidentally returns a full key.
    return {
      id,
      name,
      maskedKey: masked.length > 10 ? `${masked.slice(0, 6)}****${masked.slice(-4)}` : '****',
      createdAt: unixIso(key.created_at),
      lastUsedAt: unixIso(key.last_use),
    };
  });
}

// Platform LOGIN_ERROR_CODE values.
const LOGIN_ERRORS: Record<number, string> = {
  2: 'DeepSeek 邮箱或密码不正确，或账号不存在',
  10: 'DeepSeek 官方账号已被封禁',
  11: `DeepSeek 官方检测到风险设备，拒绝本次登录。${MANUAL_TOKEN}`,
  12: `DeepSeek 官方限制了该账号的登录方式。${MANUAL_TOKEN}`,
  13: `DeepSeek 官方登录需要受信设备签名（MFA）。${MANUAL_TOKEN}`,
  14: `DeepSeek 官方登录需要验证码或 MFA。${MANUAL_TOKEN}`,
};
export async function loginOfficial(input: {
  email: string;
  password: string;
  areaCode?: string;
}): Promise<{ userToken: string }> {
  if (!input.email?.trim() || !input.password || input.email.length > 320 || input.password.length > 4096)
    fail('邮箱和密码不能为空或超出长度限制');
  // Official email login sends empty mobile/area_code. areaCode applies only to mobile login, which this interface does not offer.
  try {
    const deviceId = randomUUID();
    const encrypted = encryptLoginBody({
      email: input.email.trim(),
      mobile: '',
      area_code: '',
      password: input.password,
      device_id: deviceId,
      os: 'web',
      // Required since the platform added trusted-device MFA; '' means "no trusted device yet".
      // Omitting it makes the login route reject the body with HTTP 422 (body.credential_id).
      credential_id: '',
    });
    const response = json(
      await request('/auth-api/v0/users/login', undefined, undefined, false, {
        rawBody: encrypted.body,
        headers: {
          'x-request-encryption-key': encrypted.encryptionKey,
          'x-device-id': deviceId,
          'x-device-model': '',
          referer: `${PLATFORM}/sign_in`,
        },
      }),
    );
    if (response.code !== 0) fail('DeepSeek 官方登录被拒绝');
    const data = object(response.data);
    if (data.biz_code !== undefined && data.biz_code !== 0)
      fail(
        LOGIN_ERRORS[Number(data.biz_code)] ?? `DeepSeek 官方登录被拒绝（biz_code ${String(data.biz_code)}）`,
      );
    const user = object(object(data.biz_data).user);
    return { userToken: secret(text(user.token), 'userToken') };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('DeepSeek ')) throw error;
    fail(`DeepSeek 官方登录未完成。${MANUAL_TOKEN}`);
  }
}
function dateEpoch(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('日期必须为 YYYY-MM-DD');
  const utc = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== value) fail('日期无效');
  return utc - BEIJING_OFFSET * 1000;
}
interface KeyIdentity {
  id: string;
  name: string;
}
function keyIdentity(value: unknown): KeyIdentity {
  if (typeof value === 'string') {
    const name = text(value);
    return { id: name, name };
  }
  const key = object(value);
  if (key.tracking_id === null) return { id: '\0deleted', name: DELETED_KEY_NAME };
  const name = typeof key.name === 'string' && key.name.trim() ? text(key.name) : '';
  const tracking = typeof key.tracking_id === 'string' && key.tracking_id.trim() ? text(key.tracking_id) : '';
  if (!name && !tracking) fail('DeepSeek 用量缺少 API Key 身份');
  return { id: tracking || name, name: name || tracking };
}
function beijingDate(unix: number): string {
  if (!Number.isSafeInteger(unix)) fail('DeepSeek 用量时间格式不支持');
  return new Date(unix * 1000 + BEIJING_OFFSET * 1000).toISOString().slice(0, 10);
}
const USAGE_AMOUNT = '/api/v0/usage/by_api_key/amount';
const USAGE_COST = '/api/v0/usage/by_api_key/cost';
const TOKEN_FIELDS = {
  PROMPT_CACHE_HIT_TOKEN: 'hit',
  PROMPT_CACHE_MISS_TOKEN: 'miss',
  COMPLETION_TOKEN: 'output',
  RESPONSE_TOKEN: 'output',
  REQUEST: 'requests',
} as const;
function blank(date: string, name: string, unit: string): DailyUsageRecord {
  return {
    date,
    officialKeyName: name,
    cost: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheHitTokens: 0,
    requests: 0,
    currency: unit,
    models: [],
  };
}
function applyUsage(record: DailyUsageRecord, usage: unknown): void {
  const fields = object(usage);
  for (const [field, value] of Object.entries(fields)) {
    const kind = TOKEN_FIELDS[field as keyof typeof TOKEN_FIELDS];
    const count = numeric(value, true);
    if (!kind) {
      if (count !== 0) fail('DeepSeek 用量计费类型不支持，已停止同步');
      continue;
    }
    if (kind === 'output') {
      // The usage page reads RESPONSE_TOKEN and does not add COMPLETION_TOKEN on top of it.
      if (field === 'COMPLETION_TOKEN' && 'RESPONSE_TOKEN' in fields) continue;
      record.outputTokens += count;
    } else if (kind === 'requests') record.requests += count;
    else {
      record.inputTokens += count;
      if (kind === 'hit') record.cacheHitTokens += count;
    }
  }
}
function applyToolUsage(record: DailyUsageRecord, usage: unknown, unit: unknown): void {
  const fields = object(usage);
  let request: number | undefined;
  let calls = 0;
  for (const [field, value] of Object.entries(fields)) {
    const count = numeric(value, true);
    if (field === 'REQUEST') request = count;
    else if (field === 'FUNCTION_CALL') calls = count;
    else if (count !== 0) fail('DeepSeek 用量计费类型不支持，已停止同步');
  }
  // Same rule as the usage page: a present REQUEST wins; otherwise a call-unit series counts FUNCTION_CALL.
  record.requests += request !== undefined ? request : unit === 'call' ? calls : 0;
}
function assertTotals(record: DailyUsageRecord): void {
  if (
    !Number.isFinite(record.cost) ||
    ![record.inputTokens, record.outputTokens, record.cacheHitTokens, record.requests].every(
      Number.isSafeInteger,
    )
  )
    fail('DeepSeek 用量汇总超出支持范围');
}
interface UsageSlice {
  id: string;
  name: string;
  date: string;
  time: number;
  model: string;
  cost?: number;
  usage?: unknown;
  tool?: boolean;
  unit?: unknown;
}
function seriesSlices(
  series: unknown,
  from: string,
  to: string,
  startSec: number,
  endSec: number,
  read: (
    bucket: Record<string, unknown>,
    entry: Record<string, unknown>,
  ) => Omit<UsageSlice, 'id' | 'name' | 'date' | 'time' | 'model'>,
): UsageSlice[] {
  if (!Array.isArray(series)) fail('DeepSeek 用量序列结构不支持');
  const rows: UsageSlice[] = [];
  for (const item of series) {
    const entry = object(item);
    const identity = keyIdentity(entry.api_key);
    if (!Array.isArray(entry.buckets)) fail('DeepSeek 用量分桶结构不支持');
    for (const value of entry.buckets) {
      const bucket = object(value);
      const time = numeric(bucket.time, true);
      if (time < startSec || time >= endSec) continue;
      const date = beijingDate(time);
      if (date < from || date > to) fail('DeepSeek 用量返回窗口外日期');
      const model =
        typeof entry.model === 'string' && entry.model.trim() ? entry.model.trim().slice(0, 128) : 'unknown';
      rows.push({ id: identity.id, name: identity.name, date, time, model, ...read(bucket, entry) });
    }
  }
  return rows;
}
function amountSlices(
  biz: unknown,
  from: string,
  to: string,
  startSec: number,
  endSec: number,
): UsageSlice[] {
  const data = object(biz);
  if (!Array.isArray(data.series)) fail('DeepSeek 用量响应结构不支持');
  const model = seriesSlices(data.series, from, to, startSec, endSec, (bucket) => {
    if (!('usage' in bucket)) fail('DeepSeek 用量缺少 usage');
    return { usage: bucket.usage };
  });
  if (data.function_series === undefined) return model;
  if (!Array.isArray(data.function_series)) fail('DeepSeek 用量响应结构不支持');
  return [
    ...model,
    ...seriesSlices(data.function_series, from, to, startSec, endSec, (bucket, entry) => {
      if (!('usage' in bucket)) fail('DeepSeek 用量缺少 usage');
      return { usage: bucket.usage, tool: true, unit: entry.unit };
    }),
  ];
}
function costSlices(
  biz: unknown,
  unit: string,
  from: string,
  to: string,
  startSec: number,
  endSec: number,
): UsageSlice[] {
  const data = object(biz);
  if (!Array.isArray(data.data)) fail('DeepSeek 费用响应结构不支持');
  const blocks = data.data.map(object);
  const chosen = blocks.filter((block) => currency(block.currency) === unit);
  if (!chosen.length) {
    if (!blocks.length) return [];
    fail('DeepSeek 费用币种与账号币种不一致', 'other');
  }
  return chosen.flatMap((block) => {
    const model = seriesSlices(block.series, from, to, startSec, endSec, (bucket) => ({
      cost: numeric(bucket.cost),
    }));
    if (block.function_series === undefined) return model;
    if (!Array.isArray(block.function_series)) fail('DeepSeek 费用响应结构不支持');
    return [
      ...model,
      ...seriesSlices(block.function_series, from, to, startSec, endSec, (bucket) => ({
        cost: numeric(bucket.cost),
      })),
    ];
  });
}
function currencyOf(preferred: string | undefined, biz: unknown): string {
  const data = object(biz);
  if (!Array.isArray(data.data)) fail('DeepSeek 费用响应结构不支持');
  const units = [...new Set(data.data.map((value) => currency(object(value).currency)))];
  if (preferred) {
    const unit = currency(preferred);
    if (units.length && !units.includes(unit)) fail('DeepSeek 费用币种与账号币种不一致', 'other');
    return unit;
  }
  if (units.length === 1) return units[0]!;
  fail('DeepSeek 费用币种不明确');
}
/** Beijing hour of a bucket's start time. */
const hourOf = (time: number) => Math.floor(((((time + BEIJING_OFFSET) % 86_400) + 86_400) % 86_400) / 3600);
function accumulate(rows: UsageSlice[], unit: string, hourly = false): DailyUsageRecord[] {
  const map = new Map<string, DailyUsageRecord>();
  const models = new Map<string, Map<string, DailyUsageRecord>>();
  const start = (row: UsageSlice) => {
    const record = blank(row.date, row.name, unit);
    if (hourly) record.hour = hourOf(row.time);
    return record;
  };
  for (const row of rows) {
    const key = hourly ? `${row.id}\0${row.date}\0${hourOf(row.time)}` : `${row.id}\0${row.date}`;
    const record = map.get(key) ?? start(row);
    if (record.officialKeyName !== row.name) fail('DeepSeek 用量 API Key 名称不一致');
    let perModel = models.get(key);
    if (!perModel) models.set(key, (perModel = new Map()));
    const modelRecord = perModel.get(row.model) ?? start(row);
    // Apply the same parsing to the day total and to its model slice, so both always agree.
    for (const target of [record, modelRecord]) {
      if (row.usage !== undefined) {
        if (row.tool) applyToolUsage(target, row.usage, row.unit);
        else applyUsage(target, row.usage);
      }
      if (row.cost !== undefined) target.cost += row.cost;
      assertTotals(target);
    }
    perModel.set(row.model, modelRecord);
    map.set(key, record);
  }
  for (const [key, record] of map)
    record.models = [...(models.get(key) ?? new Map<string, DailyUsageRecord>())]
      .map(([model, r]) => ({
        model,
        cost: r.cost,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        cacheHitTokens: r.cacheHitTokens,
        requests: r.requests,
      }))
      .sort((a, b) => a.model.localeCompare(b.model));
  return [...map.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.hour ?? 0) - (b.hour ?? 0) ||
      a.officialKeyName.localeCompare(b.officialKeyName),
  );
}
export async function fetchUsage(
  creds: DeepSeekCredentials,
  from: string,
  to: string,
): Promise<DailyUsageRecord[]> {
  const start = dateEpoch(from),
    end = dateEpoch(to);
  if (end < start || (end - start) / DAY >= 366) fail('用量日期窗口必须为 1 至 366 天');
  const token = secret(creds.userToken, 'userToken');
  const results: DailyUsageRecord[] = [];
  // The usage page loads one keyed window. Chunk so a year of history stays inside a known range.
  for (let current = start; current <= end;) {
    const chunkEnd = Math.min(end, current + (USAGE_CHUNK_DAYS - 1) * DAY);
    const query = `start=${current / 1000}&end=${(chunkEnd + DAY) / 1000}&tz=${BEIJING_OFFSET}`;
    const settled = await Promise.allSettled([
      request(`${USAGE_AMOUNT}?${query}`, token),
      request(`${USAGE_COST}?${query}`, token),
    ]);
    for (const result of settled) if (result.status === 'rejected') throw result.reason;
    const [amountBody, costBody] = settled as PromiseFulfilledResult<Buffer>[];
    const amountBiz = business(json(amountBody.value));
    const costBiz = business(json(costBody.value));
    const unit = currencyOf(creds.currency, costBiz);
    const startSec = current / 1000;
    const endSec = (chunkEnd + DAY) / 1000;
    results.push(
      ...accumulate(
        [
          ...amountSlices(amountBiz, from, to, startSec, endSec),
          ...costSlices(costBiz, unit, from, to, startSec, endSec),
        ],
        unit,
      ),
    );
    current = chunkEnd + DAY;
  }
  return results;
}

/**
 * One Beijing day split by hour. The usage page asks the same routes for a one-day window and gets
 * hourly buckets back; this checks that from the bucket times instead of trusting it. Returns null when
 * the answer cannot be told apart from a single daily bucket (usage only in the first hour, or a
 * coarser series): the caller then keeps the day without an hourly split.
 */
export async function fetchHourlyUsage(
  creds: DeepSeekCredentials,
  date: string,
): Promise<DailyUsageRecord[] | null> {
  const start = dateEpoch(date) / 1000;
  const end = start + 86_400;
  const token = secret(creds.userToken, 'userToken');
  const query = `start=${start}&end=${end}&tz=${BEIJING_OFFSET}`;
  const settled = await Promise.allSettled([
    request(`${USAGE_AMOUNT}?${query}`, token),
    request(`${USAGE_COST}?${query}`, token),
  ]);
  for (const result of settled) if (result.status === 'rejected') throw result.reason;
  const [amountBody, costBody] = settled as PromiseFulfilledResult<Buffer>[];
  const amountBiz = business(json(amountBody.value));
  const costBiz = business(json(costBody.value));
  const unit = currencyOf(creds.currency, costBiz);
  const rows = [
    ...amountSlices(amountBiz, date, date, start, end),
    ...costSlices(costBiz, unit, date, date, start, end),
  ];
  if (rows.some((row) => (row.time - start) % 3600 !== 0)) return null;
  if (rows.length && rows.every((row) => row.time === start)) return null;
  return accumulate(rows, unit, true);
}

/**
 * Proves a full API key is live by reading the public balance with it (no usage is billed).
 * Returns false only when DeepSeek rejects the key; network or upstream failures throw.
 */
export async function verifyApiKey(apiKey: string): Promise<boolean> {
  const key = secret(apiKey, 'API Key');
  const response = await fetch('https://api.deepseek.com/user/balance', {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: { accept: 'application/json', authorization: `Bearer ${key}` },
  });
  await response.body?.cancel();
  if (response.ok) return true;
  if (response.status === 401 || response.status === 403) return false;
  fail(`DeepSeek 接口 HTTP ${response.status}`, httpKind(response.status));
}
/** The official key list's redaction: first 6 and last 4 characters, as stored for imported keys. */
export const officialMask = (apiKey: string): string =>
  apiKey.length > 10 ? `${apiKey.slice(0, 6)}****${apiKey.slice(-4)}` : '****';
