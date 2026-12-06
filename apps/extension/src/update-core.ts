/**
 * The parts of the one-click update that do not need the page: unpacking and checking the zip, and writing
 * it into the extension folder with a backup that is put back on failure. update.ts drives them.
 */
import type { ExtensionVersion } from '@ds-balance/shared';

/* ---------- File System Access API: only the parts used here ---------- */
export interface FileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
}
export interface DirectoryHandle {
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  removeEntry(name: string): Promise<void>;
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
}

const PREFIX = 'ds-balance-extension/';
const MAX_ZIP = 16 * 1024 * 1024;
const MAX_FILES = 256;
const MAX_TOTAL = 64 * 1024 * 1024;
const REQUIRED = [
  'manifest.json',
  'build.json',
  'background.js',
  'content.js',
  'options.html',
  'update.html',
  'update.js',
];
const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

/** A plain relative path of the kind the build ships; nothing hidden, absolute or climbing out. */
export function runtimePath(name: string): boolean {
  return (
    name.length <= 200 &&
    /^[a-zA-Z0-9_.-]+(\/[a-zA-Z0-9_.-]+)*$/.test(name) &&
    name.split('/').every((part) => part !== '.' && part !== '..' && !part.startsWith('.')) &&
    /\.(js|json|html|css|png|svg)$/i.test(name)
  );
}

/* ---------- zip: stored or deflated entries, every check strict ---------- */
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
const broken = (): never => {
  throw new Error('更新包格式不对或已损坏，原插件没有改动');
};
async function inflate(bytes: Uint8Array, size: number): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  if (out.length !== size) broken();
  return out;
}
export async function unpack(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (bytes.length < 22 || bytes.length > MAX_ZIP) broken();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50) end--;
  if (end < 0 || u32(end) !== 0x06054b50) broken();
  const count = u16(end + 10);
  const centralSize = u32(end + 12);
  const central = u32(end + 16);
  if (!count || count > MAX_FILES || central + centralSize !== end) broken();
  const files = new Map<string, Uint8Array>();
  let at = central;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) broken();
    const method = u16(at + 10);
    const crc = u32(at + 16);
    const packed = u32(at + 20);
    const size = u32(at + 24);
    const nameLength = u16(at + 28);
    const local = u32(at + 42);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
    if (name.endsWith('/')) continue;
    if (![0, 8].includes(method) || (total += size) > MAX_TOTAL) broken();
    if (!name.startsWith(PREFIX) || !runtimePath(name.slice(PREFIX.length))) broken();
    if (local + 30 > central || u32(local) !== 0x04034b50) broken();
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + packed > central) broken();
    const raw = bytes.subarray(start, start + packed);
    const content = method === 0 ? raw.slice() : await inflate(raw, size);
    if (content.length !== size || crc32(content) !== crc) broken();
    const relative = name.slice(PREFIX.length);
    if (files.has(relative)) broken();
    files.set(relative, content);
  }
  if (at !== end) broken();
  return files;
}

/** The package must be this extension, the build the server announced, and complete. */
export function validatePackage(
  files: Map<string, Uint8Array>,
  release: ExtensionVersion,
  current: { name: string },
): void {
  for (const name of REQUIRED) if (!files.has(name)) throw new Error(`更新包缺少 ${name}，原插件没有改动`);
  const manifest = JSON.parse(decoder.decode(files.get('manifest.json'))) as {
    name?: string;
    manifest_version?: number;
  };
  const build = JSON.parse(decoder.decode(files.get('build.json'))) as { build?: string };
  if (manifest.manifest_version !== 3 || manifest.name !== current.name || build.build !== release.build)
    throw new Error('更新包不是这个插件或版本对不上，原插件没有改动');
}

