import { keyFingerprint, officialKeyMask } from '@ds-balance/shared';
/**
 * Runs on platform.deepseek.com. Reads the signed-in official account's login token and key list the
 * same way the official pages do, asks DS Balance which of its accounts this is, then:
 * - puts a small budget badge after every key name on the API keys and usage pages (click to manage);
 * - shows a floating panel with the account's sync state, a one-click token update and all keys.
 * All text from the page or the server is inserted with textContent; UI lives in shadow roots.
 */
import type {
  ApiKey,
  BudgetChange,
  ExtensionContext,
  ExtensionTokenResult,
  SyncResult,
} from '@ds-balance/shared';
import {
  ApiFailure,
  callApi,
  checkUpdate,
  insecure,
  readFolder,
  readSettings,
  updateCommand,
  type Settings,
  type UpdateInfo,
} from './shared';
import { panelCss, badgeCss } from './styles';

interface OfficialKeyLite {
  name: string;
  maskedKey: string;
  /** As the official API returns them; needed to rename the key on DeepSeek. */
  trackingId: string | null;
  sensitiveId: string;
  createdAt: number | null;
  /** App-managed (DeepSeek Harness) keys cannot be edited on the official page either. */
  dsh: boolean;
}
const state: {
  settings: Settings | null;
  pageToken: string;
  tokenHash: string;
  officialKeys: OfficialKeyLite[];
  /** Why the official key list could not be read ('' when it was). */
  officialKeysError: string;
  /** Places on the page that carry a badge, shown in the panel to tell what the extension found. */
  badgeCount: number;
  /** Installed vs. offered build, and where the admin unpacked the extension (for the update command). */
  update: UpdateInfo | null;
  folder: string;
  context: ExtensionContext | null;
  error: string;
  loading: boolean;
  open: boolean;
  notice: { text: string; tone: 'ok' | 'bad' } | null;
} = {
  settings: null,
  pageToken: '',
  tokenHash: '',
  officialKeys: [],
  officialKeysError: '',
  badgeCount: 0,
  update: null,
  folder: '',
  context: null,
  error: '',
  loading: false,
  open: false,
  notice: null,
};

/* ---------- small DOM helper ---------- */
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function')
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key === 'className') el.className = String(value);
    else if (key in el && typeof value !== 'string') (el as unknown as Record<string, unknown>)[key] = value;
    else el.setAttribute(key, String(value));
  }
  for (const child of children) if (child) el.append(child);
  return el;
}
const money = (value: number, currency: string) =>
  new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
const dateTime = (value: string | null) =>
  value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '尚未同步';
const syncLabel: Record<string, string> = {
  auth: '登录已失效',
  schema: '官方接口可能已变更',
  network: '暂时连不上官方',
  other: '同步异常',
};

/* ---------- reading the official page ---------- */
/** Same rules as the server: a bare token, a quoted string, or {"value": "..."}. */
function readPageToken(): string {
  let value = '';
  try {
    value = (localStorage.getItem('userToken') ?? '').trim();
  } catch {
    return '';
  }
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
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** The official key list, read with the page's own login exactly like its API keys page does. */
async function readOfficialKeys(token: string): Promise<{ keys: OfficialKeyLite[]; error: string }> {
  try {
    const response = await fetch('/api/v0/users/get_api_keys', {
      headers: { authorization: `Bearer ${token}`, 'x-client-platform': 'web' },
      credentials: 'same-origin',
    });
    if (!response.ok) return { keys: [], error: `HTTP ${response.status}` };
    const body = (await response.json()) as {
      data?: { biz_data?: { api_keys?: Record<string, unknown>[] } };
    };
    const list = body.data?.biz_data?.api_keys;
    if (!Array.isArray(list)) return { keys: [], error: '返回格式无法识别' };
    const keys = list.flatMap((key) => {
      const tracking = typeof key.tracking_id === 'string' ? key.tracking_id : '';
      const name =
        typeof key.name === 'string' && key.name.trim()
          ? key.name
          : key.key_type === 'DSH'
            ? 'DeepSeek 托管 Key'
            : tracking;
      if (!name) return [];
      const masked = typeof key.sensitive_id === 'string' ? key.sensitive_id : '';
      return [
        {
          name,
          maskedKey: masked.length > 10 ? `${masked.slice(0, 6)}****${masked.slice(-4)}` : '',
          trackingId: tracking || null,
          sensitiveId: masked,
          createdAt: typeof key.created_at === 'number' ? key.created_at : null,
          dsh: key.key_type === 'DSH',
        },
      ];
    });
    return { keys, error: '' };
  } catch (error) {
    return { keys: [], error: (error as Error).message || '请求失败' };
  }
}
/**
 * Renames a key on DeepSeek with the page's own login, the same request the official 「编辑」 dialog sends
 * (POST /api/v0/users/edit_api_keys, action update; biz_code 2 means the name is too long).
 */
async function renameOfficialKey(key: OfficialKeyLite, name: string): Promise<void> {
  const token = readPageToken();
  if (!token) throw new ApiFailure(0, '没有读到官网的登录 Token，请刷新官网后再试');
  let response: Response;
  try {
    response = await fetch('/api/v0/users/edit_api_keys', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        authorization: `Bearer ${token}`,
        'x-client-platform': 'web',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        action: 'update',
        name,
        redacted_key: key.sensitiveId,
        created_at: key.createdAt,
        tracking_id: key.trackingId,
      }),
    });
  } catch {
    throw new ApiFailure(0, '连不上 DeepSeek，官网名称没有修改');
  }
  const body = (await response.json().catch(() => null)) as {
    code?: number;
    msg?: string;
    data?: { biz_code?: number; biz_msg?: string };
  } | null;
  const biz = body?.data?.biz_code;
  if (response.ok && body?.code === 0 && (biz === 0 || biz === undefined)) return;
  if (biz === 2) throw new ApiFailure(0, 'API Key 名称太长，官网没有修改');
  throw new ApiFailure(
    0,
    `官网没有修改名称：${body?.data?.biz_msg || body?.msg || `HTTP ${response.status}`}`,
  );
}
/** Accounts the admin picked by hand, per official login (by token fingerprint). */
async function readPicks(): Promise<Record<string, string>> {
  const saved = await chrome.storage.local.get(['picks']);
  return saved.picks && typeof saved.picks === 'object' ? (saved.picks as Record<string, string>) : {};
}
async function pickAccount(accountId: string | null): Promise<void> {
  const picks = await readPicks();
  if (accountId) picks[state.tokenHash || 'no-login'] = accountId;
  else delete picks[state.tokenHash || 'no-login'];
  await chrome.storage.local.set({ picks }); // storage.onChanged refreshes
}

