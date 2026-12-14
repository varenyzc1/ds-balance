/** Key 与预算: register keys, assign budgets, owners and alert thresholds. */
import { useState } from 'react';
import type { FormEvent } from 'react';
import { History, KeyRound, Pencil, Plus, Search, ShieldCheck, Trash2, Users } from 'lucide-react';
import type { Account, ApiKey, BudgetChange, OfficialKey, QuotaPool, User } from '@ds-balance/shared';
import { api, dateTime, money, number } from '../api';
import { Empty, ErrorBox, Loading, Modal, useApp } from '../ui';
import { Combobox, Select } from '../select';
import { ForecastLine, Progress } from '../widgets';
import { useResource, PageHeader, Retry, Status, useMutation } from './common';
import { keyFingerprint, officialKeyMask } from '@ds-balance/shared';
import { NumberInput } from '../pickers';
/** The pool picker's last option: create a pool for this key on save. */
const NEW_POOL = '__new__';
const fullKeyFields = (raw: string) => {
  const key = raw.trim();
  return key ? { apiKeyHash: keyFingerprint(key), apiKeyMask: officialKeyMask(key) } : {};
};
function PortalStatus({ status }: { status: ApiKey['portalStatus'] }) {
  if (status === 'linked') return <Status ok text="可查询" />;
  if (status === 'auto')
    return (
      <span title="成员首次在用户端填写完整 Key 时，会向 DeepSeek 验证后自动绑定">
        <Status ok text="待首次验证" />
      </span>
    );
  return (
    <span title="官方未提供可用于匹配的掩码，请编辑该 Key 并填写完整 API Key">
      <Status ok={false} text="需填写完整 Key" />
    </span>
  );
}
export function KeysPage() {
  const { notify } = useApp();
  const resource = useResource<ApiKey[]>('/admin/keys');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<ApiKey | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ApiKey | null>(null);
  const [history, setHistory] = useState<ApiKey | null>(null);
  const mutation = useMutation();
  const keys =
    resource.data?.filter((k) =>
      `${k.name} ${k.ownerName || ''} ${k.accountName}`.toLowerCase().includes(search.toLowerCase()),
    ) ?? [];
  return (
    <>
      <PageHeader
        title="Key 与预算"
        subtitle="将官方 Key 纳入管理，为每位成员分配清晰的预算。成员在用户端填写自己的 Key 即可查看用量。"
      >
        <button className="primary" onClick={() => setEditing('new')}>
          <Plus size={17} />
          登记 API Key
        </button>
      </PageHeader>
      <Retry error={resource.error} reload={resource.reload} />
      <div className="accounting-note">
        <ShieldCheck size={18} />
        <span>
          个人剩余 = 分配额度 − 账号记账起始日以来的账本消费；加入额度池的 Key 共用池的额度，剩余 = 池预算 −
          池内各 Key
          消费之和。此额度用于记账，不代表官方钱包余额，也不限制官方调用。官方用量可能延迟同步，监控开关仅控制监控与告警。
        </span>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <h2>
            全部密钥 <span className="count">{resource.data?.length ?? 0}</span>
          </h2>
          <div className="search">
            <Search size={16} />
            <input
              aria-label="搜索密钥"
              placeholder="搜索名称、账号或成员"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        {resource.loading && !resource.data ? (
          <Loading />
        ) : keys.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Key 名称</th>
                  <th>归属人</th>
                  <th>用户端</th>
                  <th>预算使用</th>
                  <th>剩余预算</th>
                  <th>监控状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td>
                      <div className="table-name">
                        <span className="key-icon">
                          <KeyRound size={18} />
                        </span>
                        <div>
                          <strong>{k.name}</strong>
                          <small>{k.maskedKey}</small>
                          <small>{k.accountName}</small>
                          <small>最近同步：{dateTime(k.lastSyncAt)}</small>
                        </div>
                      </div>
                    </td>
                    <td>{k.ownerName || <span className="muted">未指定</span>}</td>
                    <td>
                      <PortalStatus status={k.portalStatus} />
                    </td>
                    <td className="budget-cell">
                      {k.pool && (
                        <span
                          className="pool-tag"
                          title={`与另外 ${k.pool.keyCount - 1} 个 Key 共用额度池「${k.pool.name}」`}
                        >
                          <Users size={12} aria-hidden="true" />
                          <span>共享 · {k.pool.name}</span>
                        </span>
                      )}
                      <strong>
                        {money(k.used, k.currency)}{' '}
                        <span className="muted">
                          / {k.budget > 0 ? money(k.budget, k.currency) : '未分配预算'}
                        </span>
                      </strong>
                      <Progress used={k.used} budget={k.budget} />
                      {k.pool && (
                        <small className="muted block">本 Key 已用 {money(k.keyUsed, k.currency)}</small>
                      )}
                      {k.budget > 0 && (
                        <small className="muted block">
                          {k.pool ? '池低余额阈值' : '低余额阈值'} {money(k.alertThreshold, k.currency)}
                        </small>
                      )}
                    </td>
                    <td>
                      {k.budget > 0 ? (
                        <>
                          <strong className={k.remaining <= k.alertThreshold ? 'warning-text' : ''}>
                            {money(k.remaining, k.currency)}
                          </strong>
                          <ForecastLine forecast={k.forecast} currency={k.currency} />
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>
                      <Status ok={k.enabled} text={k.enabled ? '监控中' : '已暂停监控'} />
                    </td>
                    <td>
                      <div className="actions">
                        <button
                          className="icon-button"
                          aria-label={`${k.name} 的预算调整记录`}
                          title="预算调整记录"
                          onClick={() => setHistory(k)}
                        >
                          <History size={16} />
                        </button>
                        <button
                          className="icon-button"
                          aria-label={`编辑 ${k.name}`}
                          onClick={() => setEditing(k)}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          className="icon-button danger-text"
                          aria-label={`删除 ${k.name}`}
                          onClick={() => setDeleting(k)}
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
          <Empty
            title={search ? '没有匹配的 Key' : '还没有 API Key'}
            text="先接入官方账号，同步后 Key 会自动导入；也可以手动登记 Key 并分配预算。"
          />
        )}
      </section>
      {editing && (
        <KeyEditor
          value={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void resource.reload();
          }}
        />
      )}
      {history && (
        <BudgetHistory
          title={`预算调整记录 · ${history.name}`}
          path={`/admin/keys/${history.id}/budget-history`}
          currency={history.currency}
          onClose={() => setHistory(null)}
        />
      )}
      {deleting && (
        <Modal title="确认删除 Key" onClose={() => setDeleting(null)}>
          <p>确定删除「{deleting.name}」的本地登记和预算分配？此操作无法撤销。</p>
          <ErrorBox error={mutation.error} />
          <div className="form-actions">
            <button onClick={() => setDeleting(null)}>取消</button>
            <button
              className="danger-button"
              disabled={mutation.busy}
              onClick={() =>
                void mutation.run(async () => {
                  await api(`/admin/keys/${deleting.id}`, 'DELETE');
                  notify('Key 已删除');
                  setDeleting(null);
                  await resource.reload();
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
function KeyEditor({
  value,
  onClose,
  onSaved,
}: {
  value: ApiKey | 'new';
  onClose: () => void;
  onSaved: () => void;
}) {
  const accounts = useResource<Account[]>('/admin/accounts');
  const users = useResource<User[]>('/admin/users');
  const pools = useResource<QuotaPool[]>('/admin/pools');
  const [accountId, setAccountId] = useState(value === 'new' ? '' : value.accountId);
  const [ownerId, setOwnerId] = useState(value === 'new' ? '' : value.ownerId || '');
  const [mode, setMode] = useState<'own' | 'pool'>(value !== 'new' && value.pool ? 'pool' : 'own');
  const [poolId, setPoolId] = useState(value !== 'new' && value.pool ? value.pool.id : '');
  const [official, setOfficial] = useState<OfficialKey[]>([]);
  const [officialError, setOfficialError] = useState('');
  const [fetching, setFetching] = useState(false);
  const mutation = useMutation();
  const { notify } = useApp();
  const editing = value !== 'new';
  const currency = accounts.data?.find((a) => a.id === accountId)?.currency;
  // Pools this key can draw on: its owner's, in its account's currency.
  const choices = (pools.data ?? []).filter((p) => p.ownerId === ownerId && p.currency === currency);
  const newPool = poolId === NEW_POOL;
  // Moving an existing key into an existing pool: its whole spending joins the pool's.
  const joining =
    editing && mode === 'pool' && !newPool
      ? choices.find((p) => p.id === poolId && p.id !== value.pool?.id)
      : undefined;
  const [mergeBudget, setMergeBudget] = useState(true);
  async function fetchKeys() {
    setFetching(true);
    setOfficialError('');
    try {
      setOfficial(await api<OfficialKey[]>(`/admin/accounts/${accountId}/official-keys`));
    } catch (e) {
      setOfficialError((e as Error).message);
    } finally {
      setFetching(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pooled = mode === 'pool' && !!ownerId;
    const body = {
      accountId,
      name: String(f.get('name')),
      officialKeyName: String(f.get('officialKeyName')),
      // The full key stays in this browser: only its fingerprint and official mask are sent.
      ...fullKeyFields(String(f.get('apiKey') || '')),
      ownerId: ownerId || null,
      // In a pool the key's own budget rests unchanged, ready for when it leaves.
      budget: pooled ? (editing ? value.ownBudget : 100) : Number(f.get('budget')),
      alertThreshold: pooled ? (editing ? value.ownAlertThreshold : 10) : Number(f.get('alertThreshold')),
      enabled: f.get('enabled') === 'on',
      budgetNote: pooled ? undefined : String(f.get('budgetNote') || '').trim() || undefined,
    };
    await mutation.run(async () => {
      let pool: string | null = pooled ? poolId : null;
      if (pooled && newPool) {
        const created = await api<QuotaPool>('/admin/pools', 'POST', {
          ownerId,
          name: String(f.get('poolName')),
          currency,
          budget: Number(f.get('poolBudget')),
          alertThreshold: Number(f.get('poolThreshold')),
          keyIds: [],
        });
        pool = created.id;
      }
      try {
        await api(editing ? `/admin/keys/${value.id}` : '/admin/keys', editing ? 'PATCH' : 'POST', {
          ...body,
          poolId: pool,
          ...(joining && mergeBudget ? { addBudgetToPool: true } : {}),
        });
      } catch (error) {
        // Do not leave an empty pool behind when the key could not be saved into it.
        if (newPool && pool) await api(`/admin/pools/${pool}`, 'DELETE').catch(() => undefined);
        throw error;
      }
      notify(editing ? 'Key 已更新' : 'Key 已登记');
      onSaved();
    });
  }
  return (
    <Modal title={editing ? '编辑 Key 与预算' : '登记 API Key'} onClose={onClose}>
      <Retry
        error={accounts.error || users.error || pools.error}
        reload={() => {
          void accounts.reload();
          void users.reload();
          void pools.reload();
        }}
      />
      <form onSubmit={submit}>
        <label>
          所属官方账号
          <Select
            required
            value={accountId}
            placeholder="请选择账号"
            onChange={(id) => {
              setAccountId(id);
              setOfficial([]);
            }}
            options={(accounts.data ?? []).map((a) => ({
              value: a.id,
              label: `${a.name} · ${a.currency}`,
            }))}
          />
        </label>
        <label>
          显示名称
          <input
            name="name"
            required
            defaultValue={editing ? value.name : ''}
            placeholder="例如：研发团队 / 生产环境"
            maxLength={100}
          />
        </label>
        <div className="row-between">
          <label className="label-text" htmlFor="official-key-name">
            官方 Key 名称
          </label>
          <button
            type="button"
            className="text-button"
            disabled={!accountId || fetching}
            onClick={() => void fetchKeys()}
          >
            {fetching ? '读取中…' : '读取官方 Key 列表'}
          </button>
        </div>
        <Combobox
          id="official-key-name"
          name="officialKeyName"
          required
          defaultValue={editing ? value.officialKeyName : ''}
          placeholder="与官方平台上的名称保持一致"
          options={official.map((k) => ({ value: k.name, label: k.name, hint: k.maskedKey }))}
          openSignal={official.length ? official : undefined}
        />
        <ErrorBox error={officialError} />
        <label>
          完整 API Key{' '}
          <small>
            （{editing ? '留空保留；' : '选填；'}可不填，用户在用户端首次查询时会向 DeepSeek
            验证后自动绑定；仅保存指纹）
          </small>
          <input type="password" name="apiKey" autoComplete="off" placeholder="sk-…" />
        </label>
        <label>
          归属人 <small>（选填，仅用于标注和告警里显示是谁的 Key）</small>
          <Select
            name="ownerId"
            value={ownerId}
            onChange={(id) => {
              setOwnerId(id);
              setPoolId('');
              if (!id) setMode('own');
            }}
            options={[
              { value: '', label: '不指定' },
              ...(users.data ?? [])
                .filter((u) => u.role !== 'admin')
                .map((u) => ({ value: u.id, label: u.displayName })),
            ]}
          />
        </label>
        <div className="label-text">额度来源</div>
        <div className="segmented budget-mode" role="tablist" aria-label="额度来源">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'own'}
            className={mode === 'own' ? 'selected' : ''}
            onClick={() => setMode('own')}
          >
            独立预算
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'pool'}
            className={mode === 'pool' ? 'selected' : ''}
            disabled={!ownerId}
            title={ownerId ? undefined : '先选择归属人：额度池属于归属人'}
            onClick={() => setMode('pool')}
          >
            使用额度池
          </button>
        </div>
        {mode === 'pool' && ownerId ? (
          <>
            <label>
              额度池 <small>（与同一归属人、同币种的其他 Key 共用预算和低余额阈值）</small>
              <Select
                required
                value={poolId}
                placeholder={currency ? '请选择额度池' : '先选择所属官方账号'}
                disabled={!currency}
                onChange={setPoolId}
                options={[
                  ...choices.map((p) => ({
                    value: p.id,
                    label: `${p.name} · 剩余 ${money(p.remaining, p.currency)} / ${money(p.budget, p.currency)}`,
                  })),
                  { value: NEW_POOL, label: '+ 新建额度池' },
                ]}
              />
            </label>
            {newPool && (
              <div className="form-grid">
                <label>
                  额度池名称
                  <input name="poolName" required maxLength={80} placeholder="例如：研发共享" />
                </label>
                <label>
                  池预算（{currency}）
                  <NumberInput
                    name="poolBudget"
                    increment={10}
                    min="0"
                    max="1000000000"
                    step="0.0001"
                    required
                    defaultValue={editing ? value.ownBudget : 100}
                  />
                </label>
                <label>
                  池低余额阈值
                  <NumberInput
                    name="poolThreshold"
                    increment={1}
                    min="0"
                    step="0.0001"
                    required
                    defaultValue={editing ? value.ownAlertThreshold : 10}
                  />
                </label>
              </div>
            )}
            {joining && editing && (
              <div className="pool-join">
                <p>
                  加入后，本 Key 的已用 {money(value.keyUsed, value.currency)} 会计入池已用，池剩余{' '}
                  {money(joining.remaining, joining.currency)} →{' '}
                  {money(
                    joining.remaining - value.keyUsed + (mergeBudget ? value.ownBudget : 0),
                    joining.currency,
                  )}
                  。
                </p>
                {value.ownBudget > 0 && (
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={mergeBudget}
                      onChange={(e) => setMergeBudget(e.currentTarget.checked)}
                    />
                    把本 Key 原有的预算 {money(value.ownBudget, value.currency)} 并入池预算（
                    {money(joining.budget, joining.currency)} →{' '}
                    {money(joining.budget + value.ownBudget, joining.currency)}）
                  </label>
                )}
              </div>
            )}
            {editing && (
              <small className="muted pool-rest">
                这个 Key 自己的预算 {money(value.ownBudget, value.currency)} 暂不生效，切回独立预算后恢复。
              </small>
            )}
          </>
        ) : (
          <>
            <div className="form-grid">
              <label>
                预算（{currency || '账号币种'}）
                <NumberInput
                  name="budget"
                  increment={10}
                  min="0"
                  max="1000000000"
                  step="0.0001"
                  required
                  defaultValue={editing ? value.ownBudget : 100}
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
                  defaultValue={editing ? value.ownAlertThreshold : 10}
                />
              </label>
            </div>
            <label>
              调整说明 <small>（选填，预算或阈值有变化时记入调整记录，例如「12 月追加 50 元」）</small>
              <input name="budgetNote" maxLength={200} autoComplete="off" />
            </label>
          </>
        )}
        <label className="checkbox">
          <input type="checkbox" name="enabled" defaultChecked={editing ? value.enabled : true} />
          启用该 Key 的监控与告警（不影响官方 Key 可用性）
        </label>
        <ErrorBox error={mutation.error} />
        <div className="form-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button
            className="primary"
            disabled={mutation.busy || !accounts.data || !users.data || !pools.data}
          >
            {mutation.busy ? '保存中…' : '保存 Key'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
/** A key's or a pool's budget changes, with keys joining and leaving pools. */
export function BudgetHistory({
  title,
  path,
  currency,
  onClose,
}: {
  title: string;
  path: string;
  currency: string;
  onClose: () => void;
}) {
  const history = useResource<BudgetChange[]>(path);
  const amount = (value: number | null) => (value === null ? '—' : money(value, currency));
  const pool = path.startsWith('/admin/pools/');
  return (
    <Modal title={title} onClose={onClose}>
      <Retry error={history.error} reload={history.reload} />
      {history.loading && !history.data ? (
        <Loading />
      ) : history.data?.length ? (
        <ol className="budget-history">
          {history.data.map((change) => (
            <li key={change.id}>
              <div className="row-between">
                <strong>
                  {change.membership
                    ? pool
                      ? `「${change.membership.keyName}」${change.membership.action === 'join' ? '加入' : '移出'}额度池`
                      : `${change.membership.action === 'join' ? '加入' : '移出'}额度池「${change.membership.poolName}」`
                    : change.oldBudget === null
                      ? `${pool ? '创建' : '登记'}，预算 ${amount(change.newBudget)}`
                      : change.oldBudget === change.newBudget
                        ? `预算不变 ${amount(change.newBudget)}`
                        : `预算 ${amount(change.oldBudget)} → ${amount(change.newBudget)}`}
                </strong>
                <span className="muted small">{dateTime(change.createdAt)}</span>
              </div>
              <div className="muted small">
                {change.membership
                  ? `池预算 ${amount(change.newBudget)} · 低余额阈值 ${amount(change.newThreshold)} · `
                  : change.oldThreshold !== null && change.oldThreshold !== change.newThreshold
                    ? `低余额阈值 ${amount(change.oldThreshold)} → ${amount(change.newThreshold)} · `
                    : `低余额阈值 ${amount(change.newThreshold)} · `}
                操作人 {change.actor}
              </div>
              {change.note && <p className="budget-history-note">{change.note}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <Empty
          title="还没有调整记录"
          text={
            pool
              ? '修改池预算、阈值或成员后会记录在这里。'
              : '从这个版本开始，登记 Key 和修改预算或阈值都会记录在这里。'
          }
        />
      )}
      <div className="form-actions">
        <button onClick={onClose}>关闭</button>
      </div>
    </Modal>
  );
}
