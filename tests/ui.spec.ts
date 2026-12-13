import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, expect, type Download, type Page } from '@playwright/test';
const downloaded = async (file: Download) => readFile((await file.path())!, 'utf8');
async function login(page: Page, username: string, password: string, chart = true) {
  await page.goto('/admin');
  await page.getByLabel('用户名', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: '用量信息' })).toBeVisible();
  if (chart) await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible();
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}
test('desktop admin navigation; only administrators can sign in', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'admin', 'DemoAdmin2026!');
  await noOverflow(page);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: '.data/screenshots/admin-desktop.png', fullPage: true });
  for (const [route, title] of [
    ['keys', 'Key 与预算'],
    ['accounts', '官方账号'],
    ['owners', '归属人'],
    ['notifications', '告警与日报'],
    ['settings', '系统设置'],
  ]) {
    await page.goto(`/admin/${route}`);
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
    await noOverflow(page);
  }
  // Owners are labels without passwords; anything but the admin account is rejected.
  await page.getByRole('button', { name: '退出登录' }).filter({ visible: true }).first().click();
  await page.getByLabel('用户名', { exact: true }).fill('partner');
  await page.getByLabel('密码', { exact: true }).fill('DemoPartner2026!');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByText('用户名或密码错误')).toBeVisible();
  expect(errors).toEqual([]);
});
test('mobile admin pages fit 390px', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'admin', 'DemoAdmin2026!');
  await noOverflow(page);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: '.data/screenshots/admin-mobile.png', fullPage: true });
  await page.getByRole('button', { name: '打开菜单' }).click();
  await expect(page.locator('.sidebar.open')).toBeVisible();
  await page.getByRole('link', { name: '官方账号', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: '官方账号' })).toBeVisible();
  await noOverflow(page);
  await page.getByRole('button', { name: '接入账号' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await noOverflow(page);
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  for (const route of ['keys', 'owners', 'notifications', 'settings']) {
    await page.goto(`/admin/${route}`);
    await expect(page.locator('main h1')).toBeVisible();
    await noOverflow(page);
  }
  expect(errors).toEqual([]);
});

