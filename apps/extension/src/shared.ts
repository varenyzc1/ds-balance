/** Messages between the content script / options page and the background service worker. */
export interface Settings {
  serverUrl: string;
  token: string;
  inline: boolean;
}
export type ApiRequest = { type: 'api'; method: 'GET' | 'POST' | 'PATCH'; path: string; body?: unknown };
export type Message = ApiRequest | { type: 'open-options' };
export type ApiReply<T = unknown> =
  { ok: true; data: T } | { ok: false; status: number; error: string; code?: string };

export async function readSettings(): Promise<Settings | null> {
  const saved = await chrome.storage.local.get(['serverUrl', 'token', 'inline']);
  if (
    typeof saved.serverUrl !== 'string' ||
    typeof saved.token !== 'string' ||
    !saved.serverUrl ||
    !saved.token
  )
    return null;
  return { serverUrl: saved.serverUrl, token: saved.token, inline: saved.inline !== false };
}
/** Normalises what the admin pastes as server address to an origin (path such as /admin dropped). */
export function serverOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin;
  } catch {
    return null;
  }
}
/** Calls the DS Balance admin API through the background worker (content scripts are bound by the page's CORS). */
export async function callApi<T>(method: ApiRequest['method'], path: string, body?: unknown): Promise<T> {
  let reply: ApiReply<T> | undefined;
  try {
    reply = await chrome.runtime.sendMessage<ApiReply<T>>({
      type: 'api',
      method,
      path,
      body,
    } satisfies Message);
  } catch {
    throw new ApiFailure(0, '插件已更新或被重新加载，请刷新页面');
  }
  if (!reply) throw new ApiFailure(0, '插件没有响应，请刷新页面');
  if (!reply.ok) throw new ApiFailure(reply.status, reply.error, reply.code);
  return reply.data;
}
export class ApiFailure extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** Plain HTTP to anything but this machine: the access token and official login travel readable. */
export const insecure = (origin: string): boolean =>
  origin.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(origin);
