export type Role = 'admin' | 'user';
export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  createdAt: string;
}
export interface Account {
  id: string;
  name: string;
  email: string;
  trackingFrom: string;
  currency: string;
  balance: number | null;
  grantedBalance: number | null;
  toppedUpBalance: number | null;
  hasUserToken: boolean;
  maskedApiKey: string;
  lastSyncAt: string | null;
  syncStatus: 'never' | 'ok' | 'error';
  syncError: string | null;
  /** Why the last sync failed; null when it succeeded or never ran. */
  syncErrorKind: SyncErrorKind | null;
  createdAt: string;
}
/**
 * auth: login token expired or rejected (log in again); schema: DeepSeek answered in a shape this
 * version does not understand, usually after an upstream change (upgrade DeepSeek Balance);
 * network: DeepSeek unreachable, rate limited or failing (retried automatically); other: anything else.
 */
export type SyncErrorKind = 'auth' | 'schema' | 'network' | 'other';
/**
 * Spending pace of a budgeted key: the average daily cost over the last complete days (at most 7,
 * never before the accounting start), and when the remaining budget runs out at that pace.
 */
export interface KeyForecast {
  dailyAverage: number;
  /** Complete days the average covers; 0 when accounting started today. */
  days: number;
  /** 0 only when the budget is already used up (at least 1 while any is left, even under a day's pace); null when there was no spending to extrapolate. */
  daysLeft: number | null;
  /** YYYY-MM-DD (Beijing) the budget runs out at this pace; null with daysLeft null or 0. */
  exhaustDate: string | null;
}
export interface ApiKey {
  id: string;
  accountId: string;
  accountName: string;
  name: string;
  officialKeyName: string;
  maskedKey: string;
  ownerId: string | null;
  ownerName: string | null;
  /**
   * budget, used, remaining, alertThreshold and forecast are the limits the key spends against: its
   * pool's when it is in one (shared with the pool's other keys), otherwise its own.
   */
  budget: number;
  used: number;
  remaining: number;
  currency: string;
  enabled: boolean;
  alertThreshold: number;
  /** The key's own budget settings, resting while it is in a pool; restored when it leaves. */
  ownBudget: number;
  ownAlertThreshold: number;
  /** This key's own ledger spending (equals used when it is not in a pool). */
  keyUsed: number;
  pool: PoolRef | null;
  lastSyncAt: string | null;
  /**
   * User portal lookup: linked = full-key fingerprint stored; auto = bound on the holder's first lookup
   * (official mask is usable); manual = an admin must enter the full key.
   */
  portalStatus: 'linked' | 'auto' | 'manual';
  /** null for keys without a budget. */
  forecast: KeyForecast | null;
  createdAt: string;
}
/** The pool a key draws on. */
export interface PoolRef {
  id: string;
  name: string;
  /** Keys in the pool, this one included. */
  keyCount: number;
}
/** 额度池: one budget that several keys of one owner, in one currency, spend together. */
export interface QuotaPool {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  currency: string;
  budget: number;
  /** Ledger spending of all keys in the pool. */
  used: number;
  remaining: number;
  alertThreshold: number;
  keys: { id: string; name: string; maskedKey: string; used: number }[];
  /** null when the budget is 0. */
  forecast: KeyForecast | null;
  createdAt: string;
}
export interface PoolInput {
  ownerId: string;
  name: string;
  currency: 'CNY' | 'USD';
  budget: number;
  alertThreshold: number;
  /** The pool's keys: the owner's keys in this currency; a key in another pool moves here. */
  keyIds: string[];
  budgetNote?: string;
}
/**
 * One change of a key's or pool's budget or alert threshold; oldBudget is null when the key or pool
 * was created. A membership entry records a key joining or leaving a pool, with the pool's limits.
 */