/* ---------- the folder ---------- */
async function fileAt(dir: DirectoryHandle, name: string, create = false) {
  const parts = name.split('/');
  let parent = dir;
  for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create });
  const leaf = parts[parts.length - 1]!;
  return { parent, leaf, handle: await parent.getFileHandle(leaf, { create }) };
}
export async function readFile(dir: DirectoryHandle, name: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await (await (await fileAt(dir, name)).handle.getFile()).arrayBuffer());
  } catch (error) {
    if ((error as Error).name === 'NotFoundError') return null;
    throw error;
  }
}
async function writeFile(dir: DirectoryHandle, name: string, bytes: Uint8Array): Promise<void> {
  const stream = await (await fileAt(dir, name, true)).handle.createWritable();
  try {
    await stream.write(bytes);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}
async function removeFile(dir: DirectoryHandle, name: string): Promise<void> {
  try {
    const { parent, leaf } = await fileAt(dir, name);
    await parent.removeEntry(leaf);
  } catch (error) {
    if ((error as Error).name !== 'NotFoundError') throw error;
  }
}
/**
 * A folder holding the same manifest could be a copy; a file written there that the extension then serves
 * proves it is the folder Chrome actually loads.
 */
export async function verifyFolder(dir: DirectoryHandle, getURL: (path: string) => string): Promise<void> {
  const probe = `dsb-update-probe-${crypto.randomUUID()}.txt`;
  const nonce = crypto.randomUUID();
  try {
    await writeFile(dir, probe, encoder.encode(nonce));
    const response = await fetch(getURL(probe), { cache: 'no-store' });
    if (!response.ok || (await response.text()) !== nonce) throw new Error('mismatch');
  } catch (error) {
    if (['NotAllowedError', 'SecurityError'].includes((error as Error).name)) throw error;
    throw new Error(
      '这不是 Chrome 正在加载的插件文件夹。请选择 chrome://extensions 里插件「来源」显示的那个文件夹，不要选新解压的副本或外层文件夹。',
    );
  } finally {
    await removeFile(dir, probe).catch(() => {});
  }
}

export interface Journal {
  extensionId: string;
  backup: [string, Uint8Array | null][];
}
const manifestLast = <T>(entries: [string, T][]) =>
  [...entries].sort((a, b) => Number(a[0] === 'manifest.json') - Number(b[0] === 'manifest.json'));

/** Where the journal and other update state live (IndexedDB on the page). */
export interface UpdateStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}
export interface Runtime {
  id: string;
  name: string;
}
export async function restore(
  dir: DirectoryHandle,
  journal: Journal,
  saved: UpdateStore,
  runtime: Runtime,
): Promise<void> {
  if (journal.extensionId !== runtime.id || !journal.backup.every(([name]) => runtimePath(name)))
    throw new Error('恢复记录无效，请从管理端下载插件手动覆盖');
  for (const [name, bytes] of manifestLast(journal.backup))
    if (bytes === null) await removeFile(dir, name);
    else await writeFile(dir, name, bytes);
  await saved.delete('journal');
}
export async function install(
  dir: DirectoryHandle,
  files: Map<string, Uint8Array>,
  saved: UpdateStore,
  runtime: Runtime,
  progress: (done: number, total: number) => void = () => {},
): Promise<void> {
  if (await saved.get('journal')) throw new Error('上次更新没有完成，请先点「恢复原版本」');
  const disk = await readFile(dir, 'manifest.json');
  if (!disk || (JSON.parse(decoder.decode(disk)) as { name?: string }).name !== runtime.name)
    throw new Error('这个文件夹里不是 DS Balance 助手');
  const backup: [string, Uint8Array | null][] = [];
  for (const name of files.keys()) backup.push([name, await readFile(dir, name)]);
  const journal: Journal = { extensionId: runtime.id, backup };
  // The whole backup is saved before the first file changes.
  await saved.set('journal', journal);
  try {
    let done = 0;
    for (const [name, bytes] of manifestLast([...files])) {
      await writeFile(dir, name, bytes);
      progress(++done, files.size);
    }
    for (const [name, bytes] of files) {
      const back = await readFile(dir, name);
      if (!back || back.length !== bytes.length || !back.every((b, i) => b === bytes[i]))
        throw new Error(`写入后校验不一致：${name}`);
    }
    await saved.delete('journal');
  } catch (error) {
    try {
      await restore(dir, journal, saved, runtime);
    } catch {
      throw new Error('更新没有完成，也没能自动恢复。请保持文件夹不动，重新打开本页点「恢复原版本」。');
    }
    throw new Error(`更新没有完成，已恢复原文件：${(error as Error).message}`);
  }
}
