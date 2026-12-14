import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import dotenv from 'dotenv';
export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
dotenv.config({ path: path.join(rootDir, '.env'), quiet: true });
export const dataDir = path.resolve(process.env.DATA_DIR || path.join(rootDir, '.data'));
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const keyFile = path.join(dataDir, 'master.key');
function loadMasterKey(): Buffer {
  if (process.env.ENCRYPTION_KEY) {
    const key = Buffer.from(process.env.ENCRYPTION_KEY, 'hex');
    if (key.length !== 32) throw new Error('ENCRYPTION_KEY 必须为 64 位十六进制密钥');
    return key;
  }
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
  chmodSync(keyFile, 0o600);
  const key = readFileSync(keyFile);
  if (key.length !== 32) throw new Error('master.key 格式错误');
  return key;
}
/**
 * Which proxies may set X-Forwarded-For, so rate limits see the real client IP.
 * Default 'loopback' fits a reverse proxy on the same host; a number trusts that many hops (e.g. Docker
 * behind one proxy: 1); 'false' trusts none. Never trust everything: clients could then fake their IP.
 */
function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (!value?.trim()) return 'loopback';
  const v = value.trim();
  if (v === 'false') return false;
  if (v === 'true')
    throw new Error('TRUST_PROXY=true 会信任任意客户端伪造的 IP，请改用代理层数（如 1）或地址');
  return /^\d+$/.test(v) ? Number(v) : v;
}
export const config = {
  port: Number(process.env.PORT || 3001),
  host: process.env.HOST || '127.0.0.1',
  database: path.join(dataDir, 'balance.sqlite'),
  masterKey: loadMasterKey(),
  secureCookie: process.env.COOKIE_SECURE === 'true',
  publicOrigin: process.env.PUBLIC_ORIGIN || '',
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  /** Requests per minute and client IP on /api (login attempts have their own, stricter limit). */
  apiRateLimit: Math.max(60, Number(process.env.API_RATE_LIMIT) || 300),
  demo: process.env.DEMO_MODE === 'true',
  webDist: path.join(rootDir, 'apps/web/dist'),
  portalDist: path.join(rootDir, 'apps/web/dist-portal'),
};