/* ---------- data ---------- */
async function refresh(): Promise<void> {
  state.settings = await readSettings();
  if (!state.settings) {
    state.context = null;
    render();
    return;
  }
  state.loading = true;
  state.error = '';
  render();
  try {
    state.pageToken = readPageToken();
    state.tokenHash = state.pageToken ? await sha256(state.pageToken) : '';
    const official = state.pageToken
      ? await readOfficialKeys(state.pageToken)
      : { keys: [], error: '没有读到官网登录' };
    state.officialKeys = official.keys;
    state.officialKeysError = official.error;
    const picked = (await readPicks())[state.tokenHash || 'no-login'];
    state.context = await callApi<ExtensionContext>('POST', '/admin/ext/context', {
      ...(state.tokenHash ? { tokenHash: state.tokenHash } : {}),
      officialKeyNames: state.officialKeys.map((k) => k.name),
      ...(picked ? { accountId: picked } : {}),
    });
    [state.update, state.folder] = await Promise.all([checkUpdate(), readFolder()]);
  } catch (error) {
    state.error = (error as Error).message;
  } finally {
    state.loading = false;
    render();
    scheduleBadges();
  }
}
const account = () => state.context?.accounts.find((a) => a.id === state.context?.matchedAccountId) ?? null;
/** Official keys of this login that DS Balance has not registered yet. */
const unregistered = () => {
  const known = new Set(state.context?.keys.map((k) => k.officialKeyName));
  return state.officialKeys.filter((k) => !known.has(k.name));
};

/* ---------- floating panel ---------- */
const host = h('div', { id: 'ds-balance-extension' });
host.style.cssText = 'all: initial; position: fixed; z-index: 2147483646; right: 20px; bottom: 20px;';
const root = host.attachShadow({ mode: 'open' });
root.append(h('style', {}, panelCss));
const view = h('div', { className: 'dsb' });
root.append(view);
const dialogLayer = h('div');
root.append(dialogLayer);

function notify(text: string, tone: 'ok' | 'bad' = 'ok') {
  state.notice = { text, tone };
  render();
}
async function act(label: string, run: () => Promise<string | void>, button?: HTMLButtonElement) {
  if (button) {
    button.disabled = true;
    button.textContent = label;
  }
  try {
    const message = await run();
    if (message) notify(message);
  } catch (error) {
    notify((error as Error).message, 'bad');
  } finally {
    await refresh();
  }
}

function launcher(): HTMLElement {
  const a = account();
  const warn =
    !!state.error ||
    !state.settings ||
    (state.context && (!a || state.context.matchedBy === 'keys' || a.syncStatus === 'error'));
  return h(
    'button',
    {
      className: `launcher ${warn ? 'warn' : ''}`,
      title: 'DS Balance 助手',
      'aria-expanded': String(state.open),
      onClick: () => {
        state.open = !state.open;
        render();
      },
    },
    h('span', { className: 'dot' }),
    'DS Balance',
    a ? h('small', {}, a.name) : null,
    updateAvailable() ? h('span', { className: 'pill' }, '有更新') : null,
  );
}
const updateAvailable = () =>
  !!state.update?.latest && !!state.update.installed && state.update.latest !== state.update.installed;
