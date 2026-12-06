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
const version = JSON.parse(readFileSync('apps/extension/release.json', 'utf8')).version as string;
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
type FakeKey = {
  name: string;
  tracking_id: string;
  sensitive_id: string;
  created_at: number;
  shown?: string;
};
/**
 * The official API keys page as DeepSeek renders it (div.ds-table > table, name / tracking id / key /
 * created / last used / actions with an edit and a delete icon button), from the current key list.
 * The name column clips long text, like the real one.
 */
const officialPage = (
  keys: FakeKey[],
) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>API keys</title></head>
<body><script>localStorage.setItem('userToken', JSON.stringify({ value: '${PAGE_TOKEN}' }));</script>
<style>.clip{display:inline-block;width:90px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}td,th{padding:8px 12px;text-align:left}</style>
<h1>API keys</h1>
<div class="ds-table ds-table--embedded"><table><colgroup>${'<col>'.repeat(6)}</colgroup>
<thead><tr><th class="ds-table-th">名称</th><th class="ds-table-th">Tracking ID</th><th class="ds-table-th">Key</th><th class="ds-table-th">创建日期</th><th class="ds-table-th">最新使用日期</th><th class="ds-table-th"></th></tr></thead>
<tbody>${keys
  .map(
    (
      k,
    ) => `<tr><td class="ds-table-td"><span class="clip" title="${k.shown ?? k.name}">${k.shown ?? k.name}</span></td>
<td class="ds-table-td">${k.tracking_id}</td><td class="ds-table-td">${k.sensitive_id.replace(/\*+/g, '*****')}</td>
<td class="ds-table-td">2026-01-01</td><td class="ds-table-td">-</td>
<td class="ds-table-td"><button class="official-edit" aria-label="官方编辑">✎</button><button class="official-delete" aria-label="官方删除">🗑</button></td></tr>`,
  )
  .join('')}</tbody></table></div>
<p>说明：demo-0 不应在这句话里被标注</p>
<script>document.addEventListener('click', (e) => {
  if (e.target.closest('.official-edit')) document.body.dataset.officialEdit = String(Number(document.body.dataset.officialEdit || 0) + 1);
});</script></body></html>`;
const usagePage = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Usage</title></head>
<body style="background:#1d1d20;color:#e6e6e8"><script>localStorage.setItem('userToken', JSON.stringify({ value: '${PAGE_TOKEN}' }));</script>
<main>
<div class="toolbar">
  <span data-filter-item="date"><div role="button" id="date-trigger"><span>时间维度</span><span></span><span class="value">近30天</span><span>▾</span></div></span>
  <div><span data-filter-item="api-key"><div role="button" id="key-trigger"><span>API Key</span><span></span><span class="value">全部</span><span>▾</span></div></span></div>
</div>
<div id="official">
  <div role="listbox"><div role="option">全部</div><div role="option">demo-0</div><div role="option">demo-1</div></div>
  <svg width="200" height="40"><text x="0" y="20">demo-0</text></svg>
  <ul class="legend"><li><span>demo-0</span></li><li><span>demo-1</span></li></ul>
</div>
</main>
<script>
// Like the official date menu: rendered into a floating layer on open, closed by any click outside it.
const presets = ['今天', '昨天', '近7天', '近30天', '本月', '上月'];
const value = document.querySelector('#date-trigger .value');
let menu = null;
const closeMenu = () => { menu?.remove(); menu = null; };
document.getElementById('date-trigger').addEventListener('click', () => {
  if (menu) return closeMenu();
  menu = document.createElement('div');
  menu.className = 'ds-elevated';
  const list = document.createElement('div');
  for (const label of [...presets, '自定义']) {
    const item = document.createElement('div');
    item.className = 'preset-item';
    item.innerHTML = '<span class="label"></span><span class="check"></span>';
    item.firstChild.textContent = label;
    if (label === window.selected) item.lastChild.innerHTML = '<svg width="10" height="10"></svg>';
    // Like React: the label only changes when the choice does.
    item.addEventListener('click', () => {
      if (window.selected !== label) value.textContent = label;
      window.selected = label;
      closeMenu();
    });
    list.append(item);
  }
  menu.append(document.createElement('div'));
  menu.firstChild.append(list);
  document.body.append(menu);
});
window.selected = '近30天';
document.addEventListener('mousedown', (e) => {
  if (menu && !menu.contains(e.target) && !e.target.closest('#date-trigger')) closeMenu();
});
</script></body></html>`;