test('appearance follows the system and shares explicit choices between portal and admin', async ({
  page,
  context,
}) => {
  async function chooseTheme(tab: Page, option: string) {
    const picker = tab.getByRole('combobox', { name: '外观主题' });
    await picker.click();
    await tab.getByRole('listbox').getByRole('option', { name: option, exact: true }).click();
    await expect(picker).toHaveText(option);
  }

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(21, 21, 23)');
  await expect(page.getByRole('combobox', { name: '外观主题' })).toHaveText('跟随系统');

  await chooseTheme(page, '亮色');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'light');

  const admin = await context.newPage();
  await admin.emulateMedia({ colorScheme: 'dark' });
  await login(admin, 'admin', 'DemoAdmin2026!');
  await expect(admin.locator('html')).toHaveAttribute('data-theme', 'light');
  await admin.getByRole('link', { name: '系统设置' }).click();
  await chooseTheme(admin, '暗黑');
  await expect(admin.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await admin.emulateMedia({ colorScheme: 'light' });
  await expect(admin.locator('html')).toHaveAttribute('data-theme', 'dark');

  await chooseTheme(page, '跟随系统');
  await expect(admin.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');

  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByLabel('API Key', { exact: true }).fill('sk-demo-key-0-for-preview-only');
  await page.getByRole('button', { name: '查询用量' }).click();
  await expect(page.getByRole('heading', { name: '我的用量', level: 1 })).toBeVisible();
  await expect(page.locator('.recharts-cartesian-grid-horizontal line').first()).toHaveCSS(
    'stroke',
    'rgb(59, 60, 64)',
  );
  await noOverflow(page);
  const picker = page.getByRole('combobox', { name: '外观主题' });
  await picker.press('ArrowDown');
  await expect(page.getByRole('listbox')).toBeVisible();
  await picker.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(picker).toBeFocused();
  await picker.press('ArrowDown');
  await picker.press('End');
  await picker.press('Enter');
  await expect(picker).toHaveText('亮色');
  await expect(root).toHaveAttribute('data-theme', 'light');
});

test('hiding a portal key excludes it from usage and notifier requests and survives reload', async ({
  page,
}) => {
  const keys = ['sk-demo-key-0-for-preview-only', 'sk-demo-key-1-for-preview-only'];
  const hashes = keys.map((key) => createHash('sha256').update(key).digest('hex'));
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/');
  await page.evaluate((legacyKeys) => {
    localStorage.setItem('ds-balance.portal.keys', JSON.stringify(legacyKeys));
  }, keys);

  const submitted: { path: string; keys: string[] }[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && (path.endsWith('/lookup') || path.endsWith('/notifier'))) {
      const body = request.postDataJSON();
      expect(body.apiKeys, 'full keys stay in the browser').toBeUndefined();
      submitted.push({ path, keys: body.keyHashes.map((h: string) => hashes.indexOf(h)) });
    }
  });
  const rows = page.locator('.portal-key-list li');
  const first = rows.nth(0);
  const second = rows.nth(1);
  const firstEye = first.getByRole('button', { name: /^查询 / });
  const secondEye = second.getByRole('button', { name: /^查询 / });
  const budgets = page.locator('.portal-budgets');
  const notifier = page.getByRole('button', { name: '设置飞书通知' });
  await page.reload();
  await expect(first.getByText('日常编程', { exact: true })).toBeVisible();
  await expect(second.getByText('产品实验', { exact: true })).toBeVisible();
  await expect(notifier).toBeEnabled();
  // Full keys saved by an older version are replaced by fingerprints as soon as the page loads.
  const stored = await page.evaluate(() => localStorage.getItem('ds-balance.portal.keys') ?? '');
  expect(stored).not.toContain('sk-demo');
  expect(stored).toContain(hashes[0]);

  await page.getByRole('button', { name: '筛选 Key' }).click();
  const filtered = page.waitForResponse(
    (response) => response.url().endsWith('/api/portal/lookup') && !!response.request().postDataJSON().keyId,
  );
  await page.getByRole('option', { name: '日常编程', exact: true }).click();
  await filtered;
  await expect(budgets.locator('.key-overview')).toHaveCount(1);
  const beforeHide = submitted.length;
  await firstEye.click();
  await expect(firstEye).toHaveAttribute('aria-pressed', 'false');
  await expect(first.getByText('已隐藏')).toBeVisible();
  await expect(first.getByText('日常编程')).toHaveCount(0);
  await expect(second.getByText('产品实验', { exact: true })).toBeVisible();
  await expect(budgets.getByText('产品实验', { exact: true })).toBeVisible();
  await expect(budgets.getByText('日常编程')).toHaveCount(0);
  await expect(notifier).toBeEnabled();
  expect(submitted.slice(beforeHide)).toEqual([
    { path: '/api/portal/lookup', keys: [1] },
    { path: '/api/portal/notifier', keys: [1] },
  ]);
  await noOverflow(page);

  const beforeHideAll = submitted.length;
  await secondEye.click();
  await expect(page.getByRole('heading', { name: '所有 Key 已隐藏' })).toBeVisible();
  await expect(page.getByRole('button', { name: '刷新', exact: true })).toBeDisabled();
  await expect(budgets).toHaveCount(0);
  await page.reload();
  await expect(rows.getByText('已隐藏')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: '所有 Key 已隐藏' })).toBeVisible();
  expect(submitted).toHaveLength(beforeHideAll);

  await firstEye.click();
  await expect(firstEye).toHaveAttribute('aria-pressed', 'true');
  await expect(second.getByText('已隐藏')).toBeVisible();
  await expect(budgets.getByText('日常编程', { exact: true })).toBeVisible();
  await expect(notifier).toBeEnabled();
  expect(submitted.slice(beforeHideAll)).toEqual([
    { path: '/api/portal/lookup', keys: [0] },
    { path: '/api/portal/notifier', keys: [0] },
  ]);
});