/** Shown at the top of the panel when the server offers a newer build. */
function updateSection(): HTMLElement {
  const folder = state.folder.trim();
  const command = folder ? updateCommand(state.settings!.serverUrl, folder) : '';
  return h(
    'section',
    { className: 'update-box' },
    h('strong', {}, '插件有新版本'),
    h(
      'p',
      { className: 'muted' },
      folder
        ? '复制下面的命令，粘贴到终端运行，然后点“重新加载插件”。'
        : '先在插件设置里填写插件所在的文件夹，就能生成一键更新命令。',
    ),
    command ? h('pre', {}, command) : null,
    h(
      'div',
      { className: 'row' },
      command
        ? h(
            'button',
            {
              className: 'primary',
              onClick: async (e: Event) => {
                const button = e.currentTarget as HTMLButtonElement;
                try {
                  await navigator.clipboard.writeText(command);
                  button.textContent = '已复制，粘贴到终端运行';
                } catch {
                  button.textContent = '复制失败，请手动选中命令';
                }
              },
            },
            '复制更新命令',
          )
        : h(
            'button',
            {
              className: 'primary',
              onClick: () => void chrome.runtime.sendMessage({ type: 'open-options' }),
            },
            '打开插件设置',
          ),
      h(
        'button',
        {
          onClick: () => {
            void chrome.runtime.sendMessage({ type: 'reload' }).catch(() => {});
            // The restarted extension reloads this tab itself; this is the fallback if it does not.
            window.setTimeout(() => location.reload(), 3000);
          },
        },
        '重新加载插件',
      ),
    ),
  );
}

function accountSection(): HTMLElement {
  const context = state.context!;
  const a = account();
  if (!state.pageToken)
    return h(
      'section',
      {},
      h('p', { className: 'muted' }, '请先登录 DeepSeek 官网，插件会识别当前登录的账号。'),
    );
  if (!a) {
    const select = h(
      'select',
      { 'aria-label': '选择 DS Balance 账号' },
      ...context.accounts.map((acc) => h('option', { value: acc.id }, acc.name)),
    );
    return h(
      'section',
      {},
      h(
        'p',
        { className: 'warn-box' },
        context.accounts.length
          ? '没能自动认出官网当前登录的是 DS Balance 里的哪个账号。请选择对应的账号，插件会记住这个选择。'
          : 'DS Balance 里还没有官方账号，请先在管理端「官方账号」接入。',
      ),
      context.accounts.length
        ? h(
            'div',
            { className: 'stack' },
            select,
            h(
              'div',
              { className: 'row' },
              h(
                'button',
                {
                  className: 'primary',
                  onClick: () => void pickAccount(select.value),
                },
                '按这个账号显示',
              ),
              h(
                'button',
                {
                  onClick: (e: Event) =>
                    void act('保存中…', () => saveToken(select.value), e.currentTarget as HTMLButtonElement),
                },
                '把当前登录保存到该账号',
              ),
            ),
          )
        : null,
    );
  }
  const stale = context.matchedBy !== 'token';
  const staleText =
    context.matchedBy === 'keys'
      ? '官网当前登录的 Token 和 DS Balance 保存的不一样，保存的那个可能已经过期。'
      : context.matchedBy === 'manual'
        ? '这是你手动选择的账号。官网当前登录的 Token 和 DS Balance 保存的不一样。'
        : '没能确认官网当前登录的就是这个账号（DS Balance 里只有这一个账号，先按它显示）。';
  return h(
    'section',
    {},
    h(
      'div',
      { className: 'account' },
      h('strong', {}, `官方账号「${a.name}」`),
      h(
        'span',
        { className: `status ${a.syncStatus === 'error' ? 'bad' : 'ok'}` },
        a.syncStatus === 'ok'
          ? '同步正常'
          : a.syncStatus === 'never'
            ? '待首次同步'
            : syncLabel[a.syncErrorKind ?? 'other'],
      ),
    ),
    h('p', { className: 'muted' }, `最近同步：${dateTime(a.lastSyncAt)}`),
    a.syncStatus === 'error' && a.syncError ? h('p', { className: 'bad-text' }, a.syncError) : null,
    stale ? h('p', { className: 'warn-box' }, staleText) : null,
    h(
      'div',
      { className: 'row' },
      stale
        ? h(
            'button',
            {
              className: 'primary',
              onClick: (e: Event) =>
                void act('更新中…', () => saveToken(a.id), e.currentTarget as HTMLButtonElement),
            },
            '用当前登录更新 Token',
          )
        : null,
      h(
        'button',
        {
          onClick: (e: Event) =>
            void act(
              '同步中…',
              async () => {
                const result = await callApi<SyncResult>('POST', `/admin/accounts/${a.id}/sync`);
                if (!result.ok) throw new ApiFailure(0, `同步失败：${result.message}`);
                return '同步完成';
              },
              e.currentTarget as HTMLButtonElement,
            ),
        },
        '立即同步',
      ),
      context.matchedBy === 'manual'
        ? h('button', { className: 'link', onClick: () => void pickAccount(null) }, '换一个账号')
        : null,
      h(
        'a',
        { href: `${state.settings!.serverUrl}/admin/keys`, target: '_blank', rel: 'noopener' },
        '打开管理端',
      ),
    ),
  );
}
/** What the extension could read, so a page that changed shape can be told apart from a setup problem. */
function diagnostics(): HTMLElement {
  const parts = [
    state.pageToken ? '官网登录：已读取' : '官网登录：未读到',
    state.officialKeysError
      ? `官网 Key 列表：读取失败（${state.officialKeysError}）`
      : `官网 Key 列表：${state.officialKeys.length} 个`,
    state.settings?.inline ? `页面标注：${state.badgeCount} 处` : '页面标注：已关闭',
  ];
  return h('p', { className: 'diag' }, parts.join(' · '));
}
async function saveToken(accountId: string): Promise<string> {
  const token = readPageToken();
  if (!token) throw new ApiFailure(0, '没有读到官网的登录 Token，请刷新官网后再试');
  if (
    insecure(state.settings!.serverUrl) &&
    !window.confirm(
      'DS Balance 服务地址是 http，官网登录 Token 会以明文经过网络，可能被同一网络中的人截获。仍要发送吗？\n\n建议先为服务配置 HTTPS。',
    )
  )
    throw new ApiFailure(0, '已取消：服务未使用 HTTPS');
  const result = await callApi<ExtensionTokenResult>('POST', `/admin/ext/accounts/${accountId}/token`, {
    userToken: token,
  });
  return result.sync.ok
    ? `已保存「${result.account.name}」的登录 Token，并完成同步`
    : `Token 已保存，但同步失败：${result.sync.message}`;
}

