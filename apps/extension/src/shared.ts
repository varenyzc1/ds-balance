/** Messages between the content script / options page and the background service worker. */
export interface Settings {
  serverUrl: string;
  token: string;
  inline: boolean;
}
export type ApiRequest = { type: 'api'; method: 'GET' | 'POST' | 'PATCH'; path: string; body?: unknown };
export type Message =
  | ApiRequest
  | { type: 'open-options' }
  | { type: 'update-info' }
  /** tabId: the page to reload once the extension restarts (else the sender's tab). */
  | { type: 'reload'; tabId?: number }
  /** Opens the one-click update page; it returns to the sender's tab afterwards. */
  | { type: 'open-update' };
/** The installed build and the one the server offers; latest is null when the server could not say. */
export interface UpdateInfo {
  installed: string;
  /** chrome://extensions shows this one. */
  installedVersion: string;
  latest: string | null;
  version: string | null;
}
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

/** Where the admin unpacked the extension, to build the update command (optional). */
export async function readFolder(): Promise<string> {
  const saved = await chrome.storage.local.get(['folder']);
  return typeof saved.folder === 'string' ? saved.folder : '';
}
export const isWindows = () => /Windows/i.test(navigator.userAgent);
/**
 * One command that downloads the current build from the server and copies it over the unpacked
 * folder. It refuses to touch a folder that does not already hold the extension (no manifest.json).
 */
export function updateCommand(serverUrl: string, folder: string, windows = isWindows()): string {
  const zipUrl = `${serverUrl}/admin/downloads/ds-balance-extension.zip`;
  const dir = folder.trim().replace(/[\\/]+$/, '');
  if (windows) {
    const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
    // A relative folder means one under the home folder, wherever the terminal happens to be.
    const absolute = /^([a-z]:|[\\/]|~)/i.test(dir);
    const target = absolute ? q(dir) : `(Join-Path $HOME ${q(dir)})`;
    return [
      `$d=${target}; if (Test-Path (Join-Path $d 'manifest.json')) {`,
      `$t=Join-Path $env:TEMP ('dsb-'+[guid]::NewGuid()); New-Item -ItemType Directory $t | Out-Null;`,
      `Invoke-WebRequest ${q(zipUrl)} -OutFile "$t\\x.zip"; Expand-Archive "$t\\x.zip" $t;`,
      `Copy-Item "$t\\ds-balance-extension\\*" $d -Recurse -Force; Remove-Item $t -Recurse; '已更新' }`,
      `else { '这个文件夹里没有插件（找不到 manifest.json），请检查插件设置里的文件夹' }`,
    ].join(' ');
  }
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  // A relative folder means one under the home folder, wherever the terminal happens to be.
  const target =
    dir === '~'
      ? '"$HOME"'
      : dir.startsWith('~/')
        ? `"$HOME"/${q(dir.slice(2))}`
        : dir.startsWith('/')
          ? q(dir)
          : `"$HOME"/${q(dir)}`;
  return (
    `d=${target}; if [ -f "$d/manifest.json" ]; then t=$(mktemp -d) && ` +
    `curl -fsSL ${q(zipUrl)} -o "$t/x.zip" && unzip -q "$t/x.zip" -d "$t" && ` +
    `cp -R "$t/ds-balance-extension/." "$d/" && rm -rf "$t" && echo 已更新; ` +
    `else echo '这个文件夹里没有插件（找不到 manifest.json），请检查插件设置里的文件夹'; fi`
  );
}

/** Asks the background worker whether the server offers a newer build. */
export async function checkUpdate(): Promise<UpdateInfo | null> {
  try {
    const reply = await chrome.runtime.sendMessage<ApiReply<UpdateInfo>>({ type: 'update-info' });
    return reply?.ok ? reply.data : null;
  } catch {
    return null;
  }
}
