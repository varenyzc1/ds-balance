/**
 * One-click update of the unpacked extension, in place (approach of the 橡树发货助手 updater).
 *
 * The admin grants this page read/write access to the folder Chrome loads the extension from (File System
 * Access API; asked once, remembered in IndexedDB). An update then downloads the server's zip through the
 * token API, checks its size and SHA-256 against /admin/ext/version, unpacks it, backs up every file it
 * will replace, writes manifest.json last, reads everything back, and reloads the extension. A failure
 * puts the backup back; a page closed mid-write leaves a journal that 「恢复原版本」 replays.
 */
import type { ExtensionVersion } from '@ds-balance/shared';
import { readSettings } from './shared';
import {
  install as installFiles,
  restore as restoreFiles,
  unpack,
  validatePackage,
  verifyFolder as verifyAt,
  type DirectoryHandle,
  type Journal,
} from './update-core';

declare global {
  interface Window {
    showDirectoryPicker?: (options: { id?: string; mode: 'readwrite' }) => Promise<DirectoryHandle>;
  }
}
const runtime = { id: chrome.runtime.id, name: chrome.runtime.getManifest().name };
const verifyFolder = (dir: DirectoryHandle) => verifyAt(dir, (p) => chrome.runtime.getURL(p));
const restore = (dir: DirectoryHandle, journal: Journal) => restoreFiles(dir, journal, saved, runtime);