export interface BudgetChange {
  id: string;
  actor: string;
  oldBudget: number | null;
  newBudget: number;
  oldThreshold: number | null;
  newThreshold: number;
  note: string;
  createdAt: string;
  membership?: { action: 'join' | 'leave'; poolName: string; keyName: string };
}
/**
 * Budget figures counted once per budget: keys of one pool share theirs, so only the first key of each
 * pool stands for it (sums over keys would otherwise count the pool once per key).
 */
export function budgetUnits<T extends { pool: { id: string } | null }>(keys: T[]): T[] {
  const seen = new Set<string>();
  return keys.filter((k) => !k.pool || (!seen.has(k.pool.id) && !!seen.add(k.pool.id)));
}
export interface UsagePoint {
  date: string;
  /** Beijing hour 0–23 when the response is split by hour (granularity 'hour'). */
  hour?: number;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  requests: number;
  /** Per-key breakdown for this day, only keys with activity, sorted by cost desc. */
  byKey?: { keyId: string; name: string; cost: number; requests: number; tokens: number }[];
  /** Per-model (官方「调用类型」) breakdown for this day, same shape as byKey with keyId = model name. */
  byModel?: { keyId: string; name: string; cost: number; requests: number; tokens: number }[];
}
/** One official model over the selected window, with its daily request / token split. */
export interface ModelUsageSummary {
  model: string;
  cost: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  series: {
    date: string;
    hour?: number;
    cost: number;
    requests: number;
    cacheHitTokens: number;
    cacheMissTokens: number;
    outputTokens: number;
  }[];
}
export interface KeyUsageSummary {
  keyId: string;
  name: string;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  requests: number;
  currency: string;
}
export interface UsageResponse {
  from: string;
  to: string;
  currency: string;
  totals: Omit<UsagePoint, 'date'>;
  /** 'hour' when a one-day window has its hourly split: series then holds 24 points, one per hour. */
  granularity?: 'day' | 'hour';
  series: UsagePoint[];
  byKey: KeyUsageSummary[];
  byCurrency: { currency: string; cost: number }[];
  /** Sorted by cost desc; empty until a sync has stored per-model detail. */
  models?: ModelUsageSummary[];
  /** Totals of the comparable earlier window, for 「较上一周期」. */
  previous?: PreviousPeriod;
}
export interface PreviousPeriod {
  from: string;
  to: string;
  /** e.g. 上月同期, 上月, 前一天, 前 7 天 */
  label: string;
  cost: number;
  requests: number;
  tokens: number;
  /** False when part of the window lies before the accounting start, so zeros mean "not tracked". */
  complete: boolean;
}
export interface Dashboard {
  accounts: Account[];
  keys: ApiKey[];
  usage: UsageResponse;
  usersCount: number;
  lastSyncAt: string | null;
  /** Earliest synced usage day visible to this user (YYYY-MM-DD), null when nothing is synced yet. */
  firstUsageDate: string | null;
}
/** User portal (no login): a key the visitor proved they hold by sending its full value. */
export interface PortalKey {
  id: string;
  name: string;
  maskedKey: string;
  budget: number;
  used: number;
  remaining: number;
  currency: string;
  trackingFrom: string;
  lastSyncAt: string | null;
  forecast: KeyForecast | null;
  /** This key's own ledger spending; budget, used and remaining are the pool's when pool is set. */
  keyUsed: number;
  /** The shared pool, without its other keys' names (holding one key does not show the others). */
  pool: PoolRef | null;
}
/**
 * unverified: matched an imported key but DeepSeek could not be reached (or rate limited); retry later.
 * bindable: unknown fingerprint, but exactly one sync-imported key has this official mask; send the
 * full key once (apiKeys) so the server can verify it with DeepSeek and bind it.
 */
export type PortalKeyStatus = 'ok' | 'unknown' | 'unverified' | 'bindable';
/**
 * Keys travel as fingerprints (keyFingerprint) with their official masks; the full key is only sent
 * in apiKeys for a one-time binding. Older clients may still send only apiKeys.
 */
