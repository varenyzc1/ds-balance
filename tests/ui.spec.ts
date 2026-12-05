import { test, expect, type Page } from '@playwright/test';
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
    await tab.getByRole('combobox', { name: '外观主题' }).selectOption({ label: option });
  }

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(21, 21, 23)');
  await expect(page.getByRole('combobox', { name: '外观主题' })).toHaveValue('system');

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
  await chooseTheme(page, '亮色');
  await expect(root).toHaveAttribute('data-theme', 'light');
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
