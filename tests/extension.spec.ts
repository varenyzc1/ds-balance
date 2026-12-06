import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { updateCommand } from '../apps/extension/src/shared';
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
<style>.clip{width:90px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}td{padding:8px 12px}</style>
<h1>API keys</h1>
<table><tbody>
<tr><td class="name"><div class="clip">demo-0</div></td><td>sk-dem****0000</td></tr>
<tr><td class="name"><div class="clip">demo-1（默认）</div></td><td><span>sk-dem****0001</span></td></tr>
<tr><td class="name"><div class="clip">new-official-key</div></td><td>sk-new****9999</td></tr>
</tbody></table><p>说明：demo-0 不应在这句话里被标注</p></body></html>`;

async function fakeOfficialSite(context: BrowserContext, { keyListFails = false } = {}) {
  const keyListAuth: string[] = [];
  await context.route('https://platform.deepseek.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v0/users/get_api_keys') {
      keyListAuth.push(route.request().headers()['authorization'] ?? '');
      if (keyListFails) return route.fulfill({ status: 500, body: 'busy' });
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
/** Creates an access token in the admin settings and connects the extension with it. */
async function connect(context: BrowserContext, admin: Page, extensionId: string, label: string) {
  await admin.goto(`${server}/admin/settings`);
  await admin.getByLabel('令牌名称').fill(label);
  await admin.getByRole('button', { name: '生成访问令牌' }).click();
  const token = await admin.getByLabel('新的访问令牌').inputValue();
  await admin.getByRole('button', { name: '我已保存' }).click();
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByLabel('DS Balance 服务地址').fill(server);
  await options.getByLabel('插件访问令牌').fill(token);
  await options.getByRole('button', { name: '保存并测试连接' }).click();
  await expect(options.locator('#status')).toContainText('已连接');
  await options.close();
  return token;
}
/** The badge must really be on screen: not cut off by the page's overflow-hidden name column. */
async function expectOnScreen(page: Page, badge: ReturnType<Page['locator']>) {
  const box = (await badge.boundingBox())!;
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.localName ?? '',
    [box.x + box.width - 4, box.y + box.height / 2],
  );
  expect(hit).toBe('dsb-key-badge');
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
  const badgeOf = (name: string) => page.locator('tr', { hasText: name }).locator('dsb-key-badge button');
  await expect(badgeOf('demo-0')).toContainText(/剩余 ¥[\d,.]+/);
  await expectOnScreen(page, badgeOf('demo-0'));
  // The name cell says more than the key name, so the redacted key in the next cell anchors the badge.
  await expect(badgeOf('demo-1')).toContainText('剩余');
  await expect(page.locator('tr', { hasText: 'demo-1' }).locator('dsb-key-badge')).toHaveCount(1);
  await expect(badgeOf('new-official-key')).toHaveText('未登记 · 点此登记');
  await expect(page.locator('p dsb-key-badge')).toHaveCount(0);
  expect(keyListAuth[0]).toBe(`Bearer ${PAGE_TOKEN}`);

  // The floating panel names the account and offers to replace the stored login.
  await page.getByRole('button', { name: /DS Balance/ }).click();
  const panel = page.getByRole('dialog', { name: 'DS Balance 助手' });
  await expect(panel).toContainText('官方账号「DeepSeek 主账号」');
  await expect(panel).toContainText('保存的那个可能已经过期');
  await expect(panel.locator('.keys li')).toHaveCount(3);
  await expect(panel.locator('.diag')).toHaveText('官网登录：已读取 · 官网 Key 列表：3 个 · 页面标注：3 处');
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

test('when the login cannot be recognised, the admin picks the account and badges still appear', async ({
  context,
  extensionId,
}) => {
  const errors: string[] = [];
  // The official key list fails, and the page's login is not the one DS Balance saved.
  await fakeOfficialSite(context, { keyListFails: true });
  const admin = await context.newPage();
  await adminLogin(admin);
  await connect(context, admin, extensionId, 'e2e 手动选择');

  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('https://platform.deepseek.com/api_keys');
  await page.getByRole('button', { name: /DS Balance/ }).click();
  const panel = page.getByRole('dialog', { name: 'DS Balance 助手' });
  await expect(panel).toContainText('没能自动认出');
  await expect(panel.locator('.diag')).toContainText('官网 Key 列表：读取失败（HTTP 500）');
  await expect(page.locator('dsb-key-badge')).toHaveCount(0);

  await panel.getByLabel('选择 DS Balance 账号').selectOption({ label: 'DeepSeek 主账号' });
  await panel.getByRole('button', { name: '按这个账号显示' }).click();
  await expect(panel).toContainText('这是你手动选择的账号');
  await expect(panel.locator('.keys li').filter({ hasText: '日常编程' })).toHaveCount(1);
  // Names DS Balance knows are found on the page even without the official list.
  const badge = page.locator('tr', { hasText: 'demo-0' }).locator('dsb-key-badge button');
  await expect(badge).toContainText('剩余');
  await badge.click();
  await expect(page.getByRole('dialog').filter({ hasText: '管理 Key · 日常编程' })).toBeVisible();
  await page.getByRole('button', { name: '取消' }).click();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: '.data/screenshots/extension-manual-pick.png' });

  // The choice is remembered across reloads, and can be undone.
  await page.reload();
  await page.getByRole('button', { name: /DS Balance/ }).click();
  await expect(panel).toContainText('这是你手动选择的账号');
  await panel.getByRole('button', { name: '换一个账号' }).click();
  await expect(panel).toContainText('没能自动认出');
  await expect(page.locator('dsb-key-badge')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the update command copies the server build over the unpacked folder, and only there', async () => {
  test.skip(process.platform === 'win32', 'the shell command is for macOS and Linux');
  const base = mkdtempSync(path.join(os.tmpdir(), 'dsb-update-'));
  try {
    // A folder name with a space and a quote proves the command quotes paths safely.
    const folder = path.join(base, "my ext's folder");
    cpSync(extensionPath, folder, { recursive: true });
    writeFileSync(path.join(folder, 'build.json'), '{"version":"0.0.1","build":"oldoldoldold"}');
    writeFileSync(path.join(folder, 'content.js'), '/* old */');
    const run = (dir: string) =>
      execFileSync('bash', ['-c', updateCommand(server, dir, false)], { encoding: 'utf8' });
    expect(run(folder)).toContain('已更新');
    const latest = readFileSync('apps/web/dist/downloads/ds-balance-extension.json', 'utf8');
    expect(readFileSync(path.join(folder, 'build.json'), 'utf8')).toBe(latest);
    expect(readFileSync(path.join(folder, 'content.js'), 'utf8')).toBe(
      readFileSync(path.join(extensionPath, 'content.js'), 'utf8'),
    );
    // A folder that does not hold the extension is left alone.
    const elsewhere = path.join(base, 'not-the-extension');
    cpSync(path.join(extensionPath, 'icon-16.png'), path.join(elsewhere, 'icon-16.png'));
    expect(run(elsewhere)).toContain('找不到 manifest.json');
    expect(() => readFileSync(path.join(elsewhere, 'content.js'))).toThrow();
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('the panel offers an update when the server has a newer build, and reloads the extension', async ({
  context,
  extensionId,
}) => {
  const offered = 'apps/web/dist/downloads/ds-balance-extension.json';
  const original = readFileSync(offered, 'utf8');
  try {
    await fakeOfficialSite(context);
    const admin = await context.newPage();
    await adminLogin(admin);
    await connect(context, admin, extensionId, 'e2e 更新');
    writeFileSync(offered, JSON.stringify({ version: '0.1.0', build: 'newnewnewnew' }) + '\n');

    const page = await context.newPage();
    await page.goto('https://platform.deepseek.com/api_keys');
    const launcher = page.getByRole('button', { name: /DS Balance/ });
    await expect(launcher).toContainText('有更新');
    await expect(page.locator('dsb-key-badge')).toHaveCount(3);
    await launcher.click();
    const panel = page.getByRole('dialog', { name: 'DS Balance 助手' });
    await expect(panel.locator('.update-box')).toContainText('先在插件设置里填写插件所在的文件夹');

    // The options page tells the same and takes the folder.
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(options.locator('#update-status')).toContainText('服务端最新 newnewnewnew');
    await options.getByLabel('插件所在文件夹').fill('~/ds-balance-extension');
    await options.getByLabel('插件所在文件夹').press('Tab');
    await expect(options.locator('#command')).toContainText('"$HOME"/\'ds-balance-extension\'');
    await options.close();

    await expect(panel.locator('.update-box pre')).toContainText('/admin/downloads/ds-balance-extension.zip');
    await expect(panel.getByRole('button', { name: '复制更新命令' })).toBeVisible();
    await expect(page.locator('dsb-key-badge')).toHaveCount(3);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: '.data/screenshots/extension-update.png' });

    // 「重新加载插件」 reloads the extension and the page. An extension loaded with --load-extension
    // (as here) stays disabled after chrome.runtime.reload(), unlike one added with 「加载已解压的扩展程序」,
    // so this only checks that the extension was asked to reload and the page came back.
    const worker = context.serviceWorkers()[0]!;
    const reloaded = page.waitForEvent('load');
    await panel.getByRole('button', { name: '重新加载插件' }).click();
    await reloaded;
    await expect.poll(() => context.serviceWorkers().includes(worker)).toBe(false);
  } finally {
    writeFileSync(offered, original);
  }
});
