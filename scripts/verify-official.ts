/**
 * 用真实 DeepSeek 官方账号验证：登录 -> 读取全部 API Key -> 余额 -> 按 Key 的用量。
 * 凭据从 .data/deepseek.env 读取（DS_EMAIL / DS_PASSWORD，或直接 DS_USER_TOKEN），不会打印密码或 Token。
 * 登录得到的 Token 缓存到 .data/deepseek.token（0600），避免重复登录触发风控。
 *   node --experimental-strip-types scripts/verify-official.ts [天数，默认 30]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  fetchBalance,
  fetchOfficialKeys,
  fetchUsage,
  loginOfficial,
  normalizeUserToken,
} from '../apps/server/src/deepseek.ts';

const root = path.resolve(import.meta.dirname, '..');
const envFile = path.join(root, '.data/deepseek.env');
const tokenFile = path.join(root, '.data/deepseek.token');
const env: Record<string, string> = {};
if (existsSync(envFile))
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
const days = Math.max(1, Math.min(366, Number(process.argv[2]) || 30));
const fmt = (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);

let userToken =
  normalizeUserToken(env.DS_USER_TOKEN) ||
  (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '');
if (!userToken) {
  if (!env.DS_EMAIL || !env.DS_PASSWORD) {
    console.error(`请在 ${envFile} 写入 DS_EMAIL=... 和 DS_PASSWORD=...（或 DS_USER_TOKEN=...）`);
    process.exit(2);
  }
  console.log('1. 登录官方账号 ...');
  userToken = (await loginOfficial({ email: env.DS_EMAIL, password: env.DS_PASSWORD })).userToken;
  writeFileSync(tokenFile, userToken, { mode: 0o600 });
  console.log(`   成功，获得 userToken（长度 ${userToken.length}），已缓存`);
} else console.log('1. 使用已有 userToken');

const creds = { userToken, currency: env.DS_CURRENCY || undefined };
console.log('2. 余额');
const balance = await fetchBalance(creds);
console.log(
  `   ${balance.currency} 总余额 ${balance.balance}（充值 ${balance.toppedUpBalance} / 赠送 ${balance.grantedBalance}）`,
);
creds.currency = balance.currency;

console.log('3. API Key 列表');
const keys = await fetchOfficialKeys(creds);
for (const k of keys) console.log(`   - ${k.name}  ${k.maskedKey}`);
console.log(`   共 ${keys.length} 个`);

const to = fmt(new Date());
const from = fmt(new Date(Date.now() - (days - 1) * 86_400_000));
console.log(`4. 按 Key 用量 ${from} ~ ${to}`);
const usage = await fetchUsage(creds, from, to);
const sum = new Map<string, { cost: number; req: number; inp: number; out: number; days: number }>();
for (const r of usage) {
  const s = sum.get(r.officialKeyName) ?? { cost: 0, req: 0, inp: 0, out: 0, days: 0 };
  s.cost += r.cost;
  s.req += r.requests;
  s.inp += r.inputTokens;
  s.out += r.outputTokens;
  if (r.cost || r.requests) s.days++;
  sum.set(r.officialKeyName, s);
}
for (const k of keys) if (!sum.has(k.name)) sum.set(k.name, { cost: 0, req: 0, inp: 0, out: 0, days: 0 });
let total = 0;
for (const [name, s] of [...sum].sort((a, b) => b[1].cost - a[1].cost)) {
  total += s.cost;
  console.log(
    `   - ${name}: 已用 ${s.cost.toFixed(4)} ${balance.currency}，请求 ${s.req}，输入 ${s.inp} / 输出 ${s.out} tokens，活跃 ${s.days} 天`,
  );
}
console.log(`   合计已用 ${total.toFixed(4)} ${balance.currency}；日记录 ${usage.length} 条`);