for (const [label, width, height] of [
  ['desktop', 1440, 1000],
  ['mobile', 390, 844],
] as const)
  test(`user portal: enter several keys, see usage and remaining budget (${label})`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '查看我的 Key 用量' })).toBeVisible();
    await noOverflow(page);
    await page
      .getByLabel('API Key', { exact: true })
      .fill('sk-demo-key-0-for-preview-only\nsk-demo-key-1-for-preview-only\nsk-not-registered-12345');
    // Off by default (shared computers); opt in so the reload below keeps the keys.
    await expect(page.getByLabel('在本浏览器记住这些 Key')).not.toBeChecked();
    await page.getByLabel('在本浏览器记住这些 Key').check();
    await page.getByRole('button', { name: '查询用量' }).click();
    await expect(page.getByRole('heading', { level: 1, name: '我的用量' })).toBeVisible();
    await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible();
    await expect(page.locator('.portal-key-list .status.ok')).toHaveCount(2);
    await expect(page.locator('.portal-key-list .status.bad')).toHaveText('未登记');
    await expect(page.getByText('日常编程').first()).toBeVisible();
    await expect(page.getByText('剩余额度', { exact: false }).first()).toBeVisible();
    await noOverflow(page);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `.data/screenshots/portal-${label}.png`, fullPage: true });
    // Users can set up their own Feishu app for alerts and daily reports.
    await page.getByRole('button', { name: '设置飞书通知' }).click();
    await expect(page.getByLabel('App ID')).toBeVisible();
    await expect(page.getByLabel('告警阈值（CNY）')).toBeVisible();
    await noOverflow(page);
    await page.locator('.portal-feishu').screenshot({ path: `.data/screenshots/portal-feishu-${label}.png` });
    await page.getByRole('button', { name: '取消' }).click();
    // Remembered across reloads; filter to one key.
    await page.reload();
    await expect(page.locator('.portal-key-list li')).toHaveCount(3);
    await page.getByRole('button', { name: '筛选 Key' }).click();
    await page.getByRole('option', { name: '产品实验', exact: true }).click();
    await expect(page.locator('.portal-budgets .key-overview')).toHaveCount(1);
    await page.getByRole('button', { name: '清空全部' }).click();
    await expect(page.getByRole('heading', { name: '查看我的 Key 用量' })).toBeVisible();
    expect(errors).toEqual([]);
  });

test('usage pages compare with the previous period, forecast budgets and export CSV', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.getByLabel('API Key', { exact: true }).fill('sk-demo-key-0-for-preview-only');
  await page.getByRole('button', { name: '查询用量' }).click();
  await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible();
  // Demo data covers the previous month, so every metric gets a comparison.
  await expect(page.locator('.usage-metrics .usage-delta')).toHaveCount(3);
  await expect(page.locator('.usage-metrics .usage-delta').first()).toContainText(
    /^较(上月同期|前 \d+ 天|前一天|上月)/,
  );
  await expect(page.locator('.usage-hero .forecast-line')).toContainText(
    /按近 7 天日均 ¥\d+\.\d{2}，预计还能用 \d+ 天/,
  );
  await expect(page.locator('.portal-budgets .forecast-line')).toHaveCount(1);

  const byKey = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 CSV' }).click();
  const keyFile = await byKey;
  expect(keyFile.suggestedFilename()).toMatch(
    /^deepseek-usage-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}-keys\.csv$/,
  );
  const keyCsv = await downloaded(keyFile);
  const keyLines = keyCsv.replace(/^﻿/, '').trim().split('\r\n');
  expect(keyLines[0]).toBe('日期,API Key,币种,消费金额,请求次数,Tokens');
  expect(keyLines.length).toBeGreaterThan(1);
  expect(keyLines[1]).toMatch(/^\d{4}-\d{2}-\d{2},日常编程,CNY,[\d.]+,\d+,\d+$/);

  await page.getByRole('tab', { name: '调用类型' }).click();
  const byModel = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 CSV' }).click();
  const modelCsv = await downloaded(await byModel);
  expect(modelCsv.replace(/^﻿/, '').split('\r\n')[0]).toBe(
    '日期,调用类型,币种,消费金额,请求次数,缓存命中输入 Tokens,缓存未命中输入 Tokens,输出 Tokens',
  );

  // Admin: the same comparison and export on the overview.
  await login(page, 'admin', 'DemoAdmin2026!');
  await expect(page.locator('.usage-metrics .usage-delta')).toHaveCount(3);
  await expect(page.getByRole('button', { name: '导出 CSV' })).toBeEnabled();
  expect(errors).toEqual([]);
});

test('a one-day range charts usage by hour, like the official usage page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'admin', 'DemoAdmin2026!');
  await page.getByRole('button', { name: '选择时间范围' }).click();
  await page.getByRole('dialog', { name: '选择时间范围' }).getByRole('button', { name: '昨天' }).click();
  const chart = page.locator('.chart').first();
  // Hourly axis, first and last hour labelled like the official chart.
  await expect(chart.getByText('00:00', { exact: true })).toBeVisible();
  await expect(chart.getByText('23:00', { exact: true })).toBeVisible();
  await expect(chart.locator('.recharts-bar-rectangle').first()).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: '.data/screenshots/admin-hourly.png', fullPage: true });
  const box = (await chart.locator('.recharts-bar-rectangle').last().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(chart.locator('.chart-tooltip__head strong')).toHaveText(/^\d{2}:00～\d{2}:00$/);
  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 CSV' }).click();
  const lines = (await downloaded(await csv))
    .replace(/^\uFEFF/, '')
    .trim()
    .split('\r\n');
  expect(lines[0]).toBe('时段,API Key,币种,消费金额,请求次数,Tokens');
  expect(lines[1]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:00,/);
  expect(errors).toEqual([]);
});

