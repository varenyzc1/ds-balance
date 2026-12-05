// Regenerates the README screenshots in docs/screenshots from a throw-away demo server.
// Usage: npm run build && npm run screenshots   (CHROME_PATH=... to use an installed Chrome)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'docs/screenshots');
const port = process.env.E2E_PORT || '3103';
const base = `http://127.0.0.1:${port}`;
mkdirSync(out, { recursive: true });

const server = spawn(process.execPath, [path.join(root, 'scripts/e2e-server.mjs')], {
  env: { ...process.env, E2E_PORT: port },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const stop = () => server.kill();
process.on('exit', stop);
for (let i = 0; ; i++) {
  if (
    await fetch(`${base}/health`).then(
      (r) => r.ok,
      () => false,
    )
  )
    break;
  if (i > 60) throw new Error('demo server did not start');
  await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const desktop = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const mobile = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
// Admin pages pin the sidebar to 100vh, so grow the viewport instead of using fullPage.
const tall = async (page) => {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: desktop.viewport.width, height });
};
const shot = async (page, name, options = {}) => {
  await page.mouse.move(0, 0).catch(() => {});
  await page.waitForTimeout(400); // let chart animations settle
  await page.screenshot({ path: path.join(out, `${name}.png`), ...options });
  console.log(`docs/screenshots/${name}.png`);
};
const portalReport = async (page, keys) => {
  await page.goto(`${base}/`);
  await page.getByLabel('API Key', { exact: true }).fill(keys.join('\n'));
  await page.getByRole('button', { name: '查询用量' }).click();
  await page.getByRole('heading', { level: 1, name: '我的用量' }).waitFor();
  await page.locator('.recharts-bar-rectangle').first().waitFor();
};
const demoKeys = ['sk-demo-key-0-for-preview-only', 'sk-demo-key-1-for-preview-only'];

try {
  // User portal
  let page = await browser.newPage(desktop);
  await page.goto(`${base}/`);
  await page.getByLabel('API Key', { exact: true }).fill(demoKeys.join('\n'));
  await shot(page, 'portal-welcome');
  await portalReport(page, demoKeys);
  await shot(page, 'portal-report', { fullPage: true });
  await page.getByRole('button', { name: '设置飞书通知' }).click();
  await page.getByLabel('App ID').fill('cli_a1b2c3d4e5f6');
  await page.locator('.portal-feishu').scrollIntoViewIfNeeded();
  await shot(page, 'portal-feishu', { clip: await page.locator('.portal-feishu').boundingBox() });
  await page.close();

  page = await browser.newPage(desktop);
  await portalReport(page, [demoKeys[1], 'sk-not-registered-12345']);
  await shot(page, 'portal-unregistered', {
    clip: await page.locator('.portal-keys, section.panel').first().boundingBox(),
  });
  await page.close();

  page = await browser.newPage(mobile);
  await portalReport(page, demoKeys);
  await shot(page, 'portal-mobile');
  await page.close();

  // Admin
  page = await browser.newPage(desktop);
  await page.goto(`${base}/admin`);
  await page.getByLabel('用户名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('DemoAdmin2026!');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.locator('.recharts-bar-rectangle').first().waitFor();
  await tall(page);
  await shot(page, 'admin-overview');
  await page.setViewportSize(desktop.viewport);
  for (const [route, name] of [
    ['keys', 'admin-keys'],
    ['notifications', 'admin-notifications'],
  ]) {
    await page.goto(`${base}/admin/${route}`);
    await page.locator('main h1').waitFor();
    await page.waitForLoadState('networkidle');
    await shot(page, name);
  }
  // Only the account cards: the live official-usage panel below errors on the fake demo credentials.
  await page.setViewportSize({ width: desktop.viewport.width, height: 640 });
  await page.goto(`${base}/admin/accounts`);
  await page.locator('main h1').waitFor();
  await page.waitForLoadState('networkidle');
  await shot(page, 'admin-accounts');
  await page.setViewportSize(desktop.viewport);
  await page.goto(`${base}/admin/keys`);
  await page.getByRole('button', { name: '登记 API Key' }).click();
  await page.getByRole('dialog').waitFor();
  await shot(page, 'admin-key-editor');
  await page.close();
} finally {
  await browser.close();
  stop();
}
