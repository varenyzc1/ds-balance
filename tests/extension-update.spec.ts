import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import {
  install,
  restore,
  unpack,
  validatePackage,
  verifyFolder,
  type DirectoryHandle,
  type Journal,
  type UpdateStore,
} from '../apps/extension/src/update-core';

/**
 * The one-click update's file work, on an in-memory folder: the real zip the build serves is unpacked,
 * checked and written over an older copy; a failing write rolls back; an interrupted one can be restored.
 */
const zip = new Uint8Array(readFileSync('apps/web/dist/downloads/ds-balance-extension.zip'));
const release = JSON.parse(readFileSync('apps/web/dist/downloads/ds-balance-extension.json', 'utf8'));
const runtime = { id: 'abcdefghijklmnop', name: 'DS Balance 助手' };
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

/** A folder of files in a Map, shaped like the File System Access handles; the first write to failOn throws. */
function folder(files: Map<string, Uint8Array>, failOn?: string): DirectoryHandle {
  const failed = new Set<string>();
  const dir = (prefix: string): DirectoryHandle => ({
    name: prefix || 'ds-balance-extension',
    async getDirectoryHandle(name) {
      return dir(`${prefix}${name}/`);
    },
    async getFileHandle(name, options) {
      const key = `${prefix}${name}`;
      if (!files.has(key) && !options?.create)
        throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
      return {
        async getFile() {
          return new File([files.get(key) ?? new Uint8Array()], name);
        },
        async createWritable() {
          let pending = new Uint8Array();
          return {
            async write(data: Uint8Array) {
              if (key === failOn && !failed.has(key)) {
                failed.add(key);
                throw new Error('disk full');
              }
              pending = data;
            },
            async close() {
              files.set(key, pending);
            },
            async abort() {},
          };
        },
      };
    },
    async removeEntry(name) {
      files.delete(`${prefix}${name}`);
    },
    async queryPermission() {
      return 'granted';
    },
    async requestPermission() {
      return 'granted';
    },
  });
  return dir('');
}
function memoryStore(): UpdateStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T>(key: string) {
      return data.get(key) as T | undefined;
    },
    async set(key: string, value: unknown) {
      data.set(key, value);
    },
    async delete(key: string) {
      data.delete(key);
    },
  };
}
/** The installed, older copy: same extension, other build, plus a file the new build no longer has. */
function oldCopy(fresh: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const files = new Map(fresh);
  files.set('build.json', new TextEncoder().encode('{"version":"0.1.0","build":"oldoldoldold"}\n'));
  files.set('content.js', new TextEncoder().encode('/* old */'));
  files.set('legacy.js', new TextEncoder().encode('/* kept */'));
  return files;
}

test('the update package is unpacked, checked and written over the old copy', async () => {
  const fresh = await unpack(zip);
  expect([...fresh.keys()]).toEqual(expect.arrayContaining(['manifest.json', 'update.html', 'update.js']));
  validatePackage(fresh, release, runtime);
  expect(() => validatePackage(fresh, { ...release, build: 'something-else' }, runtime)).toThrow(
    '版本对不上',
  );
  expect(() => validatePackage(fresh, release, { name: '别的插件' })).toThrow('不是这个插件');
  const tampered = zip.slice();
  tampered[200] = tampered[200]! ^ 0xff;
  await expect(unpack(tampered)).rejects.toThrow('原插件没有改动');

  const disk = oldCopy(fresh);
  const store = memoryStore();
  const steps: number[] = [];
  await install(folder(disk), fresh, store, runtime, (done) => steps.push(done));
  expect(steps.at(-1)).toBe(fresh.size);
  for (const [name, bytes] of fresh) expect(text(disk.get(name))).toBe(text(bytes));
  expect(text(disk.get('legacy.js'))).toBe('/* kept */');
  expect(store.data.has('journal')).toBe(false);
});

test('a failed write puts every file back, and an interrupted one can be restored', async () => {
  const fresh = await unpack(zip);
  const disk = oldCopy(fresh);
  const before = new Map(disk);
  const store = memoryStore();
  await expect(install(folder(disk, 'update.js'), fresh, store, runtime)).rejects.toThrow(
    '已恢复原文件：disk full',
  );
  for (const [name, bytes] of before) expect(text(disk.get(name))).toBe(text(bytes));
  expect(store.data.has('journal')).toBe(false);

  // The page closed mid-write: the journal is still there, and replaying it brings the old copy back.
  const journal: Journal = {
    extensionId: runtime.id,
    backup: [...fresh.keys()].map((name) => [name, before.get(name) ?? null]),
  };
  store.data.set('journal', journal);
  disk.set('content.js', new TextEncoder().encode('/* half written */'));
  await expect(install(folder(disk), fresh, store, runtime)).rejects.toThrow('恢复原版本');
  await restore(folder(disk), journal, store, runtime);
  expect(text(disk.get('content.js'))).toBe('/* old */');
  expect(store.data.has('journal')).toBe(false);
  await expect(restore(folder(disk), { ...journal, extensionId: 'another' }, store, runtime)).rejects.toThrow(
    '恢复记录无效',
  );
});

test('only the folder the extension is served from is accepted', async () => {
  const served = new Map<string, Uint8Array>();
  const http = createServer((req, res) => {
    const body = served.get((req.url ?? '/').slice(1));
    res.writeHead(body ? 200 : 404).end(body ?? '');
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/`;
  try {
    await verifyFolder(folder(served), (path) => base + path);
    expect(served.size).toBe(0); // the probe file is removed again
    const copy = new Map<string, Uint8Array>();
    await expect(verifyFolder(folder(copy), (path) => base + path)).rejects.toThrow(
      '这不是 Chrome 正在加载的插件文件夹',
    );
    expect(copy.size).toBe(0);
  } finally {
    http.close();
  }
});