export interface PortalLookupRequest {
  keyHashes?: string[];
  /** Same order as keyHashes: officialKeyMask of each key. */
  keyMasks?: string[];
  apiKeys?: string[];
  from?: string;
  to?: string;
  keyId?: string;
  currency?: 'CNY' | 'USD';
}
export interface PortalLookupResponse {
  /** Same order as the request's keyHashes (or apiKeys); keyId is set when status is ok. */
  results: { status: PortalKeyStatus; keyId: string | null }[];
  keys: PortalKey[];
  usage: UsageResponse | null;
  firstUsageDate: string | null;
  /** Set when the on-demand refresh from DeepSeek failed; figures are from the previous sync. */
  syncWarning?: string;
}
/** Feishu notifications a portal user configures for their own keys (own Feishu app). */
export interface PortalNotifier {
  domain: 'feishu' | 'lark';
  appId: string;
  hasAppSecret: boolean;
  chatId: string;
  chatName: string;
  alertEnabled: boolean;
  /** Alert when a key's remaining budget is at or below this, in the key's currency. */
  alertThreshold: number;
  dailyEnabled: boolean;
  /** HH:mm, Beijing time. */
  dailyTime: string;
  lastSentAt: string | null;
  lastError: string | null;
}
export interface PortalNotifierInput {
  domain: 'feishu' | 'lark';
  appId: string;
  /** Blank keeps the secret already saved for the same app on these keys. */
  appSecret?: string;
  chatId: string;
  chatName?: string;
  alertEnabled: boolean;
  alertThreshold: number;
  dailyEnabled: boolean;
  dailyTime: string;
}
export interface PortalNotifierState {
  keys: { keyId: string; configured: boolean }[];
  /** Most recently saved config among the keys, or null. */
  config: PortalNotifier | null;
  /** True when some keys have no config or differing configs. */
  mixed: boolean;
}
export interface NotificationSettings {
  enabled: boolean;
  /** feishu: open.feishu.cn; lark: open.larksuite.com */
  domain: 'feishu' | 'lark';
  /** Feishu custom app ID (cli_…). */
  appId: string;
  hasAppSecret: boolean;
  /** Target group chat_id (oc_…) that the app's bot has joined. */
  chatId: string;
  chatName: string;
  dailyEnabled: boolean;
  dailyTime: string;
  timezone: string;
  /** Alert when a monitored key's spending today reaches anomalyMultiplier × its recent daily average. */
  anomalyEnabled: boolean;
  anomalyMultiplier: number;
  /** Spending below this (in the key's currency) never counts as an anomaly. */
  anomalyMinCost: number;
  /** Alert when an official account's login token stops working (its own switch). */
  authAlertEnabled: boolean;
  lastDailyDate: string | null;
  lastNotificationAt: string | null;
  lastError: string | null;
}
export interface FeishuChat {
  chatId: string;
  name: string;
}
export interface NotificationLog {
  id: string;
  kind: string;
  status: string;
  message: string;
  createdAt: string;
}
export interface AuditEntry {
  id: string;
  actor: string;
  action: string;
  detail: string;
  createdAt: string;
}
export interface AppSettings {
  syncIntervalMinutes: number;
  retentionDays: number;
}
export interface SessionResponse {
  user: User;
  csrfToken: string;
}
export interface SetupStatus {
  needsSetup: boolean;
  demo: boolean;
}
export interface AccountInput {
  name: string;
  email?: string;
  apiKey?: string;
  userToken?: string;
  currency?: string;
  trackingFrom?: string;
}
export interface OfficialLoginInput {
  email: string;
  password: string;
  areaCode?: string;
}
export interface KeyInput {
  accountId: string;
  name: string;
  officialKeyName: string;
  apiKey?: string;
  ownerId?: string | null;
  /** Draw on this pool (same owner and currency) instead of the key's own budget; null leaves it. */
  poolId?: string | null;
  /** With a new poolId: add the key's own budget to the pool's, so their total stays the same. */
  addBudgetToPool?: boolean;
  budget: number;
  alertThreshold?: number;
  enabled?: boolean;
  /** Reason recorded in the budget history when budget or threshold changes. */
  budgetNote?: string;
  /** Bind a full key without sending it: keyFingerprint and officialKeyMask computed in the browser. */
  apiKeyHash?: string;
  apiKeyMask?: string;
}
export interface OfficialKey {
  name: string;
  maskedKey: string;
  id: string;
  createdAt?: string | null;
  lastUsedAt?: string | null;
}
/** Live per-key usage read from the official usage page; independent of registered budgets. */
export interface OfficialKeyUsage extends OfficialKey {
  cost: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  activeDays: number;
  /** false for usage reported under a key that no longer exists */
  exists: boolean;
  registered: boolean;
}
export interface OfficialUsageResponse {
  accountId: string;
  currency: string;
  from: string;
  to: string;
  totalCost: number;
  keys: OfficialKeyUsage[];
}
/** Browser-extension access token; the secret is only returned once, at creation. */
export interface AccessToken {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}
export interface AccessTokenCreated extends AccessToken {
  token: string;
}
/**
 * What the extension needs on platform.deepseek.com: which DS Balance account the signed-in official
 * account is (by the SHA-256 of its login token, else by its API key names) and that account's keys.
 */