/* ---------- state kept across page loads (IndexedDB holds the folder handle and the journal) ---------- */
let database: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('dsb-updater', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('state');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  return database;
}
async function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const tx = (await db()).transaction('state', mode);
  const request = run(tx.objectStore('state'));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request.result as T);
    tx.onabort = () => reject(tx.error ?? new Error('无法保存更新记录'));
  });
}
const saved = {
  get: <T>(key: string) => store<T | undefined>('readonly', (s) => s.get(key)),
  set: (key: string, value: unknown) => store('readwrite', (s) => s.put(value, key)),
  delete: (key: string) => store('readwrite', (s) => s.delete(key)),
};
/* ---------- talking to DS Balance (this page is the extension's own, so it calls the API directly) ---------- */
async function api(path: string): Promise<Response> {
  const settings = await readSettings();
  if (!settings) throw new Error('还没有连接 DS Balance，请先在插件设置里填写服务地址和访问令牌');
  let response: Response;
  try {
    response = await fetch(`${settings.serverUrl}/api${path}`, {
      headers: { Authorization: `Bearer ${settings.token}` },
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new Error('连不上 DS Balance 服务，请检查网络');
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || `DS Balance 返回 HTTP ${response.status}`);
  }
  return response;
}
async function installedBuild(): Promise<string> {
  try {
    return (
      (
        (await (await fetch(chrome.runtime.getURL('build.json'), { cache: 'no-store' })).json()) as {
          build?: string;
        }
      ).build ?? ''
    );
  } catch {
    return '';
  }
}
async function download(release: ExtensionVersion): Promise<Map<string, Uint8Array>> {
  if (!release.sha256 || !release.size) throw new Error('服务端还没有提供更新包校验信息，请先更新服务端');
  const bytes = new Uint8Array(await (await api('/admin/ext/package')).arrayBuffer());
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (bytes.length !== release.size || hash !== release.sha256)
    throw new Error('更新包校验失败（可能服务端刚好在发布新版本），原插件没有改动，请重试');
  const files = await unpack(bytes);
  validatePackage(files, release, chrome.runtime.getManifest());
  return files;
}

/* ---------- the page ---------- */
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const returnTab = Number(params.get('tab')) || undefined;
let folder: DirectoryHandle | undefined;
let journal: Journal | undefined;
let release: ExtensionVersion | null = null;
let installed = '';
let busy = false;
const supported =
  typeof window.showDirectoryPicker === 'function' &&
  typeof DecompressionStream === 'function' &&
  !!crypto.subtle;

function status(text: string, tone: 'ok' | 'bad' | '' = '') {
  $('status').textContent = text;
  $('status').className = tone;
}
function render() {
  const fresh = !!release && release.build !== installed;
  $('folder-name').textContent = folder?.name ?? '尚未选择';
  $<HTMLButtonElement>('choose').textContent = folder ? '更换文件夹' : '选择文件夹';
  $<HTMLButtonElement>('choose').disabled = busy || !supported || !!journal;
  $<HTMLButtonElement>('install').disabled = busy || !supported || !fresh || !!journal;
  $<HTMLButtonElement>('install').textContent = folder ? '立即更新' : '选择插件文件夹并更新';
  $('recover').hidden = !journal;
  $<HTMLButtonElement>('recover').disabled = busy;
}
/** Permission prompts need the click itself: ask before any await. */
function access(choose: boolean): Promise<DirectoryHandle> {
  const asked =
    choose || !folder
      ? window.showDirectoryPicker!({ id: 'ds-balance-extension', mode: 'readwrite' })
      : folder.requestPermission({ mode: 'readwrite' }).then((p) => {
          if (p !== 'granted')
            throw Object.assign(new Error('没有得到文件夹的修改权限'), { name: 'NotAllowedError' });
          return folder!;
        });
  asked.catch(() => {});
  return asked;
}
async function exclusive(task: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  render();
  try {
    await navigator.locks.request('dsb-extension-update', { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('另一个更新页正在更新，请在那边完成');
      await task();
    });
  } catch (error) {
    const known: Record<string, string> = {
      AbortError: '已取消，原插件没有改动。',
      NotAllowedError: '没有得到文件夹的修改权限，原插件没有改动。',
      TimeoutError: '下载超时，请检查网络后重试。',
    };
    const e = error as Error;
    status(known[e.name] ?? e.message ?? '更新失败，请重试', e.name === 'AbortError' ? '' : 'bad');
  } finally {
    busy = false;
    journal = await saved.get<Journal>('journal').catch(() => journal);
    $('progress').hidden = true;
    render();
  }
}
async function remember(handle: DirectoryHandle): Promise<void> {
  await verifyFolder(handle);
  await saved.set('folder', handle);
  folder = handle;
}
async function reloadExtension(text: string): Promise<void> {
  status(text, 'ok');
  // The restarted extension reloads the DeepSeek tab this update was started from; this page closes.
  await chrome.runtime.sendMessage({ type: 'reload', tabId: returnTab });
}
async function update(handle: DirectoryHandle): Promise<void> {
  status('正在确认插件文件夹…');
  await remember(handle);
  // Ask again right before downloading, so the digest belongs to the zip about to be fetched.
  release = (await (await api('/admin/ext/version')).json()) as ExtensionVersion;
  if (release.build === installed) {
    status('已经是最新版本。', 'ok');
    return;
  }
  status(`正在下载并校验 v${release.version}…`);
  $('progress').hidden = false;
  $('progress').removeAttribute('value');
  const files = await download(release);
  status('正在备份并写入，请保持本页打开…');
  await installFiles(folder!, files, saved, runtime, (done, total) => {
    $<HTMLProgressElement>('progress').max = total;
    $<HTMLProgressElement>('progress').value = done;
    status(`正在写入文件 ${done}/${total}，请保持本页打开…`);
  });
  await reloadExtension('更新完成，正在重新加载插件；DeepSeek 页面会自动刷新。');
}
$('choose').addEventListener('click', () => {
  if (busy || journal) return;
  const asked = access(true);
  void exclusive(async () => {
    await remember(await asked);
    status('已记住插件文件夹，以后点「立即更新」就行。', 'ok');
  });
});
$('install').addEventListener('click', () => {
  if (busy || journal) return;
  const asked = access(false);
  void exclusive(async () => update(await asked));
});
$('recover').addEventListener('click', () => {
  if (busy || !journal) return;
  const asked = access(false);
  void exclusive(async () => {
    const handle = await asked;
    await verifyFolder(handle);
    status('正在恢复更新前的文件…');
    await restore(handle, journal!);
    await reloadExtension('已恢复原版本，正在重新加载插件。');
  });
});
window.addEventListener('beforeunload', (event) => {
  if (busy) event.preventDefault();
});

async function init(): Promise<void> {
  installed = await installedBuild();
  $('current').textContent = `当前 v${chrome.runtime.getManifest().version}`;
  [folder, journal] = await Promise.all([
    saved.get<DirectoryHandle>('folder'),
    saved.get<Journal>('journal'),
  ]);
  render();
  release = (await (await api('/admin/ext/version')).json()) as ExtensionVersion;
  const fresh = release.build !== installed;
  $('latest').textContent = fresh ? `最新 v${release.version}` : '已是最新';
  render();
  if (journal) return status('上次更新没有完成，请先点「恢复原版本」。', 'bad');
  if (!supported)
    return status('这个浏览器不支持一键更新，请用新版桌面 Chrome 或 Edge，或在插件设置里用命令更新。', 'bad');
  if (!fresh) return status('已经是最新版本，不需要更新。', 'ok');
  status(
    folder
      ? '已记住插件文件夹，点「立即更新」即可。'
      : '第一次使用：点下面的按钮，选择插件所在的文件夹并允许修改。',
  );
  // Opened from the panel's 「立即更新」 with access still granted: start at once.
  if (
    params.get('install') === '1' &&
    folder &&
    (await folder.queryPermission({ mode: 'readwrite' })) === 'granted'
  )
    await exclusive(() => update(folder!));
}
if (location.protocol === 'chrome-extension:')
  void init().catch((error: Error) => {
    $('latest').textContent = '检查失败';
    status(error.message, 'bad');
    render();
  });
