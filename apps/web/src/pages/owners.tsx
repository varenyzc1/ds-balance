/** 归属人: display-name labels for who a key belongs to (no accounts, no passwords), and their 额度池. */
import { useRef, useState } from 'react';
import { History, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ApiKey, QuotaPool, User } from '@ds-balance/shared';
import { api, dateTime, money } from '../api';
import { Empty, ErrorBox, Loading, Modal, useApp } from '../ui';
import { Select } from '../select';
import { NumberInput } from '../pickers';
import { ForecastLine, Progress } from '../widgets';
import { useResource, PageHeader, Retry, useMutation } from './common';
import { BudgetHistory } from './keys';
export function OwnersPage() {
  const resource = useResource<User[]>('/admin/users');
  const pools = useResource<QuotaPool[]>('/admin/pools');
  const keys = useResource<ApiKey[]>('/admin/keys');
  const { notify } = useApp();
  const mutation = useMutation();
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null);
  const [pool, setPool] = useState<{ owner: User; pool: QuotaPool | null } | null>(null);
  const owners = resource.data?.filter((u) => u.role !== 'admin') ?? [];
  const reloadPools = () => {
    void pools.reload();
    void keys.reload();
  };
  return (
    <>
      <PageHeader
        title="归属人"
        subtitle="标注每个 Key 属于谁，告警和日报里会显示归属人。可以为归属人建额度池，让他名下的多个 Key 共用一份预算。成员不需要账号，在用户端填写自己的 Key 即可查看用量。"
      >
        <button className="primary" onClick={() => setEditing('new')}>
          <Plus size={17} />
          添加归属人
        </button>
      </PageHeader>
      <Retry
        error={resource.error || pools.error}
        reload={() => {
          void resource.reload();
          reloadPools();
        }}
      />
      <section className="panel">
        <div className="panel-heading">
          <h2>
            归属人 <span className="count">{owners.length}</span>
          </h2>
        </div>
        {resource.loading && !resource.data ? (
          <Loading />
        ) : owners.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>名称</th>
                  <th>额度池</th>
                  <th>添加时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {owners.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="table-name">
                        <span className="avatar">{u.displayName.slice(0, 1)}</span>
                        <strong>{u.displayName}</strong>
                      </div>
                    </td>
                    <td>
                      <div className="pool-list">
                        {(pools.data ?? [])
                          .filter((p) => p.ownerId === u.id)
                          .map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              className="pool-card"
                              aria-label={`编辑额度池 ${p.name}`}
                              onClick={() => setPool({ owner: u, pool: p })}
                            >
                              <span className="row-between">
                                <strong>{p.name}</strong>
                                <span className="muted small">
                                  {p.keys.length} 个 Key · {p.currency}
                                </span>
                              </span>
                              <Progress used={p.used} budget={p.budget} />
                              <span className="muted small">
                                {p.budget > 0
                                  ? `剩余 ${money(p.remaining, p.currency)} / ${money(p.budget, p.currency)}`
                                  : `已用 ${money(p.used, p.currency)} · 未分配预算`}
                              </span>
                            </button>
                          ))}
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setPool({ owner: u, pool: null })}
                        >
                          <Plus size={14} /> 新建额度池
                        </button>
                      </div>
                    </td>
                    <td>{dateTime(u.createdAt)}</td>
                    <td>
                      <div className="actions">
                        <button
                          className="icon-button"
                          aria-label={`编辑 ${u.displayName}`}
                          onClick={() => setEditing(u)}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          className="icon-button danger-text"
                          aria-label={`删除 ${u.displayName}`}
                          onClick={() => setDeleting(u)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="还没有归属人" text="添加后可在「Key 与预算」里为 Key 指定归属人。" />
        )}
      </section>
      {pool && (
        <PoolEditor
          owner={pool.owner}
          value={pool.pool}
          keys={keys.data ?? []}
          pools={pools.data ?? []}
          onClose={() => setPool(null)}
          onSaved={() => {
            setPool(null);
            reloadPools();
          }}
        />
      )}
      {editing && (
        <Modal title={editing === 'new' ? '添加归属人' : '编辑归属人'} onClose={() => setEditing(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const displayName = String(new FormData(e.currentTarget).get('displayName'));
              void mutation.run(async () => {
                await api(
                  editing === 'new' ? '/admin/users' : `/admin/users/${editing.id}`,
                  editing === 'new' ? 'POST' : 'PATCH',
                  { displayName },
                );
                notify(editing === 'new' ? '归属人已添加' : '归属人已更新');
                setEditing(null);
                await resource.reload();
                reloadPools();
              });
            }}
          >
            <label>
              名称
              <input
                name="displayName"
                required
                maxLength={80}
                defaultValue={editing === 'new' ? '' : editing.displayName}
                placeholder="成员姓名或团队名称"
              />
            </label>
            <ErrorBox error={mutation.error} />
            <div className="form-actions">
              <button type="button" onClick={() => setEditing(null)}>
                取消
              </button>
              <button className="primary" disabled={mutation.busy}>
                {mutation.busy ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleting && (
        <Modal title="确认删除归属人" onClose={() => setDeleting(null)}>
          <p>
            确定删除「{deleting.displayName}」？其名下的 Key 会变为未指定归属人，Key 本身和预算不受影响
            {(pools.data ?? []).some((p) => p.ownerId === deleting.id) &&
              '；他的额度池会一并删除，池里的 Key 恢复各自原来的独立预算'}
            。
          </p>
          <ErrorBox error={mutation.error} />
          <div className="form-actions">
            <button onClick={() => setDeleting(null)}>取消</button>
            <button
              className="danger-button"
              disabled={mutation.busy}
              onClick={() =>
                void mutation.run(async () => {
                  await api(`/admin/users/${deleting.id}`, 'DELETE');
                  notify('归属人已删除');
                  setDeleting(null);
                  await resource.reload();
                  reloadPools();
                })
              }
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
function PoolEditor({
  owner,
  value,
  keys,
  pools,
  onClose,
  onSaved,
}: {
  owner: User;
  value: QuotaPool | null;
  keys: ApiKey[];
  pools: QuotaPool[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useApp();
  const mutation = useMutation();
  const owned = keys.filter((k) => k.ownerId === owner.id);
  const [currency, setCurrency] = useState<string>(value?.currency ?? owned[0]?.currency ?? 'CNY');
  const [selected, setSelected] = useState<Set<string>>(new Set(value?.keys.map((k) => k.id) ?? []));
  // A new pool starts from what its keys had: their own budgets added up, until the admin types one.
  const [typed, setTyped] = useState(!!value);
  const form = useRef<HTMLFormElement>(null);
  const [history, setHistory] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const candidates = owned.filter((k) => k.currency === currency);
  const suggest = (ids: Set<string>, inCurrency = currency) => {
    if (typed || !form.current) return;
    const total = owned
      .filter((k) => k.currency === inCurrency && ids.has(k.id))
      .reduce((n, k) => n + k.ownBudget, 0);
    (form.current.elements.namedItem('budget') as HTMLInputElement).value = String(
      Math.round(total * 10000) / 10000,
    );
  };
  const currencies = [...new Set(['CNY', 'USD', ...owned.map((k) => k.currency)])];
  // Keys joining an existing pool bring their whole spending; their own budgets can come along.
  const [merged, setMerged] = useState<Set<string>>(new Set());
  const added = value
    ? candidates.filter((k) => selected.has(k.id) && !value.keys.some((m) => m.id === k.id))
    : [];
  const pending = added.filter((k) => !merged.has(k.id) && k.ownBudget > 0);
  const sum = (keys: ApiKey[], pick: (k: ApiKey) => number) =>
    Math.round(keys.reduce((n, k) => n + pick(k), 0) * 10000) / 10000;
  const field = (name: string) => form.current?.elements.namedItem(name) as HTMLInputElement | null;
  const addToBudget = (delta: number) => {
    const input = field('budget');
    if (input) input.value = String(Math.max(0, Math.round((Number(input.value) + delta) * 10000) / 10000));
  };
  function mergeBudgets() {
    addToBudget(sum(pending, (k) => k.ownBudget));
    setMerged(new Set([...merged, ...pending.map((k) => k.id)]));
    const note = field('budgetNote');
    if (note && !note.value.trim())
      note.value = `${pending.map((k) => `「${k.name}」`).join('')}加入，并入原有预算 ${money(
        sum(pending, (k) => k.ownBudget),
        currency,
      )}`;
  }
  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    suggest(next);
    // Unticking a key whose budget was merged takes that budget back out.
    if (!next.has(id) && merged.has(id)) {
      addToBudget(-(owned.find((k) => k.id === id)?.ownBudget ?? 0));
      const rest = new Set(merged);
      rest.delete(id);
      setMerged(rest);
    }
  }
  if (history && value)
    return (
      <BudgetHistory
        title={`额度池调整记录 · ${value.name}`}
        path={`/admin/pools/${value.id}/budget-history`}
        currency={value.currency}
        onClose={() => setHistory(false)}
      />
    );
  return (
    <Modal
      title={value ? `编辑额度池 · ${owner.displayName}` : `新建额度池 · ${owner.displayName}`}
      onClose={onClose}
    >
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const body = {
            ownerId: owner.id,
            name: String(f.get('name')),
            currency,
            budget: Number(f.get('budget')),
            alertThreshold: Number(f.get('alertThreshold')),
            keyIds: candidates.filter((k) => selected.has(k.id)).map((k) => k.id),
            budgetNote: String(f.get('budgetNote') || '').trim() || undefined,
          };
          void mutation.run(async () => {
            await api(value ? `/admin/pools/${value.id}` : '/admin/pools', value ? 'PATCH' : 'POST', body);
            notify(value ? '额度池已更新' : '额度池已创建');
            onSaved();
          });
        }}
      >
        <div className="form-grid">
          <label>
            名称
            <input
              name="name"
              required
              maxLength={80}
              defaultValue={value?.name ?? ''}
              placeholder="例如：研发共享"
            />
          </label>
          <label>
            币种
            <Select
              value={currency}
              disabled={!!value?.keys.length}
              onChange={(c) => {
                setCurrency(c);
                suggest(selected, c);
              }}
              options={currencies.map((c) => ({ value: c, label: c }))}
            />
          </label>
        </div>
        <div className="form-grid">
          <label>
            池预算（{currency}）
            <NumberInput
              name="budget"
              increment={10}
              min="0"
              max="1000000000"
              step="0.0001"
              required
              defaultValue={value?.budget ?? 0}
              // Typing or the stepper; setting .value in suggest() fires no event.
              onInput={() => setTyped(true)}
            />
          </label>
          <label>
            低余额告警阈值
            <NumberInput
              name="alertThreshold"
              increment={1}
              min="0"
              step="0.0001"
              required
              defaultValue={value?.alertThreshold ?? 10}
            />
          </label>
        </div>
        {value ? (
          <p className="muted small">
            已用 {money(value.used, value.currency)}（池内各 Key 从记账起始日以来的消费之和）
            {value.budget > 0 && ` · 剩余 ${money(value.remaining, value.currency)}`}
          </p>
        ) : (
          !typed && <p className="muted small">池预算默认是所选 Key 原有预算之和，可以改。</p>
        )}
        {value && <ForecastLine forecast={value.forecast} currency={value.currency} />}
        <div className="label-text">共用这个额度池的 Key</div>
        {candidates.length ? (
          <div className="pool-keys" role="group" aria-label="共用这个额度池的 Key">
            {candidates.map((k) => {
              const elsewhere =
                k.pool && k.pool.id !== value?.id ? pools.find((p) => p.id === k.pool!.id) : null;
              return (
                <label className="checkbox" key={k.id}>
                  <input type="checkbox" checked={selected.has(k.id)} onChange={() => toggle(k.id)} />
                  <span>
                    {k.name} <small className="muted">{k.maskedKey}</small>
                    <small className="muted">
                      本 Key 已用 {money(k.keyUsed, k.currency)}
                      {elsewhere
                        ? ` · 在「${elsewhere.name}」池${selected.has(k.id) ? '，保存后移到这里' : ''}`
                        : ''}
                      {(!k.pool || k.pool.id !== value?.id) &&
                        ` · 原有预算 ${money(k.ownBudget, k.currency)}`}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
        ) : (
          <p className="muted small">
            {owner.displayName} 名下还没有 {currency} 的 Key。先在「Key 与预算」里为 Key 指定归属人。
          </p>
        )}
        {added.length > 0 && (
          <div className="pool-join">
            <p>
              新加入 {added.length} 个 Key，它们已用的{' '}
              {money(
                sum(added, (k) => k.keyUsed),
                currency,
              )}{' '}
              会计入池已用，池预算不会自动增加。
              {merged.size > 0 &&
                ` 已把 ${money(
                  sum(
                    added.filter((k) => merged.has(k.id)),
                    (k) => k.ownBudget,
                  ),
                  currency,
                )} 加进池预算。`}
            </p>
            {pending.length > 0 && (
              <button type="button" onClick={mergeBudgets}>
                池预算加上它们原有的预算{' '}
                {money(
                  sum(pending, (k) => k.ownBudget),
                  currency,
                )}
              </button>
            )}
          </div>
        )}
        <p className="muted small">
          池里的 Key 共用池的预算和低余额阈值，自己的预算暂不生效；移出额度池或删除额度池后恢复。
        </p>
        <label>
          调整说明 <small>（选填，预算或阈值有变化时记入调整记录）</small>
          <input name="budgetNote" maxLength={200} autoComplete="off" />
        </label>
        <ErrorBox error={mutation.error} />
        {confirmDelete && value ? (
          <div className="confirm-inline">
            <p>
              删除额度池「{value.name}」？池里的 {value.keys.length} 个 Key 会恢复各自原来的独立预算。
            </p>
            <div className="form-actions">
              <button type="button" onClick={() => setConfirmDelete(false)}>
                取消
              </button>
              <button
                type="button"
                className="danger-button"
                disabled={mutation.busy}
                onClick={() =>
                  void mutation.run(async () => {
                    await api(`/admin/pools/${value.id}`, 'DELETE');
                    notify('额度池已删除');
                    onSaved();
                  })
                }
              >
                确认删除
              </button>
            </div>
          </div>
        ) : (
          <div className="form-actions">
            {value && (
              <>
                <button type="button" className="danger-text" onClick={() => setConfirmDelete(true)}>
                  <Trash2 size={15} /> 删除额度池
                </button>
                <button type="button" onClick={() => setHistory(true)}>
                  <History size={15} /> 调整记录
                </button>
              </>
            )}
            <span className="spacer" />
            <button type="button" onClick={onClose}>
              取消
            </button>
            <button className="primary" disabled={mutation.busy}>
              {mutation.busy ? '保存中…' : '保存'}
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}