test('admins see budget forecasts and history, and configure usage-anomaly alerts', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'admin', 'DemoAdmin2026!');
  await page.goto('/admin/keys');
  const row = page.getByRole('row').filter({ hasText: '团队公共额度' });
  await expect(row.locator('.forecast-line')).toContainText(/预计还能用 \d+ 天|预算已用完/);

  await row.getByRole('button', { name: '团队公共额度 的预算调整记录' }).click();
  await expect(page.getByRole('heading', { name: '还没有调整记录' })).toBeVisible();
  await page.getByRole('button', { name: '关闭', exact: true }).last().click();

  await row.getByRole('button', { name: '编辑 团队公共额度' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^预算/).fill('180');
  await dialog.getByLabel(/^调整说明/).fill('12 月追加 80 元');
  await dialog.getByRole('button', { name: '保存 Key' }).click();
  await expect(dialog).toHaveCount(0);
  await row.getByRole('button', { name: '团队公共额度 的预算调整记录' }).click();
  const history = page.locator('.budget-history li');
  await expect(history).toHaveCount(1);
  await expect(history.first()).toContainText('预算 ¥100.00 → ¥180.00');
  await expect(history.first()).toContainText('12 月追加 80 元');
  await expect(history.first()).toContainText('操作人 admin');
  await noOverflow(page);
  await page.getByRole('button', { name: '关闭', exact: true }).last().click();

  await page.goto('/admin/notifications');
  const anomaly = page.getByLabel(/用量异常提醒/);
  await expect(anomaly).not.toBeChecked();
  await expect(page.getByLabel('倍数阈值')).toHaveValue('3');
  await page.getByLabel('倍数阈值').fill('4');
  await page.getByLabel(/^最低金额/).fill('8');
  await page.getByRole('button', { name: '保存设置' }).click();
  await expect(page.getByText('通知设置已保存')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('倍数阈值')).toHaveValue('4');
  await expect(page.getByLabel(/^最低金额/)).toHaveValue('8');
  expect(errors).toEqual([]);
});

test('date and time pickers are self-drawn, and the expired-login alert has its own switch', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'admin', 'DemoAdmin2026!');

  // 记账起始日期: a calendar instead of the browser's date input; days after today are disabled.
  await page.goto('/admin/accounts');
  await page.getByRole('button', { name: '接入账号' }).click();
  const dialog = page.getByRole('dialog', { name: '接入官方账号' });
  await expect(dialog.locator('input[type="date"], input[type="time"], select')).toHaveCount(0);
  const date = dialog.getByRole('button', { name: '记账起始日期' });
  await expect(date).toHaveText(/^\d{4}年\d{1,2}月\d{1,2}日$/);
  await date.click();
  const calendar = page.getByRole('dialog', { name: '选择日期' });
  await expect(calendar.locator('.ds-cal-days button.selected')).toHaveCount(1);
  await expect(calendar.getByRole('button', { name: '下个月' })).toBeDisabled();
  await calendar.getByRole('button', { name: '上个月' }).click();
  await calendar.locator('.ds-cal-days button').first().click();
  await expect(calendar).toHaveCount(0);
  await expect(date).toHaveText(/^\d{4}年\d{1,2}月1日$/);
  await expect(dialog.locator('input[name="trackingFrom"]')).toHaveValue(/^\d{4}-\d{2}-01$/);
  await dialog.getByRole('button', { name: '取消' }).click();

  // 发送时间: hour and minute columns.
  await page.goto('/admin/notifications');
  await expect(page.locator('input[type="time"]')).toHaveCount(0);
  const time = page.getByRole('button', { name: '发送时间' });
  await time.click();
  const clock = page.getByRole('dialog', { name: '选择时间' });
  await clock.getByLabel('时').getByRole('button', { name: '18' }).click();
  await clock.getByLabel('分').getByRole('button', { name: '30' }).click();
  await expect(clock).toHaveCount(0);
  await expect(time).toHaveText('18:30');

  const authAlert = page.getByLabel(/官方登录失效提醒/);
  await expect(authAlert).toBeVisible();
  await page.getByRole('button', { name: '保存设置' }).click();
  await expect(page.getByText('通知设置已保存')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: '发送时间' })).toHaveText('18:30');
  // Without a Feishu app the sample is refused with a hint, not sent.
  await page.getByRole('button', { name: '发送登录失效示例' }).click();
  await expect(page.getByText('请先填写 App ID、App Secret 并选择接收群')).toBeVisible();
  expect(errors).toEqual([]);
});
