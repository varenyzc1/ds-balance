import path from 'node:path';
import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * Loads the built extension (apps/extension/dist) into Chromium and drives it on a stand-in for
 * platform.deepseek.com: the official page and its key-list API are served by route handlers, so no
 * request ever reaches DeepSeek. The DS Balance side is the demo server the other tests use.
 */
const server = process.env.E2E_URL || `http://127.0.0.1:${process.env.E2E_PORT || '3101'}`;
const extensionPath = path.resolve('apps/extension/dist');
const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1280, height: 900 },
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(new URL(worker.url()).host);
  },
});

const PAGE_TOKEN = 'page-login-token-not-real';
const officialPage = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>API keys</title></head>
<body><script>localStorage.setItem('userToken', JSON.stringify({ value: '${PAGE_TOKEN}' }));</script>
<h1>API keys</h1>
<table><tbody>
<tr><td class="name">demo-0</td><td>sk-dem****0000</td></tr>
<tr><td class="name">demo-1</td><td>sk-dem****0001</td></tr>
<tr><td class="name">new-official-key</td><td>sk-new****9999</td></tr>
</tbody></table><p>说明：demo-0 不应在这句话里被标注</p></body></html>`;

async function fakeOfficialSite(context: BrowserContext) {
  const keyListAuth: string[] = [];
  await context.route('https://platform.deepseek.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v0/users/get_api_keys') {
      keyListAuth.push(route.request().headers()['authorization'] ?? '');
      return route.fulfill({
        json: {
          code: 0,
          data: {
            biz_code: 0,
            biz_data: {
              api_keys: [
                { name: 'demo-0', tracking_id: 't0', sensitive_id: 'sk-dem********0000' },
                { name: 'demo-1', tracking_id: 't1', sensitive_id: 'sk-dem********0001' },
                { name: 'new-official-key', tracking_id: 't9', sensitive_id: 'sk-new********9999' },
              ],
            },
          },
        },
      });
    }
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: officialPage });
  });
  return keyListAuth;
}
async function adminLogin(page: Page) {
  await page.goto(`${server}/admin`);
  await page.getByLabel('用户名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('DemoAdmin2026!');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: '用量信息' })).toBeVisible();
}

test('the extension shows and edits budgets on the official API keys page', async ({
  context,
  extensionId,
}) => {
  const errors: string[] = [];
  const keyListAuth = await fakeOfficialSite(context);
  const admin = await context.newPage();
  admin.on('pageerror', (e) => errors.push(e.message));
  await adminLogin(admin);

  // Admin settings: download link and a one-time token.
  await admin.goto(`${server}/admin/settings`);
  const download = admin.getByRole('link', { name: '下载插件' });
  await expect(download).toHaveAttribute('href', '/admin/downloads/ds-balance-extension.zip');
  const zip = await admin.request.get(`${server}/admin/downloads/ds-balance-extension.zip`);
  expect(zip.ok()).toBe(true);
  expect((await zip.body()).subarray(0, 2).toString()).toBe('PK');
  await admin.getByLabel('令牌名称').fill('e2e 浏览器');
  await admin.getByRole('button', { name: '生成访问令牌' }).click();
  const token = await admin.getByLabel('新的访问令牌').inputValue();
  expect(token).toMatch(/^dsb_/);
  await admin.getByRole('button', { name: '我已保存' }).click();
  await expect(admin.locator('.token-list li')).toContainText('e2e 浏览器');

  // Extension options: connect to this server.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByLabel('DS Balance 服务地址').fill(`${server}/admin`);
  await options.getByLabel('插件访问令牌').fill(token);
  await options.getByRole('button', { name: '保存并测试连接' }).click();
  await expect(options.locator('#status')).toContainText('已连接：管理员');
  await expect(options.getByLabel('DS Balance 服务地址')).toHaveValue(server);

  // The official API keys page: a badge after each key name, matched to the account by key names.
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('https://platform.deepseek.com/api_keys');
  const badgeOf = (name: string) =>
    page.locator('td.name', { hasText: name }).locator('dsb-key-badge button');
  await expect(badgeOf('demo-0')).toContainText(/剩余 ¥[\d,.]+/);
  await expect(badgeOf('demo-1')).toContainText('剩余');
  await expect(badgeOf('new-official-key')).toHaveText('未登记 · 点此登记');
  await expect(page.locator('p dsb-key-badge')).toHaveCount(0);
  expect(keyListAuth[0]).toBe(`Bearer ${PAGE_TOKEN}`);

  // The floating panel names the account and offers to replace the stored login.
  await page.getByRole('button', { name: /DS Balance/ }).click();
  const panel = page.getByRole('dialog', { name: 'DS Balance 助手' });
  await expect(panel).toContainText('官方账号「DeepSeek 主账号」');
  await expect(panel).toContainText('保存的那个可能已经过期');
  await expect(panel.locator('.keys li')).toHaveCount(3);
  await panel.getByRole('button', { name: '用当前登录更新 Token' }).click();
  // The demo server never talks to DeepSeek, so it refuses; a real server verifies, saves and syncs.
  await expect(panel.locator('.notice.bad')).toContainText('演示模式不连接 DeepSeek');

  // Manage a key from its badge: budget, owner, note.
  await badgeOf('demo-0').click();
  const editor = page.getByRole('dialog').filter({ hasText: '管理 Key · 日常编程' });
  await expect(editor).toBeVisible();
  await editor.getByLabel(/^预算/).fill('350');
  await editor.getByLabel('调整说明').fill('插件里追加');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(panel.locator('.notice.ok')).toContainText('已保存「日常编程」');

  // Register the key DS Balance did not know yet.
  await badgeOf('new-official-key').click();
  const register = page.getByRole('dialog').filter({ hasText: '登记 Key · new-official-key' });
  await register.getByLabel('显示名称').fill('新项目');
  await register.getByLabel(/^预算/).fill('50');
  await register.getByRole('button', { name: '登记', exact: true }).click();
  await expect(register).toHaveCount(0);
  await expect(badgeOf('new-official-key')).toHaveText('剩余 ¥50.00');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: '.data/screenshots/extension-official-page.png' });

  // The admin sees what the extension did, attributed to it.
  await admin.goto(`${server}/admin/keys`);
  const row = admin.getByRole('row').filter({ hasText: '日常编程' });
  await row.getByRole('button', { name: '日常编程 的预算调整记录' }).click();
  await expect(admin.locator('.budget-history li').first()).toContainText('¥300.00 → ¥350.00');
  await expect(admin.locator('.budget-history li').first()).toContainText('插件里追加');
  await expect(admin.locator('.budget-history li').first()).toContainText('admin（插件）');
  await admin.getByRole('button', { name: '关闭', exact: true }).last().click();
  await expect(admin.getByRole('row').filter({ hasText: '新项目' })).toBeVisible();

  // Revoking the token cuts the extension off.
  await admin.goto(`${server}/admin/settings`);
  await admin.getByRole('button', { name: '撤销 e2e 浏览器' }).click();
  await admin.getByRole('button', { name: '确认撤销' }).click();
  await expect(admin.getByText('访问令牌已撤销')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /DS Balance/ }).click();
  await expect(page.getByRole('dialog', { name: 'DS Balance 助手' })).toContainText('访问令牌无效或已撤销');
  await expect(page.locator('dsb-key-badge')).toHaveCount(0);
  expect(errors).toEqual([]);
});