async function fakeOfficialSite(context: BrowserContext, { keyListFails = false } = {}) {
  const keyListAuth: string[] = [];
  const edits: Record<string, unknown>[] = [];
  const keys: FakeKey[] = [
    { name: 'demo-0', tracking_id: 't0', sensitive_id: 'sk-dem********0000', created_at: 1767225600 },
    // The page shows more than the key name here, so the redacted key has to identify the row.
    {
      name: 'demo-1',
      tracking_id: 't1',
      sensitive_id: 'sk-dem********0001',
      created_at: 1767225601,
      shown: 'demo-1（默认）',
    },
    {
      name: 'new-official-key',
      tracking_id: 't9',
      sensitive_id: 'sk-new********9999',
      created_at: 1767225609,
    },
  ];
  await context.route('https://platform.deepseek.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v0/users/get_api_keys') {
      keyListAuth.push(route.request().headers()['authorization'] ?? '');
      if (keyListFails) return route.fulfill({ status: 500, body: 'busy' });
      return route.fulfill({
        json: { code: 0, data: { biz_code: 0, biz_data: { api_keys: keys.map(({ shown: _, ...k }) => k) } } },
      });
    }
    if (url.pathname === '/api/v0/users/edit_api_keys') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      edits.push({ ...body, authorization: route.request().headers()['authorization'] });
      const key = keys.find((k) => k.tracking_id === body.tracking_id);
      if (!key || String(body.name).length > 64)
        return route.fulfill({ json: { code: 0, data: { biz_code: 2, biz_msg: 'name too long' } } });
      key.name = String(body.name);
      if (key.shown) key.shown = `${key.name}（默认）`;
      return route.fulfill({ json: { code: 0, data: { biz_code: 0, biz_data: { api_key: key } } } });
    }
    if (url.pathname === '/usage')
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: usagePage });
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: officialPage(keys) });
  });
  return Object.assign(keyListAuth, { edits });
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

  // The official API keys page: a DS Balance column before the actions, matched by key names.
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('https://platform.deepseek.com/api_keys');
  const badgeOf = (name: string) => page.locator('tr', { hasText: name }).locator('dsb-key-badge button');
  await expect(badgeOf('demo-0')).toContainText(/剩余 ¥[\d,.]+/);
  await expectOnScreen(page, badgeOf('demo-0'));
  const headers = page.locator('thead th');
  await expect(headers).toHaveText([
    '名称',
    'Tracking ID',
    'Key',
    '创建日期',
    '最新使用日期',
    'DS Balance 预算',
    '',
  ]);
  await expect(page.locator('colgroup col')).toHaveCount(7);
  for (const row of await page.locator('tbody tr').all()) {
    await expect(row.locator('td')).toHaveCount(7);
    await expect(row.locator('td').nth(5).locator('dsb-key-badge')).toHaveCount(1);
  }
  await expect(page.locator('tr', { hasText: 'demo-0' }).locator('td').nth(5)).toContainText('日常编程');
  // The name cell says more than the key name, so the redacted key identifies the row.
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
  await expect(panel.locator('.diag')).toHaveText(
    `官网登录：已读取 · 官网 Key 列表：3 个 · 页面标注：3 处 · 插件 v${version}`,
  );
  // The usage page is left alone: no badges in its key filter or chart legend.
  const usage = await context.newPage();
  await usage.goto('https://platform.deepseek.com/usage');
  await usage.waitForTimeout(1500);
  await expect(usage.locator('dsb-key-badge, [data-dsb]')).toHaveCount(0);
  // Its date menu (31 days at most) gains 「全部」, which shows the whole DS Balance ledger in place.
  const dateValue = usage.locator('#date-trigger .value');
  await usage.locator('#date-trigger').click();
  const items = usage.locator('.ds-elevated .preset-item');
  await expect(items).toHaveText(['今天', '昨天', '近7天', '近30天', '本月', '上月', '全部', '自定义']);
  await expect(items.nth(6).locator('svg')).toHaveCount(0);
  await items.nth(6).click();
  await expect(usage.locator('.ds-elevated')).toHaveCount(0);
  await expect(dateValue).toHaveText('全部');
  await expect(usage.locator('#official')).toBeHidden();
  const view = usage.locator('[data-dsb-all-view]');
  await expect(view.locator('.note')).toContainText(
    /^全部：\d{4}-\d{2}-\d{2} ~ \d{4}-\d{2}-\d{2}（共 \d+ 天）· 数据来自 DS Balance 账本/,
  );
  await expect(view.locator('.metric').first()).toContainText(/消费金额¥[\d,.]+/);
  await expect(view.locator('.all')).toHaveClass(/dark/);
  expect(await view.locator('svg rect[fill="#4d6bfe"]').count()).toBeGreaterThan(0);
  await expect(view.locator('.legend')).toContainText('日常编程');
  await expect(view.locator('tbody tr')).toHaveCount(2);
  // Hovering a bar explains the day.
  await view.locator('svg rect[fill="transparent"]').last().hover();
  await expect(view.locator('.tip')).toContainText('共');
  await view.getByRole('button', { name: '按月' }).click();
  await expect(view.getByRole('button', { name: '按月' })).toHaveAttribute('aria-pressed', 'true');
  // The page's own API Key filter narrows it; a key DS Balance does not know is said so.
  const keyValue = usage.locator('#key-trigger .value');
  await keyValue.evaluate((el) => (el.textContent = 'demo-0'));
  await expect(view.locator('tbody tr')).toHaveCount(1);
  await expect(view.locator('tbody')).toContainText('日常编程');
  await keyValue.evaluate((el) => (el.textContent = 'new-official-key'));
  await expect(view.locator('.state')).toContainText('「new-official-key」还没有在 DS Balance 登记');
  await keyValue.evaluate((el) => (el.textContent = '全部'));
  await expect(view.locator('tbody tr')).toHaveCount(2);
  // The menu now marks 「全部」; picking an official range hands the page back.
  await usage.locator('#date-trigger').click();
  await expect(items.nth(6).locator('svg')).toHaveCount(1);
  await expect(items.nth(3).locator('.check')).toBeHidden();
  await items.nth(3).click();
  await expect(dateValue).toHaveText('近30天');
  await expect(usage.locator('#official')).toBeVisible();
  await expect(view).toHaveCount(0);
  await usage.locator('#date-trigger').click();
  await items.nth(6).click();
  await expect(dateValue).toHaveText('全部');
  await usage.locator('#date-trigger').click();
  await items.nth(2).click();
  await expect(dateValue).toHaveText('近7天');
  await expect(usage.locator('#official')).toBeVisible();
  await usage.close();
  await panel.getByRole('button', { name: '用当前登录更新 Token' }).click();
  // The demo server never talks to DeepSeek, so it refuses; a real server verifies, saves and syncs.
  await expect(panel.locator('.notice.bad')).toContainText('演示模式不连接 DeepSeek');

  // Manage a key from its badge: budget, owner, note.
  await badgeOf('demo-0').click();
  const editor = page.getByRole('dialog').filter({ hasText: '管理 Key · 日常编程' });
  await expect(editor).toBeVisible();
  await editor.getByLabel(/^预算/).fill('350');
  const ownerPick = editor.getByRole('button', { name: '归属人' });
  const ownerBefore = (await ownerPick.textContent())!.trim();
  await ownerPick.click();
  const owners = page.getByRole('listbox', { name: '归属人' });
  await expect(owners.getByRole('option', { selected: true })).toHaveText(ownerBefore);
  const otherOwner = owners.getByRole('option').filter({ hasNotText: ownerBefore }).last();
  const ownerAfter = (await otherOwner.textContent())!.trim();
  await otherOwner.click();
  await expect(owners).toHaveCount(0);
  await expect(ownerPick).toHaveText(ownerAfter);
  await editor.getByLabel('调整说明').fill('插件里追加');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(panel.locator('.notice.ok')).toContainText('已保存「日常编程」');
  // The owner was saved: the editor opens on it next time; put the old one back.
  await badgeOf('demo-0').click();
  await expect(editor.getByRole('button', { name: '归属人' })).toHaveText(ownerAfter);
  await editor.getByRole('button', { name: '归属人' }).click();
  await page
    .getByRole('listbox', { name: '归属人' })
    .getByRole('option', { name: ownerBefore, exact: true })
    .click();
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toHaveCount(0);

  // Register the key DS Balance did not know yet.
  await badgeOf('new-official-key').click();
  const register = page.getByRole('dialog').filter({ hasText: '登记 Key · new-official-key' });
  await register.getByLabel('显示名称（DS Balance）').fill('新项目');
  await register.getByLabel(/^预算/).fill('50');
  await register.getByRole('button', { name: '登记', exact: true }).click();
  await expect(register).toHaveCount(0);
  await expect(badgeOf('new-official-key')).toContainText('剩余 ¥50.00');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: '.data/screenshots/extension-official-page.png' });

  // The official 「编辑」 opens our editor instead, which also renames the key on DeepSeek.
  await panel.getByRole('button', { name: '收起' }).click();
  const editOf = (name: string) =>
    page.locator('tr', { hasText: name }).getByRole('button', { name: '官方编辑' });
  await editOf('demo-0').click();
  const takeover = page.getByRole('dialog').filter({ hasText: '管理 Key · 日常编程' });
  await expect(takeover).toBeVisible();
  await expect(page.locator('body')).not.toHaveAttribute('data-official-edit', /.*/);
  await expect(takeover.getByLabel('API Key 名称（官网）')).toHaveValue('demo-0');
  await takeover.getByLabel('API Key 名称（官网）').fill('demo-0-renamed');
  await expect(takeover.getByLabel('显示名称（DS Balance）')).toHaveValue('日常编程');
  await page.screenshot({ path: '.data/screenshots/extension-editor.png' });
  await takeover.getByRole('button', { name: '保存', exact: true }).click();
  // Saved, then the page reloads to show the new official name, and says what happened.
  await expect(page.locator('#ds-balance-extension .toast')).toContainText(
    '官网名称已改为「demo-0-renamed」',
  );
  expect(keyListAuth.edits.at(-1)).toEqual({
    action: 'update',
    name: 'demo-0-renamed',
    redacted_key: 'sk-dem********0000',
    created_at: 1767225600,
    tracking_id: 't0',
    authorization: `Bearer ${PAGE_TOKEN}`,
  });
  await expect(badgeOf('demo-0-renamed')).toContainText('剩余');
  await page.getByRole('button', { name: /DS Balance/ }).click();
  await expect(
    page.getByRole('dialog', { name: 'DS Balance 助手' }).locator('.keys li', { hasText: '日常编程' }),
  ).toContainText('官方：demo-0-renamed');
  await page.getByRole('button', { name: '收起' }).click();
  // A name DeepSeek refuses changes nothing in DS Balance.
  await editOf('demo-0-renamed').click();
  await takeover.getByLabel('API Key 名称（官网）').fill('x'.repeat(80));
  await takeover.getByRole('button', { name: '保存', exact: true }).click();
  await expect(takeover.getByRole('alert')).toHaveText('API Key 名称太长，官网没有修改');
  // Rename back (the other tests use the demo names), then the official dialog is one click away.
  await takeover.getByLabel('API Key 名称（官网）').fill('demo-0');
  await takeover.getByRole('button', { name: '保存', exact: true }).click();
  // Wait for the reload: until then the old 'demo-0-renamed' row also matches 'demo-0'.
  await expect(page.locator('#ds-balance-extension .toast')).toContainText('官网名称已改为「demo-0」');
  await expect(page.locator('tr', { hasText: 'demo-0-renamed' })).toHaveCount(0);
  await expect(badgeOf('demo-0')).toContainText('剩余');
  await editOf('demo-0').click();
  await takeover.getByRole('button', { name: '使用官方编辑' }).click();
  await expect(takeover).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-official-edit', '1');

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

  // A self-drawn dropdown: keyboard opens it, the list is a listbox outside the panel's scroll area.
  await panel.getByRole('button', { name: '选择 DS Balance 账号' }).click();
  const accounts = page.getByRole('listbox', { name: '选择 DS Balance 账号' });
  await expect(accounts.getByRole('option')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(accounts).toHaveCount(0);
  await panel.getByRole('button', { name: '选择 DS Balance 账号' }).press('ArrowDown');
  await accounts.getByRole('option', { name: 'DeepSeek 主账号' }).click();
  await expect(panel.getByRole('button', { name: '选择 DS Balance 账号' })).toHaveText('DeepSeek 主账号');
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
    const run = (dir: string, home = os.homedir()) =>
      execFileSync('bash', ['-c', updateCommand(server, dir, false)], {
        encoding: 'utf8',
        cwd: os.tmpdir(),
        env: { ...process.env, HOME: home },
      });
    // Typed without ~/ (like Documents/ds-balance-extension/): taken from the home folder, wherever the shell is.
    expect(run("my ext's folder/", base)).toContain('已更新');
    writeFileSync(path.join(folder, 'build.json'), '{"version":"0.0.1","build":"oldoldoldold"}');
    writeFileSync(path.join(folder, 'content.js'), '/* old */');
    expect(run(folder)).toContain('已更新');
    const latest = JSON.parse(readFileSync('apps/web/dist/downloads/ds-balance-extension.json', 'utf8'));
    expect(JSON.parse(readFileSync(path.join(folder, 'build.json'), 'utf8')).build).toBe(latest.build);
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

test('the panel offers a one-click update when the server has a newer build', async ({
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
    writeFileSync(offered, JSON.stringify({ version: '9.9.9', build: 'newnewnewnew' }) + '\n');

    const page = await context.newPage();
    await page.goto('https://platform.deepseek.com/api_keys');
    const launcher = page.getByRole('button', { name: /DS Balance/ });
    await expect(launcher).toContainText('有更新');
    await expect(page.locator('dsb-key-badge')).toHaveCount(3);
    await launcher.click();
    const panel = page.getByRole('dialog', { name: 'DS Balance 助手' });
    await expect(panel.locator('.update-box')).toContainText('在原文件夹里直接更新');
    await expect(panel.locator('.update-box')).toContainText(/插件有新版本 v9\.9\.9（当前 v\d+\.\d+\.\d+）/);
    await expect(page.locator('dsb-key-badge')).toHaveCount(3);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: '.data/screenshots/extension-update.png' });

    // 「立即更新」 opens the update page, which knows which tab to bring back afterwards.
    const [updater] = await Promise.all([
      context.waitForEvent('page'),
      panel.getByRole('button', { name: '立即更新' }).click(),
    ]);
    await updater.waitForLoadState();
    expect(updater.url()).toMatch(
      new RegExp(`^chrome-extension://${extensionId}/update\\.html\\?install=1&tab=\\d+$`),
    );
    await expect(updater.locator('#latest')).toHaveText('最新 v9.9.9');
    await expect(updater.locator('#status')).toContainText('第一次使用');
    await expect(updater.getByRole('button', { name: '选择插件文件夹并更新' })).toBeEnabled();
    // A folder that is not the one Chrome loads (here: the page's private storage) is refused untouched.
    await updater.evaluate(() => {
      (window as unknown as { showDirectoryPicker: () => Promise<unknown> }).showDirectoryPicker = () =>
        navigator.storage.getDirectory();
    });
    await updater.getByRole('button', { name: '选择文件夹' }).click();
    await expect(updater.locator('#status')).toContainText('这不是 Chrome 正在加载的插件文件夹');
    await expect(updater.locator('#folder-name')).toHaveText('尚未选择');
    await updater.close();

    // The options page offers the same, and the terminal command as a fallback.
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(options.locator('#update-status')).toContainText('有新版本 v9.9.9');
    await expect(options.getByRole('button', { name: '立即更新' })).toBeVisible();
    await options.getByText('用终端命令更新').click();
    await options.getByLabel('插件所在文件夹').fill('~/ds-balance-extension');
    await options.getByLabel('插件所在文件夹').press('Tab');
    await expect(options.locator('#command')).toContainText('"$HOME"/\'ds-balance-extension\'');

    // 「重新加载插件」 reloads the extension and the page. An extension loaded with --load-extension
    // (as here) stays disabled after chrome.runtime.reload(), unlike one added with 「加载已解压的扩展程序」,
    // so this only checks that the extension was asked to reload and the page came back.
    const worker = context.serviceWorkers()[0]!;
    await options.getByRole('button', { name: '已运行命令，重新加载插件' }).click();
    await expect.poll(() => context.serviceWorkers().includes(worker)).toBe(false);
  } finally {
    writeFileSync(offered, original);
  }
});
