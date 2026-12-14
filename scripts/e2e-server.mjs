// Starts a throw-away demo server for Playwright: fresh database every run, never the real .data.
import { rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const built of [
  'apps/server/dist/index.js',
  'apps/web/dist/index.html',
  'apps/web/dist-portal/index.html',
])
  if (!existsSync(path.join(root, built))) {
    console.error(`[e2e] 缺少 ${built}，请先运行 npm run build`);
    process.exit(1);
  }
const dataDir = path.join(root, '.data/e2e');
rmSync(dataDir, { recursive: true, force: true });
Object.assign(process.env, {
  DATA_DIR: dataDir,
  DEMO_MODE: 'true',
  NODE_ENV: 'production',
  HOST: '127.0.0.1',
  PORT: process.env.E2E_PORT || '3101',
  PUBLIC_ORIGIN: '',
  COOKIE_SECURE: 'false',
  ENCRYPTION_KEY: '',
  // The whole suite comes from one IP within a minute; the default 300 requests would cut it short.
  API_RATE_LIMIT: '3000',
});
await import(path.join(root, 'apps/server/dist/index.js'));
