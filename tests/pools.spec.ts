import { test, expect } from '@playwright/test';
// The demo's 林合伙人 holds 日常编程 and 产品实验 on the same CNY account.
test('an owner’s keys share a quota pool on the admin pages and the portal, then get their budgets back', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/admin');
  await page.getByLabel('用户名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('DemoAdmin2026!');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/admin\/overview/);

  await page.goto('/admin/owners');
  const row = page.getByRole('row').filter({ hasText: '林合伙人' });
  await row.getByRole('button', { name: '新建额度池' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('名称', { exact: true }).fill('合伙人共享');
  await editor.getByRole('checkbox', { name: /日常编程/ }).check();
  await editor.getByRole('checkbox', { name: /产品实验/ }).check();
  // The pool starts from the keys' own budgets added up (other tests may have changed them).
  const own = async (name: string) =>
    Number(
      (await editor.locator('.pool-keys label').filter({ hasText: name }).innerText())
        .match(/原有预算 ¥([\d,.]+)/)![1]!
        .replace(/,/g, ''),
    );
  const productBudget = await own('产品实验');
  const sum = (await own('日常编程')) + productBudget;
  await expect(editor.locator('input[name="budget"]')).toHaveValue(String(sum));
  await editor.locator('input[name="budget"]').fill('600');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row.getByRole('button', { name: '编辑额度池 合伙人共享' })).toContainText('2 个 Key');

  // Both keys spend against the pool; another owner's key keeps its own budget.
  await page.goto('/admin/keys');
  const daily = page.getByRole('row').filter({ hasText: '日常编程' });
  await expect(daily).toContainText('共享 · 合伙人共享');
  await expect(daily).toContainText('/ ¥600.00');
  await expect(daily).toContainText('本 Key 已用');
  await expect(page.getByRole('row').filter({ hasText: '设计工作流' })).not.toContainText('共享');
  await daily.getByRole('button', { name: '编辑 日常编程' }).click();
  await expect(page.getByRole('dialog').getByRole('tab', { name: '使用额度池' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click();

  // The overview counts the pool once.
  await page.goto('/admin/overview');
  await expect(page.locator('.key-overview').filter({ hasText: '额度池「合伙人共享」' })).toHaveCount(1);

  // The holder of both keys sees one pool, with each key's own spending.
  await page.goto('/');
  await page
    .getByLabel('API Key', { exact: true })
    .fill('sk-demo-key-0-for-preview-only\nsk-demo-key-1-for-preview-only');
  await page.getByRole('button', { name: '查询用量' }).click();
  const pool = page.locator('.portal-budgets .key-overview').filter({ hasText: '额度池「合伙人共享」' });
  await expect(pool).toHaveCount(1);
  await expect(pool).toContainText('/ ¥600.00');
  await expect(pool.locator('.pool-members')).toContainText('日常编程');
  await expect(pool.locator('.pool-members')).toContainText('产品实验');
  await page.getByRole('button', { name: '清空全部' }).click();

  // A key joining an existing pool can bring its own budget along, from the key editor…
  const yuan = (n: number) =>
    `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  await page.goto('/admin/owners');
  await page.getByRole('button', { name: '编辑额度池 合伙人共享' }).click();
  await page
    .getByRole('dialog')
    .getByRole('checkbox', { name: /产品实验/ })
    .uncheck();
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/admin/keys');
  const product = page.getByRole('row').filter({ hasText: '产品实验' });
  await expect(product).not.toContainText('共享');
  await product.getByRole('button', { name: '编辑 产品实验' }).click();
  const keyEditor = page.getByRole('dialog');
  await keyEditor.getByRole('tab', { name: '使用额度池' }).click();
  await keyEditor.getByLabel(/^额度池/).click();
  await page.getByRole('option', { name: /^合伙人共享/ }).click();
  await expect(keyEditor.getByRole('checkbox', { name: /并入池预算/ })).toBeChecked();
  await keyEditor.getByRole('button', { name: '保存 Key' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(product).toContainText(`/ ${yuan(600 + productBudget)}`);
  // …or from the pool editor, where unticking the key takes its budget back out.
  await page.goto('/admin/owners');
  await page.getByRole('button', { name: '编辑额度池 合伙人共享' }).click();
  const poolEditor = page.getByRole('dialog');
  await poolEditor.getByRole('checkbox', { name: /产品实验/ }).uncheck();
  await poolEditor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '编辑额度池 合伙人共享' }).click();
  const budget = poolEditor.locator('input[name="budget"]');
  const before = Number(await budget.inputValue());
  await poolEditor.getByRole('checkbox', { name: /产品实验/ }).check();
  await poolEditor.getByRole('button', { name: /池预算加上它们原有的预算/ }).click();
  await expect(budget).toHaveValue(String(before + productBudget));
  await expect(poolEditor.locator('input[name="budgetNote"]')).toHaveValue(/「产品实验」加入/);
  await poolEditor.getByRole('checkbox', { name: /产品实验/ }).uncheck();
  await expect(budget).toHaveValue(String(before));
  await poolEditor.getByRole('button', { name: '取消' }).click();

  // Deleting the pool gives the keys their own budgets back.
  await page.goto('/admin/owners');
  await page.getByRole('button', { name: '编辑额度池 合伙人共享' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除额度池' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认删除' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/admin/keys');
  await expect(page.getByRole('row').filter({ hasText: '日常编程' })).not.toContainText('¥600.00');
  await expect(page.getByRole('row').filter({ hasText: '日常编程' })).not.toContainText('共享');
  expect(errors).toEqual([]);
});
