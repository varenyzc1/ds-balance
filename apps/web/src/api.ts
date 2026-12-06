import type { SessionResponse } from '@ds-balance/shared';
let csrfToken = '';
export function setSession(session: SessionResponse | null) {
  csrfToken = session?.csrfToken ?? '';
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}
type Transport = (url: string, init: RequestInit) => Promise<Response>;
let transport: Transport = (url, init) => fetch(url, init);
/** The static demo answers requests in the page instead of over the network. */
export function setTransport(next: Transport) {
  transport = next;
}
export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await transport(`/api${path}`, {
    method,
    signal,
    credentials: 'same-origin',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'X-CSRF-Token': csrfToken } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/') && path !== '/setup')
      window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(data?.error || `请求失败（${response.status}）`, response.status, data?.code);
  }
  return data as T;
}
export const money = (value: number | null | undefined, currency = 'CNY') =>
  value == null
    ? '待同步'
    : new Intl.NumberFormat('zh-CN', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
      }).format(value);
export const number = (value: number) =>
  new Intl.NumberFormat('zh-CN', { notation: value > 99999 ? 'compact' : 'standard' }).format(value);
export const dateTime = (value: string | null) =>
  value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '尚未同步';