function keyRow(key: ApiKey): HTMLElement {
  const low = key.budget > 0 && key.remaining <= key.alertThreshold;
  return h(
    'li',
    {},
    h(
      'div',
      { className: 'key-main' },
      h('strong', {}, key.name),
      key.name !== key.officialKeyName ? h('small', {}, `官方：${key.officialKeyName}`) : null,
      h('small', {}, `${key.ownerName ?? '未指定归属人'}${key.enabled ? '' : ' · 未监控'}`),
    ),
    h(
      'div',
      { className: 'key-figures' },
      key.budget > 0
        ? h('b', { className: low ? 'bad-text' : '' }, `剩余 ${money(key.remaining, key.currency)}`)
        : h('b', { className: 'muted' }, '未分配预算'),
      h(
        'small',
        {},
        key.budget > 0
          ? `${money(key.used, key.currency)} / ${money(key.budget, key.currency)}`
          : `已用 ${money(key.used, key.currency)}`,
      ),
      forecastLabel(key) ? h('small', {}, forecastLabel(key)!) : null,
    ),
    h('button', { onClick: () => openEditor(key) }, '管理'),
  );
}
function forecastLabel(key: ApiKey): string | null {
  const f = key.forecast;
  if (!f) return null;
  if (f.daysLeft === 0) return '预算已用完';
  if (f.daysLeft === null) return null;
  return f.daysLeft > 365 ? '一年以上用不完' : `约 ${f.daysLeft} 天后用完`;
}

/** A short message above the launcher that goes away by itself (the panel would cover the table). */
let toast: { text: string; timer: number } | null = null;
function showToast(text: string): void {
  if (toast) window.clearTimeout(toast.timer);
  toast = { text, timer: window.setTimeout(() => ((toast = null), render()), 6000) };
  render();
}
function render(): void {
  view.replaceChildren(launcher());
  if (toast && !state.open) view.append(h('p', { className: 'toast', role: 'status' }, toast.text));
  if (!state.open) return;
  const body = h('div', { className: 'panel', role: 'dialog', 'aria-label': 'DS Balance 助手' });
  body.append(
    h(
      'header',
      {},
      h('strong', {}, 'DS Balance 助手'),
      h(
        'button',
        {
          className: 'ghost',
          'aria-label': '收起',
          onClick: () => {
            state.open = false;
            render();
          },
        },
        '×',
      ),
    ),
  );
  if (state.notice)
    body.append(h('p', { className: `notice ${state.notice.tone}`, role: 'status' }, state.notice.text));
  if (state.settings && updateAvailable()) body.append(updateSection());
  if (!state.settings) {
    body.append(
      h('p', {}, '还没有连接 DS Balance。'),
      h(
        'button',
        { className: 'primary', onClick: () => void chrome.runtime.sendMessage({ type: 'open-options' }) },
        '打开插件设置',
      ),
    );
  } else if (state.loading && !state.context) {
    body.append(h('p', { className: 'muted' }, '正在读取…'));
  } else if (state.error) {
    body.append(
      h('p', { className: 'bad-text' }, state.error),
      h(
        'div',
        { className: 'row' },
        h('button', { onClick: () => void refresh() }, '重试'),
        h('button', { onClick: () => void chrome.runtime.sendMessage({ type: 'open-options' }) }, '插件设置'),
      ),
    );
  } else if (state.context) {
    body.append(accountSection());
    const a = account();
    if (a) {
      const keys = [...state.context.keys].sort((x, y) => x.name.localeCompare(y.name, 'zh-CN'));
      const missing = unregistered();
      body.append(h('h3', {}, `API Key（${keys.length}）`));
      body.append(
        keys.length
          ? h('ul', { className: 'keys' }, ...keys.map(keyRow))
          : h('p', { className: 'muted' }, '还没有登记的 Key。'),
      );
      if (missing.length)
        body.append(
          h(
            'div',
            {},
            h('h3', {}, `官网上还没登记的 Key（${missing.length}）`),
            h(
              'ul',
              { className: 'keys' },
              ...missing.map((k) =>
                h(
                  'li',
                  {},
                  h(
                    'div',
                    { className: 'key-main' },
                    h('strong', {}, k.name),
                    h('small', {}, k.maskedKey || ''),
                  ),
                  h('button', { onClick: () => openEditor(null, k) }, '登记'),
                ),
              ),
            ),
          ),
        );
    }
    body.append(diagnostics());
  }
  view.append(body);
}

