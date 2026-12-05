import { test, expect } from '@playwright/test';
test('admin forms create an owner, account and key; the holder sees it on the user portal', async ({
  page,
}) => {
  const suffix = Date.now().toString();
  const name = `表单测试${suffix}`,
    keyName = `测试key${suffix}`;
  await page.goto('/admin');
  await page.getByLabel('用户名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('DemoAdmin2026!');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/admin\/overview/);
  await page.goto('/admin/owners');
  await page.getByRole('button', { name: '添加归属人' }).click();
  await page.getByRole('dialog').getByLabel('名称').fill(name);
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await page.goto('/admin/accounts');
  await page.getByRole('button', { name: '接入账号' }).click();
  await page.getByLabel('账号名称').fill(name);
  await page.getByLabel('官方 API Key').fill('sk-example-not-a-real-secret-2026');
  await page.getByRole('button', { name: '保存接入' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await page.goto('/admin/keys');
  await page.getByRole('button', { name: '登记 API Key' }).click();
  // Self-drawn selects: open the trigger, then pick the option from the portaled listbox.
  await page.getByLabel('所属官方账号').click();
  await page.getByRole('option', { name: `${name} · CNY`, exact: true }).click();
  await page.getByLabel('显示名称', { exact: true }).fill(keyName);
  await page.getByLabel('官方 Key 名称', { exact: true }).fill(keyName);
  await page.getByRole('dialog').getByLabel('归属人').click();
  await page.getByRole('option', { name, exact: true }).click();
  await page.locator('input[name="budget"]').fill('12.34');
  const fullKey = `sk-form-test-${suffix}`;
  await page.getByRole('dialog').locator('input[name="apiKey"]').fill(fullKey);
  await page.getByRole('button', { name: '保存 Key' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(keyName, { exact: true })).toBeVisible();
  // The member checks the key on the login-free user portal by pasting the full key.
  await page.goto('/');
  await page.getByLabel('API Key', { exact: true }).fill(fullKey);
  await page.getByRole('button', { name: '查询用量' }).click();
  await expect(page.getByRole('heading', { name: '我的用量' })).toBeVisible();
  await expect(page.locator('.usage-card').first()).toContainText('12.34');
  await expect(page.locator('.portal-budgets .key-overview')).toContainText(keyName);
  await page.getByRole('button', { name: '清空全部' }).click();
  await page.goto('/admin/keys');
  await page.getByRole('button', { name: `删除 ${keyName}`, exact: true }).click();
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/admin/accounts');
  await page.getByRole('button', { name: `删除 ${name}`, exact: true }).click();
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/admin/owners');
  await page.getByRole('button', { name: `删除 ${name}`, exact: true }).click();
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