/** The extension build this server offers for download (written by the extension build). */
export interface ExtensionVersion {
  version: string;
  /** Content hash of the build: changes whenever any file of the extension changes. */
  build: string;
  /** The zip at /api/admin/ext/package: its byte size and SHA-256, checked before installing it. */
  size?: number;
  sha256?: string;
}
export interface ExtensionContextInput {
  /** SHA-256 hex of the page's userToken; the token itself is only sent when saving it. */
  tokenHash?: string;
  officialKeyNames?: string[];
  /** The account the admin picked for this login when it could not be recognised. */
  accountId?: string;
}
export interface ExtensionContext {
  user: { displayName: string };
  accounts: Account[];
  matchedAccountId: string | null;
  /** token: the page's login is the one DS Balance has; keys: matched by key names, token differs. */
  /**
   * token: the saved login is this page's login; keys: shares official key names with it;
   * manual: picked by the admin in the extension; only: the one account DS Balance has.
   */
  matchedBy: 'token' | 'keys' | 'manual' | 'only' | null;
  keys: ApiKey[];
  owners: { id: string; displayName: string }[];
  pools: { id: string; name: string; ownerId: string; currency: string }[];
}
/** All-time usage of one account from the DS Balance ledger, for 「全部」 on the official usage page. */
export interface ExtensionUsage {
  /** First day the ledger has usage for this account (or the chosen key); null when there is none. */
  firstDate: string | null;
  /** The ledger goes back further than the 366 days in usage. */
  truncated: boolean;
  usage: UsageResponse | null;
}
export interface ExtensionTokenResult {
  account: Account;
  sync: SyncResult;
}
export interface SyncResult {
  accountId: string;
  ok: boolean;
  message: string;
  records: number;
  errorKind?: SyncErrorKind;
}

