// Builds the unpacked extension into dist/ and a zip the admin site serves at
// /admin/downloads/ds-balance-extension.zip (written into apps/web/dist, which deploys already ship).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: ['background', 'content', 'options', 'update'].map((name) =>
    path.join(here, 'src', `${name}.ts`),
  ),
  outdir: dist,
  bundle: true,
  format: 'iife',
  target: 'chrome110',
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
});
cpSync(path.join(here, 'static'), dist, { recursive: true });
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));

/* Icons: a blue rounded square with a white ring, drawn here so the repo holds no binary files. */
/** Raw pixels of each icon: what the release hash reads, since deflate output varies with Node's zlib. */
const iconPixels = new Map();
function png(size) {
  const rows = [];
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    const row = [0];
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - r;
      const dy = y + 0.5 - r;
      const corner = size * 0.22;
      const cx = Math.max(Math.abs(dx) - (r - corner), 0);
      const cy = Math.max(Math.abs(dy) - (r - corner), 0);
      const inside = Math.hypot(cx, cy) <= corner;
      const d = Math.hypot(dx, dy);
      const ring = d <= r * 0.56 && d >= r * 0.32;
      row.push(...(!inside ? [0, 0, 0, 0] : ring ? [255, 255, 255, 255] : [77, 107, 254, 255]));
    }
    rows.push(Buffer.from(row));
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  iconPixels.set(`icon-${size}.png`, Buffer.concat(rows));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
for (const size of [16, 48, 128]) writeFileSync(path.join(dist, `icon-${size}.png`), png(size));

/* A plain deflate zip of dist/ (no extra dependency). */
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const compressed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, compressed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}
/*
 * The version shown in chrome://extensions comes from release.json, which also records a hash of what the
 * extension ships (manifest version left out). Changing the extension without raising the version fails
 * the build in CI; `npm run release:extension` raises the patch version and records the new hash. Icons
 * count by their pixels, not their PNG bytes, so the hash is the same on every Node version.
 */
const releaseFile = path.join(here, 'release.json');
const release = JSON.parse(readFileSync(releaseFile, 'utf8'));
const content = createHash('sha256');
for (const name of readdirSync(dist).sort())
  content
    .update(name)
    .update('\0')
    .update(
      name === 'manifest.json'
        ? JSON.stringify({ ...manifest, version: '0' })
        : (iconPixels.get(name) ?? readFileSync(path.join(dist, name))),
    );
const contentHash = content.digest('hex').slice(0, 16);
if (process.env.DSB_EXTENSION_RELEASE) {
  if (contentHash !== release.content) {
    const [major, minor, patch] = release.version.split('.').map(Number);
    release.version = `${major}.${minor}.${patch + 1}`;
    release.content = contentHash;
    writeFileSync(releaseFile, JSON.stringify(release, null, 2) + '\n');
    console.log(`extension: version raised to ${release.version}`);
  } else console.log(`extension: unchanged, version stays ${release.version}`);
} else if (contentHash !== release.content) {
  const message = `extension: the code changed but the version is still ${release.version}; run \`npm run release:extension\``;
  if (process.env.CI) throw new Error(message);
  console.warn(`\u001b[33mwarning: ${message}\u001b[0m`);
}
manifest.version = release.version;
writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

/*
 * The build id is a hash of everything shipped, so any change gives a new id. The extension compares
 * its own build.json with what the server offers (/api/admin/ext/version) to suggest an update.
 */
const hash = createHash('sha256');
for (const name of readdirSync(dist).sort())
  hash
    .update(name)
    .update('\0')
    .update(readFileSync(path.join(dist, name)));
const info = JSON.stringify({ version: manifest.version, build: hash.digest('hex').slice(0, 12) }) + '\n';
writeFileSync(path.join(dist, 'build.json'), info);

const files = readdirSync(dist)
  .sort()
  .map((name) => [`ds-balance-extension/${name}`, readFileSync(path.join(dist, name))]);
const archive = zip(files);
const webDist = path.join(here, '../web/dist');
if (existsSync(webDist)) {
  mkdirSync(path.join(webDist, 'downloads'), { recursive: true });
  writeFileSync(path.join(webDist, 'downloads', 'ds-balance-extension.zip'), archive);
  // What the extension's update page checks the download against before writing a single file.
  const release = {
    ...JSON.parse(info),
    size: archive.length,
    sha256: createHash('sha256').update(archive).digest('hex'),
  };
  writeFileSync(path.join(webDist, 'downloads', 'ds-balance-extension.json'), JSON.stringify(release) + '\n');
}
console.log(
  `extension: ${files.length} files, zip ${(archive.length / 1024).toFixed(1)} KiB, build ${JSON.parse(info).build}`,
);
