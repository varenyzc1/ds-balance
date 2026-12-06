import { readSettings, type ApiReply, type Message, type UpdateInfo } from './shared';

/** Paths the extension ever calls; the server enforces the same list for its access tokens. */
const ALLOWED = [
  /^\/admin\/ext\/context$/,
  /^\/admin\/ext\/version$/,
  /^\/admin\/ext\/accounts\/[\w-]+\/token$/,
  /^\/admin\/ext\/accounts\/[\w-]+\/usage$/,
  /^\/admin\/accounts\/[\w-]+\/sync$/,
  /^\/admin\/keys$/,
  /^\/admin\/keys\/[\w-]+$/,
  /^\/admin\/ext\/keys\/[\w-]+\/official-name$/,
  /^\/admin\/keys\/[\w-]+\/budget-history$/,
];

async function installedBuild(): Promise<string> {
  try {
    const info = (await (await fetch(chrome.runtime.getURL('build.json'))).json()) as { build?: string };
    return typeof info.build === 'string' ? info.build : '';
  } catch {
    return '';
  }
}
async function updateInfo(): Promise<UpdateInfo> {
  const installed = await installedBuild();
  const reply = await handle({ type: 'api', method: 'GET', path: '/admin/ext/version' });
  const latest = reply.ok ? (reply.data as { build?: string; version?: string }) : null;
  return {
    installed,
    installedVersion: chrome.runtime.getManifest().version,
    latest: latest?.build ?? null,
    version: latest?.version ?? null,
  };
}

async function handle(message: Message, tabId?: number): Promise<ApiReply> {
  if (message.type === 'open-options') {
    await chrome.runtime.openOptionsPage();
    return { ok: true, data: null };
  }
  if (message.type === 'update-info') return { ok: true, data: await updateInfo() };
  if (message.type === 'open-update') {
    const query = new URLSearchParams({
      install: '1',
      ...(tabId !== undefined ? { tab: String(tabId) } : {}),
    });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`update.html?${query}`) });
    return { ok: true, data: null };
  }
  if (message.type === 'reload') {
    // Reloads the unpacked extension from its folder, picking up files an update copied there; the
    // restarted worker then reloads the tab that asked, so the new content script runs in it.
    const target = message.tabId ?? tabId;
    if (target !== undefined) await chrome.storage.local.set({ reloadTab: target });
    setTimeout(() => chrome.runtime.reload(), 100);
    return { ok: true, data: null };
  }
  if (!ALLOWED.some((pattern) => pattern.test(message.path)))
    return { ok: false, status: 0, error: '插件不允许调用这个接口' };
  const settings = await readSettings();
  if (!settings) return { ok: false, status: 0, error: '还没有连接 DS Balance', code: 'NOT_CONFIGURED' };
  let response: Response;
  try {
    response = await fetch(`${settings.serverUrl}/api${message.path}`, {
      method: message.method,
      credentials: 'omit',
      headers: {
        Authorization: `Bearer ${settings.token}`,
        ...(message.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: message.body === undefined ? undefined : JSON.stringify(message.body),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return { ok: false, status: 0, error: '连不上 DS Balance 服务，请检查插件设置里的服务地址' };
  }
  const data = (await response.json().catch(() => null)) as { error?: string; code?: string } | null;
  if (response.ok) return { ok: true, data };
  return {
    ok: false,
    status: response.status,
    error: data?.error || `DS Balance 返回 HTTP ${response.status}`,
    code: data?.code,
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const typed = message as Message;
  if (!typed || !['api', 'open-options', 'update-info', 'reload', 'open-update'].includes(typed.type)) return;
  handle(typed, sender.tab?.id).then(sendResponse, () =>
    sendResponse({ ok: false, status: 0, error: '插件内部错误' }),
  );
  return true;
});
chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());

// After a reload asked for by a page: reload that page so it runs the new content script.
void chrome.storage.local.get(['reloadTab']).then(async ({ reloadTab }) => {
  if (typeof reloadTab !== 'number') return;
  await chrome.storage.local.remove(['reloadTab']);
  await chrome.tabs.reload(reloadTab).catch(() => {});
});