/** All routes are prefixed /api. Mutations require X-CSRF-Token from session response; auth uses HttpOnly cookie.
 GET /setup -> SetupStatus; POST /setup {username,password,displayName} -> SessionResponse (first admin only)
 POST /auth/login {username,password} -> SessionResponse; POST /auth/logout -> {ok:true}; GET /auth/me -> SessionResponse
 GET /dashboard?days=7&keyId=... -> Dashboard (scoped to current user; admin sees all)
 GET /usage?from=YYYY-MM-DD&to=YYYY-MM-DD&keyId=...&currency=CNY -> UsageResponse
 GET /keys -> ApiKey[] (scoped); POST /keys/claim {apiKey:string} -> ApiKey (claim admin-registered unassigned key only)
 Admin only:
 GET /admin/accounts -> Account[]; POST /admin/accounts AccountInput -> Account;
 PATCH /admin/accounts/:id Partial<AccountInput> -> Account; DELETE /admin/accounts/:id -> {ok:true} (409 if attached keys)
 POST /admin/accounts/login OfficialLoginInput -> {userToken:string} (private official login, may require manual token)
 GET /admin/accounts/:id/official-keys -> OfficialKey[]
 GET /admin/accounts/:id/official-usage?days=30 -> OfficialUsageResponse (live from official, no registration needed)
 GET|POST /admin/accounts/browser-login, GET|DELETE /admin/accounts/browser-login/:id (visible Chrome on the server machine)
 POST /admin/accounts/:id/sync -> SyncResult; POST /admin/sync -> SyncResult[]
 GET /admin/keys -> ApiKey[]; POST /admin/keys KeyInput -> ApiKey; PATCH /admin/keys/:id Partial<KeyInput> -> ApiKey; DELETE /admin/keys/:id -> {ok:true}
 GET /admin/keys/:id/budget-history -> BudgetChange[] (newest first)
 GET /admin/pools -> QuotaPool[]; POST /admin/pools PoolInput -> QuotaPool; PATCH /admin/pools/:id Partial<PoolInput> -> QuotaPool
 DELETE /admin/pools/:id -> {ok:true} (its keys go back to their own budgets); GET /admin/pools/:id/budget-history -> BudgetChange[]
 GET /admin/access-tokens -> AccessToken[]; POST /admin/access-tokens {name} -> AccessTokenCreated; DELETE /admin/access-tokens/:id
 Browser extension (Authorization: Bearer dsb_…, no cookie/CSRF; CORS for extension origins; only these routes):
 POST /admin/ext/context ExtensionContextInput -> ExtensionContext
 POST /admin/ext/accounts/:id/token {userToken} -> ExtensionTokenResult (verifies with DeepSeek, then syncs)
 POST /admin/accounts/:id/sync; GET|POST /admin/keys; PATCH /admin/keys/:id; GET /admin/keys/:id/budget-history
 GET /admin/users -> User[]; POST /admin/users {username,password,displayName} -> User; PATCH /admin/users/:id {displayName?,password?} -> User
 GET /admin/notifications -> NotificationSettings; PUT /admin/notifications {enabled,domain?,appId?,appSecret?,chatId?,chatName?,dailyEnabled,dailyTime,timezone,anomalyEnabled?,anomalyMultiplier?,anomalyMinCost?} -> NotificationSettings
   (blank appSecret keeps current unless appId/domain changed; sends as the Feishu custom app's bot via tenant_access_token)
 POST /admin/notifications/chats {domain?,appId?,appSecret?} -> FeishuChat[] (groups the bot joined; blank fields use saved values)
 POST /admin/notifications/test -> {ok:true}; POST /admin/notifications/daily -> {ok:true}; GET /admin/notifications/logs -> NotificationLog[]
 GET /admin/settings -> AppSettings; PUT /admin/settings AppSettings -> AppSettings; GET /admin/audit -> AuditEntry[]
 User portal (no login, sessions and CSRF are not used):
 GET /portal/meta -> {demo:boolean}
 POST /portal/lookup PortalLookupRequest -> PortalLookupResponse (keys matched by SHA-256 fingerprint of the full API key;
   a key imported by sync without a fingerprint is bound on first lookup after DeepSeek accepts it;
   accounts not synced in the last 5 minutes are synced from DeepSeek before answering, waiting up to 20 s)
 Portal Feishu notifications (apply to every key in keyHashes that resolves; only holders of a key can see/change its config):
 POST /portal/notifier {keyHashes} -> PortalNotifierState; PUT /portal/notifier {keyHashes,config:PortalNotifierInput} -> PortalNotifierState
 DELETE /portal/notifier {apiKeys} -> PortalNotifierState; POST /portal/notifier/chats {apiKeys,domain,appId,appSecret?} -> FeishuChat[]
 POST /portal/notifier/test {apiKeys} -> {ok:true}
 Errors: {error:string,code?:string}. No demo fallback on upstream errors. Date window is inclusive, timezone Asia/Shanghai by default.
 */
export * from './keys.js';
export * from './number.js';