/* ---------- key editor ---------- */
function openEditor(
  key: ApiKey | null,
  givenOfficial?: OfficialKeyLite,
  officialButton?: Element | null,
): void {
  const context = state.context;
  const a = account();
  if (!context || !a) return;
  const official = givenOfficial ?? state.officialKeys.find((k) => k.name === key?.officialKeyName);
  const renamable = !!official && !official.dsh && !!official.trackingId;
  const currency = key?.currency ?? a.currency;
  const field = (label: string, input: HTMLElement, hint?: string) =>
    h('label', {}, h('span', {}, label), input, hint ? h('small', {}, hint) : null);
  const name = h('input', { value: key?.name ?? official?.name ?? '', required: true, maxLength: 80 });
  const officialName = h('input', { value: official?.name ?? '', required: true, maxLength: 128 });
  // While the display name just repeats the official one, renaming the key renames both.
  let mirrored = name.value === officialName.value;
  name.addEventListener('input', () => (mirrored = name.value === officialName.value));
  officialName.addEventListener('input', () => {
    if (mirrored) name.value = officialName.value;
  });
  const owner = h(
    'select',
    {},
    h('option', { value: '' }, '不指定'),
    ...context.owners.map((o) =>
      h('option', { value: o.id, selected: key?.ownerId === o.id }, o.displayName),
    ),
  );
  const budget = h('input', {
    type: 'number',
    min: '0',
    step: '0.01',
    required: true,
    value: String(key?.budget ?? 0),
  });
  const threshold = h('input', {
    type: 'number',
    min: '0',
    step: '0.01',
    required: true,
    value: String(key?.alertThreshold ?? 10),
  });
  const enabled = h('input', { type: 'checkbox', checked: key ? key.enabled : true });
  const fullKey = h('input', {
    type: 'password',
    autocomplete: 'off',
    placeholder:
      key?.portalStatus === 'linked'
        ? '已绑定，留空保持不变'
        : `粘贴完整的 sk-…（应与 ${key?.maskedKey ?? official?.maskedKey ?? '官方掩码'} 一致）`,
  });
  const note = h('input', { maxLength: 200, placeholder: '例如：12 月追加 50 元' });
  const error = h('p', { className: 'bad-text', role: 'alert' });
  const save = h('button', { className: 'primary', type: 'submit' }, key ? '保存' : '登记');
  const close = () => dialogLayer.replaceChildren();
  const history = h('div', { className: 'history' });
  const form = h(
    'form',
    {
      onSubmit: async (event: Event) => {
        event.preventDefault();
        save.disabled = true;
        error.textContent = '';
        const body = {
          name: name.value.trim(),
          ownerId: owner.value || null,
          budget: Number(budget.value),
          alertThreshold: Number(threshold.value),
          enabled: enabled.checked,
          // Only the fingerprint and official mask leave the browser, never the key itself.
          ...(fullKey.value.trim()
            ? { apiKeyHash: keyFingerprint(fullKey.value), apiKeyMask: officialKeyMask(fullKey.value) }
            : {}),
          ...(note.value.trim() ? { budgetNote: note.value.trim() } : {}),
        };
        const newOfficial = officialName.value.trim();
        const renaming = renamable && newOfficial !== official!.name;
        let renamed = false;
        try {
          if (renaming) {
            await renameOfficialKey(official!, newOfficial);
            renamed = true;
            if (key)
              await callApi('POST', `/admin/ext/keys/${key.id}/official-name`, {
                officialKeyName: newOfficial,
              });
          }
          if (key) await callApi('PATCH', `/admin/keys/${key.id}`, body);
          else
            await callApi('POST', '/admin/keys', {
              ...body,
              accountId: a.id,
              officialKeyName: renaming ? newOfficial : official!.name,
            });
          close();
          const text = key ? `已保存「${body.name}」` : `已登记「${body.name}」`;
          if (renamed) {
            // The official table still holds the old name; reload it, and say so after the reload.
            sessionStorage.setItem('dsb-notice', `${text}，官网名称已改为「${newOfficial}」`);
            location.reload();
            return;
          }
          state.notice = { text, tone: 'ok' };
          await refresh();
        } catch (failure) {
          if (renamed)
            error.textContent = `官网名称已改为「${newOfficial}」，但 DS Balance 没有保存：${(failure as Error).message}。请再点一次保存（不要刷新页面）。`;
          else error.textContent = (failure as Error).message;
          save.disabled = false;
        }
      },
    },
    h(
      'header',
      {},
      h('strong', {}, key ? `管理 Key · ${key.name}` : `登记 Key · ${official!.name}`),
      h('button', { type: 'button', className: 'ghost', 'aria-label': '关闭', onClick: close }, '×'),
    ),
    key
      ? h(
          'p',
          { className: 'muted' },
          `${key.maskedKey} · 已用 ${money(key.used, currency)}${key.budget > 0 ? ` · 剩余 ${money(key.remaining, currency)}` : ''}`,
        )
      : h('p', { className: 'muted' }, `将登记到官方账号「${a.name}」，同步后开始记账。`),
    renamable
      ? field('API Key 名称（官网）', officialName, '修改后会同时改掉 DeepSeek 官网上的名称，账本照常保留')
      : null,
    field('显示名称（DS Balance）', name),
    field('归属人', owner, '新增归属人请到管理端「归属人」页面'),
    h('div', { className: 'grid' }, field(`预算（${currency}）`, budget), field('低余额阈值', threshold)),
    field(
      '完整 API Key',
      fullKey,
      key?.portalStatus === 'linked'
        ? '已绑定：成员在用户端粘贴这个 Key 就能查用量'
        : '选填。绑定后成员可在用户端查询；只保存指纹',
    ),
    field('调整说明', note, '选填，预算或阈值变化时记入调整记录'),
    h('label', { className: 'check' }, enabled, h('span', {}, '启用监控与告警')),
    error,
    h(
      'div',
      { className: 'row end' },
      officialButton
        ? h(
            'button',
            {
              type: 'button',
              className: 'link start',
              title: '打开 DeepSeek 自己的编辑窗口（例如修改实验性设置）',
              onClick: () => {
                close();
                passThrough = officialButton;
                (officialButton as HTMLElement).click();
              },
            },
            '使用官方编辑',
          )
        : null,
      h('button', { type: 'button', onClick: close }, '取消'),
      save,
    ),
    key ? history : null,
  );
  dialogLayer.replaceChildren(
    h(
      'div',
      {
        className: 'overlay',
        onClick: (event: Event) => {
          if (event.target === event.currentTarget) close();
        },
      },
      h('div', { className: 'dialog', role: 'dialog', 'aria-modal': 'true' }, form),
    ),
  );
  name.focus();
  if (key)
    void callApi<BudgetChange[]>('GET', `/admin/keys/${key.id}/budget-history`)
      .then((changes) => {
        if (!changes.length) return;
        history.append(
          h('h4', {}, '最近的预算调整'),
          h(
            'ul',
            {},
            ...changes
              .slice(0, 5)
              .map((c) =>
                h(
                  'li',
                  {},
                  h(
                    'span',
                    {},
                    c.oldBudget === null
                      ? `登记 ${money(c.newBudget, currency)}`
                      : `${money(c.oldBudget, currency)} → ${money(c.newBudget, currency)}`,
                    c.note ? `（${c.note}）` : '',
                  ),
                  h('small', {}, `${c.actor} · ${dateTime(c.createdAt)}`),
                ),
              ),
          ),
        );
      })
      .catch(() => {});
}

