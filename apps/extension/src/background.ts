import { readSettings, type ApiReply, type Message } from './shared';

/** Paths the extension ever calls; the server enforces the same list for its access tokens. */
const ALLOWED = [
  /^\/admin\/ext\/context$/,
  /^\/admin\/ext\/accounts\/[\w-]+\/token$/,
  /^\/admin\/accounts\/[\w-]+\/sync$/,
  /^\/admin\/keys$/,
  /^\/admin\/keys\/[\w-]+$/,
  /^\/admin\/keys\/[\w-]+\/budget-history$/,
];

async function handle(message: Message): Promise<ApiReply> {
  if (message.type === 'open-options') {
    await chrome.runtime.openOptionsPage();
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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const typed = message as Message;
  if (!typed || (typed.type !== 'api' && typed.type !== 'open-options')) return;
  handle(typed).then(sendResponse, () => sendResponse({ ok: false, status: 0, error: '插件内部错误' }));
  return true;
});
chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());