/* ---------- the official API keys page: a DS Balance column, and our editor in place of theirs ---------- */
const BADGE = 'dsb-key-badge';
/** Marks the header, cells and col this extension adds to the official table. */
const OURS = 'data-dsb';
let badgeTimer = 0;
function scheduleBadges(): void {
  window.clearTimeout(badgeTimer);
  badgeTimer = window.setTimeout(placeBadges, 300);
}
/** Only the API keys page; the usage page (filters, charts) is left alone. */
const onKeyPages = () => /\/api[_-]?keys/i.test(location.pathname);
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
const CELL = 'td, th, [role="cell"], [role="gridcell"]';
const ROW = 'tr, [role="row"]';
/** A redacted key as the page may print it: same first 6 and last 4 characters, stars in between. */
function maskMatches(text: string, mask: string): boolean {
  return (
    mask.length > 10 &&
    text.length >= 10 &&
    text.length <= 80 &&
    text.includes('*') &&
    text.startsWith(mask.slice(0, 6)) &&
    text.endsWith(mask.slice(-4))
  );
}
const ownCells = (row: Element) => [...row.children].filter((c) => !c.hasAttribute(OURS));
/** The official key a table row shows: by the name cell, else by the redacted key. */
function officialForRow(row: Element): OfficialKeyLite | null {
  const cells = ownCells(row);
  if (cells.length < 2) return null;
  const first = cells[0]!;
  const titled = first.querySelector('[title]')?.getAttribute('title') ?? '';
  const name = normalize(titled || first.textContent || '');
  const byName = state.officialKeys.find((k) => k.name === name);
  if (byName) return byName;
  for (const cell of cells) {
    const text = normalize(cell.textContent ?? '');
    const byMask = state.officialKeys.find((k) => maskMatches(text, k.maskedKey));
    if (byMask) return byMask;
  }
  return null;
}
/** The official keys table (div.ds-table > table), when the page shows one with our keys in it. */
function officialTable(): HTMLTableElement | null {
  for (const table of document.querySelectorAll<HTMLTableElement>('.ds-table table, table')) {
    const rows = table.tBodies[0]?.rows;
    if (table.tHead?.rows[0] && rows && [...rows].some((row) => officialForRow(row))) return table;
  }
  return null;
}
function placeBadges(): void {
  const enabled = state.settings?.inline && onKeyPages() && account();
  if (!enabled) {
    document.querySelectorAll(`${BADGE}, [${OURS}]`).forEach((el) => el.remove());
    setBadgeCount(0);
    return;
  }
  const table = officialTable();
  setBadgeCount(table ? placeColumn(table) : placeInline());
}
/** Inserted just before the actions column, so the official sticky end column stays last. */
function insertBeforeLast(parent: Element, el: Element): void {
  const own = ownCells(parent);
  parent.insertBefore(el, own.length > 1 ? own[own.length - 1]! : null);
}
function placeColumn(table: HTMLTableElement): number {
  const registered = new Map(state.context!.keys.map((k) => [k.officialKeyName, k]));
  const head = table.tHead!.rows[0]!;
  if (!head.querySelector(`:scope > [${OURS}]`)) {
    const th = document.createElement('th');
    th.className = 'ds-table-th';
    th.setAttribute(OURS, '');
    th.textContent = 'DS Balance 预算';
    insertBeforeLast(head, th);
    const cols = table.querySelector('colgroup');
    if (cols && !cols.querySelector(`:scope > [${OURS}]`)) {
      const col = document.createElement('col');
      col.setAttribute(OURS, '');
      insertBeforeLast(cols, col);
    }
  }
  let count = 0;
  for (const row of table.tBodies[0]!.rows) {
    const official = officialForRow(row);
    const existing = row.querySelector<HTMLElement>(`:scope > td[${OURS}]`);
    if (!official) {
      // Loading or empty rows span the whole table: widen them by our column.
      const only = ownCells(row);
      if (only.length === 1 && (only[0] as HTMLTableCellElement).colSpan > 1 && !existing)
        (only[0] as HTMLTableCellElement).colSpan += 1;
      existing?.remove();
      continue;
    }
    const key = registered.get(official.name) ?? null;
    const signature = `${badgeSignature(key ?? undefined, official.name)}:${key?.ownerName ?? ''}`;
    count++;
    if (existing?.getAttribute('data-signature') === signature) continue;
    const td = existing ?? document.createElement('td');
    td.className = 'ds-table-td';
    td.setAttribute(OURS, '');
    td.setAttribute('data-signature', signature);
    const el = badge(key, official, signature, true);
    el.style.cssText = 'all: initial; display: block;';
    td.replaceChildren(el);
    if (!existing) insertBeforeLast(row, td);
  }
  return count;
}
/** Fallback for a page without the official table: a badge next to each key name. */
function placeInline(): number {
  const registered = new Map(state.context!.keys.map((k) => [k.officialKeyName, k]));
  const missing = new Map(unregistered().map((k) => [k.name, k]));
  const names = new Set([...registered.keys(), ...missing.keys()]);
  const masks = state.officialKeys.filter((k) => k.maskedKey && names.has(k.name));
  // One badge per key and row: a name on the page wins over its redacted key.
  const anchors = new Map<Element, { name: string; container: Element; byName: boolean }>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent) continue;
    const text = normalize(node.nodeValue ?? '');
    if (!text || text.length > 300) continue;
    let name = names.has(text) ? text : '';
    const byName = !!name;
    if (!name) name = masks.find((k) => maskMatches(text, k.maskedKey))?.name ?? '';
    if (!name) continue;
    if (
      parent.closest(
        `#ds-balance-extension, ${BADGE}, script, style, textarea, input, select, option, svg, [contenteditable="true"], [role="listbox"], [role="menu"], [role="option"]`,
      )
    )
      continue;
    // Inside a table cell the badge goes on its own line in that cell, outside any clipped name box.
    const container = parent.closest(CELL) ?? parent;
    const row = container.closest(ROW) ?? container;
    const previous = anchors.get(row);
    if (previous && (previous.byName || !byName)) continue;
    anchors.set(row, { name, container, byName });
  }
  const keep = new Set<Element>();
  for (const { name, container } of anchors.values()) {
    const existing = container.querySelector(`:scope > ${BADGE}`);
    const signature = badgeSignature(registered.get(name), name);
    if (existing?.getAttribute('data-signature') === signature) {
      keep.add(existing);
      continue;
    }
    existing?.remove();
    const el = badge(registered.get(name) ?? null, missing.get(name), signature, false);
    if (container.matches(CELL)) el.style.cssText = BLOCK_BADGE;
    container.append(el);
    keep.add(el);
  }
  document.querySelectorAll(BADGE).forEach((el) => {
    if (!keep.has(el)) el.remove();
  });
  return keep.size;
}
function setBadgeCount(count: number): void {
  if (state.badgeCount === count) return;
  state.badgeCount = count;
  if (state.open) render();
}
const INLINE_BADGE = 'all: initial; display: inline-block; margin-left: 10px; vertical-align: middle;';
const BLOCK_BADGE = 'all: initial; display: block; margin-top: 6px; max-width: 100%;';
function badgeSignature(key: ApiKey | undefined, name: string): string {
  return key
    ? `${key.id}:${key.name}:${key.budget}:${key.remaining}:${key.ownerId}:${key.forecast?.daysLeft}`
    : `new:${name}`;
}
/** The budget figure for one key; in the table column also who it belongs to. */
function badge(
  key: ApiKey | null,
  official: OfficialKeyLite | undefined,
  signature: string,
  detailed: boolean,
): HTMLElement {
  const el = document.createElement(BADGE);
  el.setAttribute('data-signature', signature);
  el.style.cssText = INLINE_BADGE;
  const shadow = el.attachShadow({ mode: 'open' });
  const low =
    key && key.budget > 0 && (key.remaining <= key.alertThreshold || (key.forecast?.daysLeft ?? 99) <= 7);
  const text = !key
    ? '未登记 · 点此登记'
    : key.budget > 0
      ? [`剩余 ${money(key.remaining, key.currency)}`, forecastLabel(key)].filter(Boolean).join(' · ')
      : '未分配预算';
  const button = h(
    'button',
    {
      className: `badge ${!key ? 'new' : low ? 'low' : key.budget > 0 ? 'ok' : 'none'}`,
      title: key
        ? `DS Balance：${key.name} · ${key.ownerName ?? '未指定归属人'}${key.budget > 0 ? ` · 预算 ${money(key.budget, key.currency)}` : ''}（点击管理）`
        : 'DS Balance 还没有登记这个 Key，点击登记',
      onClick: (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        if (key) openEditor(key, official);
        else if (official) openEditor(null, official);
      },
    },
    text,
  );
  shadow.append(h('style', {}, badgeCss), button);
  if (detailed && key)
    shadow.append(
      h(
        'div',
        { className: 'detail' },
        [
          key.name !== key.officialKeyName ? key.name : '',
          key.ownerName ?? '未指定归属人',
          key.budget > 0 ? `预算 ${money(key.budget, key.currency)}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
  return el;
}

/*
 * The official 「编辑」 (first icon button in the last column) opens our editor instead, which also renames
 * the key on DeepSeek. 「使用官方编辑」 in our editor lets one click through to theirs.
 */
let passThrough: Element | null = null;
function editButtonRow(target: EventTarget | null): Element | null {
  const button = target instanceof Element ? target.closest('button') : null;
  const cell = button?.closest('td');
  const row = cell?.closest('tr');
  if (!button || !cell || !row || !row.closest('table')?.tHead) return null;
  const own = ownCells(row);
  if (own[own.length - 1] !== cell || cell.querySelector('button') !== button) return null;
  return (button as HTMLButtonElement).disabled ? null : row;
}
window.addEventListener(
  'click',
  (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (button && button === passThrough) {
      passThrough = null;
      return;
    }
    if (!state.settings || !onKeyPages() || !account()) return;
    const row = editButtonRow(event.target);
    const official = row ? officialForRow(row) : null;
    if (!official || official.dsh) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const key = state.context!.keys.find((k) => k.officialKeyName === official.name) ?? null;
    openEditor(key, official, button);
  },
  true,
);

/* ---------- start ---------- */
document.documentElement.append(host);
// A rename reloads the page; show what was saved once it is back.
try {
  const saved = sessionStorage.getItem('dsb-notice');
  if (saved) {
    sessionStorage.removeItem('dsb-notice');
    showToast(saved);
  }
} catch {
  /* storage blocked */
}
new MutationObserver((mutations) => {
  // Ignore our own badges being added, or the observer would keep waking itself up.
  const external = mutations.some(
    (m) =>
      m.type === 'characterData' ||
      [...m.addedNodes, ...m.removedNodes].some(
        (n) => !(n instanceof Element && (n.localName === BADGE || n.hasAttribute(OURS))),
      ),
  );
  if (external) scheduleBadges();
}).observe(document.body, { childList: true, subtree: true, characterData: true });
chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'local') void refresh();
});
// Signing in or out in another tab changes the token; check again when this tab comes back.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && readPageToken() !== state.pageToken) void refresh();
});
void refresh();
