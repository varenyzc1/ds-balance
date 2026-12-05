import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ArrowUpRight,
  Bell,
  ChevronDown,
  CreditCard,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  Account,
  ApiKey,
  AppSettings,
  AuditEntry,
  FeishuChat,
  Dashboard,
  NotificationLog,
  NotificationSettings,
  OfficialKey,
  OfficialUsageResponse,
  SyncResult,
  UsageResponse,
  User,
} from '@ds-balance/shared';
import { api, dateTime, money, number } from './api';
import { Empty, ErrorBox, Loading, Modal, useApp } from './ui';
import { Combobox, Select } from './select';
import { FilterMenu, Progress, UsageFigure } from './widgets';
import {
  CostChart,
  DateRangePicker,
  ModelUsageSection,
  presetRange,
  rangeLabel,
  type CostGroup,
  type DateRange,
} from './usage';
function useResource<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api<T>(path));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload };
}
function PageHeader({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
function Retry({ error, reload }: { error: string; reload: () => unknown }) {
  return error ? (
    <div className="retry">
      <ErrorBox error={error} />
      <button onClick={() => reload()}>重试</button>
    </div>
  ) : null;
}
function Status({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span className={`status ${ok ? 'ok' : 'bad'}`}>
      <i />
      {text}
    </span>
  );
}
function useMutation() {
  const { notify } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}
const todayShanghai = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const earliestTracking = () => {
  const date = new Date(`${todayShanghai()}T00:00:00+08:00`);
  date.setUTCDate(date.getUTCDate() - 365);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
};
export function DashboardPage() {
  const { session, notify } = useApp();
  const admin = session.user.role === 'admin';
  // Same default as the official usage page: this month.
  const [range, setRange] = useState<DateRange>(() => presetRange('thisMonth'));
  const [group, setGroup] = useState<CostGroup>('apiKey');
  const [keyId, setKeyId] = useState('');
  const [currency, setCurrency] = useState('');
  const resource = useResource<Dashboard>('/dashboard');
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [usageError, setUsageError] = useState('');
  const [usageLoading, setUsageLoading] = useState(false);
  const mutation = useMutation();
  const data = resource.data;
  const currencies = useMemo(
    () =>
      [
        ...new Set([
          ...(data?.keys.map((k) => k.currency) ?? []),
          ...(data?.accounts.map((a) => a.currency) ?? []),
          ...(data?.usage.byCurrency.map((c) => c.currency) ?? []),
        ]),
      ].sort(),
    [data],
  );
  const activeCurrency = currencies.includes(currency) ? currency : currencies[0] || 'CNY';
  const keys = data?.keys.filter((k) => k.currency === activeCurrency) ?? [];
  const selected = keys.some((k) => k.id === keyId) ? keyId : '';
  useEffect(() => {
    if (!data) return;
    let active = true;
    setUsageLoading(true);
    setUsageError('');
    setUsage(null);
    const query = new URLSearchParams({ from: range.from, to: range.to, currency: activeCurrency });
    if (selected) query.set('keyId', selected);
    // The server aggregates only the selected currency; never render MIXED totals as money.
    api<UsageResponse>(`/usage?${query}`)
      .then((result) => {
        if (!active) return;
        if (
          result.currency === 'MIXED' ||
          result.currency !== activeCurrency ||
          result.byCurrency.some((group) => group.currency !== activeCurrency) ||
          result.byKey.some((key) => key.currency !== activeCurrency)
        ) {
          throw new Error('消费数据币种与筛选不一致，已暂停金额展示。请重试或选择单个 Key 查看趋势。');
        }
        setUsage(result);
      })
      .catch((e) => {
        if (active) setUsageError((e as Error).message);
      })
      .finally(() => {
        if (active) setUsageLoading(false);
      });
    return () => {
      active = false;
    };
  }, [data, range, selected, activeCurrency]);
  const filtered = selected !== '' || range.preset !== 'thisMonth';
  const firstUsageDate = data?.firstUsageDate ?? null;
  useEffect(() => {
    if (range.preset !== 'all') return;
    const next = presetRange('all', undefined, firstUsageDate);
    if (next.from !== range.from || next.to !== range.to) setRange(next);
  }, [firstUsageDate, range]);
  const scoped = selected ? keys.filter((k) => k.id === selected) : keys;
  const budget = scoped.reduce((sum, k) => sum + k.budget, 0);
  const remaining = scoped.reduce((sum, k) => sum + k.remaining, 0);
  const officialAccounts = (data?.accounts ?? []).filter((a) => a.currency === activeCurrency);
  const sumOf = (pick: (a: Account) => number | null) =>
    officialAccounts.reduce((sum, a) => sum + (pick(a) ?? 0), 0);
  const officialBalance = sumOf((a) => a.balance);
  const officialToppedUp = sumOf((a) => a.toppedUpBalance);
  const officialGranted = sumOf((a) => a.grantedBalance);
  const officialSynced = officialAccounts.some((a) => a.balance != null);
  // Admins see the official wallet (all accounts in this currency); members only see their internal budget.
  const showOfficialBalance = officialAccounts.length > 0;
  async function sync() {
    await mutation.run(async () => {
      const result = await api<SyncResult[]>('/admin/sync', 'POST');
      notify(
        `同步完成：${result.filter((r) => r.ok).length}/${result.length} 个账号成功${result.some((r) => !r.ok) ? '，请查看官方账号错误信息' : ''}`,
        result.some((r) => !r.ok),
      );
      await resource.reload();
    });
  }
  return (
    <>
      <header className="usage-head">
        <div>
          <h1>用量信息</h1>
          <p>所有日期均按 GMT+8 时间显示，数据可能有同步延迟。个人剩余是内部预算，不是官方钱包余额。</p>
        </div>
      </header>
      <Retry error={resource.error} reload={resource.reload} />
      {data?.accounts
        .filter((account) => account.syncStatus === 'error')
        .map((account) => (
          <ErrorBox
            key={account.id}
            error={`官方账号「${account.name}」同步失败：${account.syncError || '请检查账号 Token 与官方接口状态'}。当前余额与消费可能尚未更新。`}
          />
        ))}
      {resource.loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <section className="usage-hero">
              <article className="usage-card">
                <div className="usage-card-label">
                  {showOfficialBalance ? (
                    <>
                      官方账号余额
                      <span className="usage-note">
                        {officialAccounts.length > 1
                          ? `${officialAccounts.length} 个账号合计`
                          : `账号「${officialAccounts[0]!.name}」`}
                      </span>
                    </>
                  ) : (
                    <>
                      可用预算
                      <span className="usage-note">内部记账，不限制官方调用</span>
                    </>
                  )}
                </div>
                <div className="usage-card-main">
                  {showOfficialBalance ? (
                    officialSynced ? (
                      <UsageFigure value={officialBalance} currency={activeCurrency} />
                    ) : (
                      <strong className="usage-unassigned">待同步</strong>
                    )
                  ) : budget > 0 ? (
                    <UsageFigure value={remaining} currency={activeCurrency} />
                  ) : (
                    <strong className="usage-unassigned">未分配</strong>
                  )}
                </div>
                <p className="usage-sub">
                  {showOfficialBalance
                    ? `充值余额 ${money(officialToppedUp, activeCurrency)} · 赠送余额 ${money(officialGranted, activeCurrency)}${
                        budget > 0 ? ` · Key 预算剩余 ${money(remaining, activeCurrency)}` : ''
                      }`
                    : budget > 0
                      ? `预算总额 ${money(budget, activeCurrency)}`
                      : '管理员为你的 Key 分配预算后显示剩余'}
                </p>
              </article>
              <article className="usage-card">
                <div className="usage-card-label">累计消费</div>
                <div className="usage-card-main">
                  <UsageFigure
                    value={usage?.totals.cost ?? 0}
                    currency={activeCurrency}
                    loading={usageLoading}
                    failed={Boolean(usageError)}
                  />
                </div>
                <p className="usage-sub">
                  {rangeLabel(range)}（{range.from} ~ {range.to}）· 仅统计 {activeCurrency}
                </p>
              </article>
            </section>
            <div className="usage-toolbar">
              <DateRangePicker value={range} firstDate={data.firstUsageDate} onChange={setRange} />
              <FilterMenu
                label="币种"
                ariaLabel="选择币种"
                value={activeCurrency}
                options={(currencies.length ? currencies : ['CNY']).map((currency) => ({
                  value: currency,
                  label: currency,
                }))}
                onChange={(currency) => {
                  setCurrency(currency);
                  setKeyId('');
                }}
              />
              <FilterMenu
                label="API Key"
                ariaLabel="筛选 Key"
                value={selected}
                options={[
                  { value: '', label: '全部' },
                  ...keys.map((key) => ({ value: key.id, label: key.name })),
                ]}
                onChange={setKeyId}
              />
              {filtered && (
                <button
                  className="usage-clear"
                  onClick={() => {
                    setKeyId('');
                    setRange(presetRange('thisMonth'));
                  }}
                >
                  清除筛选条件
                </button>
              )}
              {admin && (
                <button className="black usage-sync" disabled={mutation.busy} onClick={() => void sync()}>
                  <RefreshCw size={15} className={mutation.busy ? 'spin' : ''} />
                  {mutation.busy ? '同步中…' : '同步'}
                </button>
              )}
            </div>
            <section className="usage-metrics">
              <article className="usage-card compact">
                <div className="usage-card-label">消费金额</div>
                <UsageFigure
                  value={usage?.totals.cost ?? 0}
                  currency={activeCurrency}
                  loading={usageLoading}
                  failed={Boolean(usageError)}
                />
              </article>
              <article className="usage-card compact">
                <div className="usage-card-label">API 请求次数</div>
                <UsageFigure
                  value={usage?.totals.requests ?? 0}
                  unit="次"
                  loading={usageLoading}
                  failed={Boolean(usageError)}
                />
              </article>
              <article className="usage-card compact">
                <div className="usage-card-label">Tokens</div>
                <UsageFigure
                  value={(usage?.totals.inputTokens ?? 0) + (usage?.totals.outputTokens ?? 0)}
                  loading={usageLoading}
                  failed={Boolean(usageError)}
                />
              </article>
            </section>
            <section className="usage-chart">
              <div className="usage-chart-head">
                <strong>
                  消费金额（{activeCurrency}）
                  {!usageLoading && !usageError ? ` ${money(usage?.totals.cost ?? 0, activeCurrency)}` : ''}
                </strong>
                <div className="segmented usage-segmented usage-group" role="tablist" aria-label="消费分组">
                  {(
                    [
                      ['model', '调用类型'],
                      ['apiKey', 'API Key'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      role="tab"
                      aria-selected={group === value}
                      className={group === value ? 'selected' : ''}
                      onClick={() => setGroup(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <ErrorBox error={usageError} />
              {usageLoading ? (
                <Loading />
              ) : usage?.series.length ? (
                <CostChart series={usage.series} currency={activeCurrency} group={group} />
              ) : (
                !usageError && (
                  <Empty
                    title="这个时间段还没有消费记录"
                    text="接入 Key 并完成数据同步后，即可查看每日趋势。"
                  />
                )
              )}
            </section>
            {!usageLoading && usage?.models && (
              <ModelUsageSection models={usage.models} currency={activeCurrency} />
            )}
            <div className="dashboard-bottom">
              <section className="panel usage-sheet">
                <div className="panel-heading">
                  <h2>Key 预算概览</h2>
                  <span className="muted small">
                    {activeCurrency} · {scoped.length} 个
                  </span>
                </div>
                {scoped.length ? (
                  scoped.map((k) => (
                    <div className="key-overview" key={k.id}>
                      <div className="row-between">
                        <strong>{k.name}</strong>
                        <span>
                          {k.budget > 0 ? (
                            <>
                              {money(k.remaining, k.currency)} <small>剩余</small>
                            </>
                          ) : (
                            <>
                              {money(k.used, k.currency)} <small>已用</small>
                            </>
                          )}
                        </span>
                      </div>
                      <Progress used={k.used} budget={k.budget} />
                      <div className="row-between muted small">
                        <span>{k.maskedKey}</span>
                        <span>
                          {k.budget > 0
                            ? `已用 ${money(k.used, k.currency)} / ${money(k.budget, k.currency)}`
                            : '未分配预算'}
                        </span>
                      </div>
                      <div className="muted small">
                        最近同步：{k.lastSyncAt ? dateTime(k.lastSyncAt) : '未同步'}
                        {!k.lastSyncAt && '，余额与消费待官方同步确认'}
                      </div>
                    </div>
                  ))
                ) : (
                  <Empty />
                )}
              </section>
              <section className="panel usage-sheet">
                <div className="panel-heading">
                  <h2>{admin ? '官方账号余额' : '使用说明'}</h2>
                  <ShieldCheck size={18} className="purple" />
                </div>
                {admin ? (
                  data.accounts
                    .filter((a) => a.currency === activeCurrency)
                    .map((a) => (
                      <div className="account-summary" key={a.id}>
                        <div className="account-icon">
                          <CreditCard size={19} />
                        </div>
                        <div>
                          <strong>{a.name}</strong>
                          <small>
                            {a.email || '官方账号'} · {dateTime(a.lastSyncAt)}
                          </small>
                        </div>
                        <b>{money(a.balance, a.currency)}</b>
                      </div>
                    ))
                ) : (
                  <div className="insight">
                    <span className="insight-icon">
                      <Wallet size={30} />
                    </span>
                    <h3>用清晰的预算，专注更好的创造</h3>
                    <p>当前按 {activeCurrency} 展示预算与消费。不同币种独立核算，可通过上方筛选切换。</p>
                    <p>
                      个人剩余 = 分配额度 −
                      记账起始日以来消费，仅作预算记账，不代表官方钱包余额，也不会硬性限制官方调用。
                    </p>
                  </div>
                )}
                {admin && !data.accounts.filter((a) => a.currency === activeCurrency).length && (
                  <Empty title="尚未接入该币种官方账号" />
                )}
                <div className="panel-note">最近同步：{dateTime(data.lastSyncAt)}</div>
              </section>
            </div>
          </>
        )
      )}
    </>
  );
}
export function KeysPage() {
  const { session, notify } = useApp();
  const admin = session.user.role === 'admin';
  const resource = useResource<ApiKey[]>(admin ? '/admin/keys' : '/keys');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<ApiKey | 'new' | null>(null);
  const [claim, setClaim] = useState(false);
  const [deleting, setDeleting] = useState<ApiKey | null>(null);
  const mutation = useMutation();
  const keys =
    resource.data?.filter((k) =>
      `${k.name} ${k.ownerName || ''} ${k.accountName}`.toLowerCase().includes(search.toLowerCase()),
    ) ?? [];
  return (
    <>
      <PageHeader
        title={admin ? 'Key 与预算' : '我的 API Keys'}
        subtitle={
          admin
            ? '将官方 Key 纳入管理，为每位成员分配清晰的预算。'
            : '查看已分配的密钥，或认领管理员预先登记的无主 Key。'
        }
      >
        <button className="primary" onClick={() => (admin ? setEditing('new') : setClaim(true))}>
          <Plus size={17} />
          {admin ? '登记 API Key' : '认领已有 Key'}
        </button>
      </PageHeader>
      <Retry error={resource.error} reload={resource.reload} />
      <div className="accounting-note">
        <ShieldCheck size={18} />
        <span>
          个人剩余 = 分配额度 −
          账号记账起始日以来的账本消费。此额度用于记账，不代表官方钱包余额，也不限制官方调用。官方用量可能延迟同步，监控开关仅控制监控与告警。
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
                  {admin && <th>归属成员</th>}
                  <th>预算使用</th>
                  <th>剩余预算</th>
                  <th>监控状态</th>
                  {admin && <th>操作</th>}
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
                    {admin && <td>{k.ownerName || <span className="pill">待认领</span>}</td>}
                    <td className="budget-cell">
                      <strong>
                        {money(k.used, k.currency)}{' '}
                        <span className="muted">
                          / {k.budget > 0 ? money(k.budget, k.currency) : '未分配预算'}
                        </span>
                      </strong>
                      <Progress used={k.used} budget={k.budget} />
                      {k.budget > 0 && (
                        <small className="muted">低余额阈值 {money(k.alertThreshold, k.currency)}</small>
                      )}
                    </td>
                    <td>
                      {k.budget > 0 ? (
                        <strong className={k.remaining <= k.alertThreshold ? 'warning-text' : ''}>
                          {money(k.remaining, k.currency)}
                        </strong>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>
                      <Status ok={k.enabled} text={k.enabled ? '监控中' : '已暂停监控'} />
                    </td>
                    {admin && (
                      <td>
                        <div className="actions">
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
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={search ? '没有匹配的 Key' : '还没有 API Key'}
            text={
              admin
                ? '先接入官方账号，再登记 Key 并分配给团队成员。'
                : '请联系管理员分配 Key，或使用原始 Key 进行认领。'
            }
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
      {claim && (
        <Modal title="认领已有 API Key" onClose={() => setClaim(false)}>
          <p className="muted">仅可认领管理员已登记且尚未分配的 Key。原始密钥仅用于校验。</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const apiKey = String(new FormData(e.currentTarget).get('apiKey'));
              void mutation.run(async () => {
                await api('/keys/claim', 'POST', { apiKey });
                notify('Key 认领成功');
                setClaim(false);
                await resource.reload();
              });
            }}
          >
            <label>
              完整 API Key
              <input type="password" name="apiKey" required autoComplete="off" placeholder="sk-…" />
            </label>
            <ErrorBox error={mutation.error} />
            <button className="primary" disabled={mutation.busy}>
              {mutation.busy ? '认领中…' : '确认认领'}
            </button>
          </form>
        </Modal>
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
  const [accountId, setAccountId] = useState(value === 'new' ? '' : value.accountId);
  const [official, setOfficial] = useState<OfficialKey[]>([]);
  const [officialError, setOfficialError] = useState('');
  const [fetching, setFetching] = useState(false);
  const mutation = useMutation();
  const { notify } = useApp();
  const editing = value !== 'new';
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
    const body = {
      accountId,
      name: String(f.get('name')),
      officialKeyName: String(f.get('officialKeyName')),
      apiKey: String(f.get('apiKey') || '') || undefined,
      ownerId: String(f.get('ownerId') || '') || null,
      budget: Number(f.get('budget')),
      alertThreshold: Number(f.get('alertThreshold')),
      enabled: f.get('enabled') === 'on',
    };
    await mutation.run(async () => {
      await api(editing ? `/admin/keys/${value.id}` : '/admin/keys', editing ? 'PATCH' : 'POST', body);
      notify(editing ? 'Key 已更新' : 'Key 已登记');
      onSaved();
    });
  }
  return (
    <Modal title={editing ? '编辑 Key 与预算' : '登记 API Key'} onClose={onClose}>
      <Retry
        error={accounts.error || users.error}
        reload={() => {
          void accounts.reload();
          void users.reload();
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
          分配成员
          <Select
            name="ownerId"
            defaultValue={editing ? value.ownerId || '' : ''}
            options={[
              { value: '', label: '不分配，允许用户认领' },
              ...(users.data ?? []).map((u) => ({
                value: u.id,
                label: `${u.displayName}（${u.username}）`,
              })),
            ]}
          />
        </label>
        <div className="form-grid">
          <label>
            预算（{accounts.data?.find((a) => a.id === accountId)?.currency || '账号币种'}）
            <input
              name="budget"
              type="number"
              min="0"
              max="1000000000"
              step="0.0001"
              required
              defaultValue={editing ? value.budget : 100}
            />
          </label>
          <label>
            低余额告警阈值
            <input
              name="alertThreshold"
              type="number"
              min="0"
              step="0.0001"
              required
              defaultValue={editing ? value.alertThreshold : 10}
            />
          </label>
        </div>
        <label className="checkbox">
          <input type="checkbox" name="enabled" defaultChecked={editing ? value.enabled : true} />
          启用该 Key 的监控与告警（不影响官方 Key 可用性）
        </label>
        <ErrorBox error={mutation.error} />
        <div className="form-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={mutation.busy || !accounts.data || !users.data}>
            {mutation.busy ? '保存中…' : '保存 Key'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function OfficialKeyUsagePanel({ account, refreshKey }: { account: Account; refreshKey: string | null }) {
  const [days, setDays] = useState(30);
  const resource = useResource<OfficialUsageResponse>(
    `/admin/accounts/${account.id}/official-usage?days=${days}${refreshKey ? `&t=${encodeURIComponent(refreshKey)}` : ''}`,
  );
  const data = resource.data;
  return (
    <section className="panel official-usage">
      <div className="panel-heading">
        <div>
          <h2>{account.name} · 官方 API Key 用量</h2>
          <small className="muted">
            实时读取官方用量页，无需登记 Key。官方只有账号级余额，不给单个 Key 设额度。
            {data && ` 统计区间 ${data.from} ~ ${data.to}（北京时间）。`}
          </small>
        </div>
        <div className="segmented usage-segmented">
          {[7, 30, 90].map((n) => (
            <button key={n} className={days === n ? 'selected' : ''} onClick={() => setDays(n)}>
              近 {n} 天
            </button>
          ))}
        </div>
      </div>
      <Retry error={resource.error} reload={resource.reload} />
      {resource.loading && !data ? (
        <Loading />
      ) : data ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Key 名称</th>
                <th>已用金额</th>
                <th>请求数</th>
                <th>输入 / 输出 tokens</th>
                <th>最近使用</th>
              </tr>
            </thead>
            <tbody>
              {data.keys.map((k) => (
                <tr key={k.id}>
                  <td>
                    <div className="table-name">
                      <span className="key-icon">
                        <KeyRound size={18} />
                      </span>
                      <div>
                        <strong>{k.name}</strong>
                        <small>{k.exists ? k.maskedKey : '官方已删除'}</small>
                        {k.registered && <small>已登记预算</small>}
                      </div>
                    </div>
                  </td>
                  <td>
                    <strong>{money(k.cost, data.currency)}</strong>
                    {data.totalCost > 0 && (
                      <small className="muted block">
                        占 {((k.cost / data.totalCost) * 100).toFixed(1)}%
                      </small>
                    )}
                  </td>
                  <td>{number(k.requests)}</td>
                  <td>
                    {number(k.inputTokens)} / {number(k.outputTokens)}
                    {k.cacheHitTokens > 0 && (
                      <small className="muted block">缓存命中 {number(k.cacheHitTokens)}</small>
                    )}
                  </td>
                  <td>
                    {k.lastUsedAt ? dateTime(k.lastUsedAt) : k.exists && k.requests === 0 ? '从未使用' : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>
                  <strong>合计（{data.keys.filter((k) => k.exists).length} 个 Key）</strong>
                </td>
                <td>
                  <strong>{money(data.totalCost, data.currency)}</strong>
                </td>
                <td>{number(data.keys.reduce((n, k) => n + k.requests, 0))}</td>
                <td colSpan={2} className="muted">
                  账号剩余余额 {money(account.balance, account.currency)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : null}
    </section>
  );
}
export function AccountsPage() {
  const resource = useResource<Account[]>('/admin/accounts');
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const [syncing, setSyncing] = useState('');
  const mutation = useMutation();
  const { notify } = useApp();
  async function sync(account: Account) {
    setSyncing(account.id);
    await mutation.run(async () => {
      const result = await api<SyncResult>(`/admin/accounts/${account.id}/sync`, 'POST');
      notify(result.message, !result.ok);
      await resource.reload();
    });
    setSyncing('');
  }
  return (
    <>
      <PageHeader title="官方账号" subtitle="统一接入多个 DeepSeek 官方账号，独立管理余额与同步状态。">
        <button className="primary" onClick={() => setEditing('new')}>
          <Plus size={17} />
          接入账号
        </button>
      </PageHeader>
      <Retry error={resource.error} reload={resource.reload} />
      {resource.loading && !resource.data ? (
        <Loading />
      ) : resource.data?.length ? (
        <>
          <div className="account-grid">
            {resource.data.map((a) => (
              <section className="panel official-account" key={a.id}>
                <div className="panel-heading">
                  <div className="table-name">
                    <span className="account-icon">
                      <CreditCard size={23} />
                    </span>
                    <div>
                      <h2>{a.name}</h2>
                      <small>{a.email || '未填写邮箱'}</small>
                    </div>
                  </div>
                  <span className="pill">{a.currency}</span>
                </div>
                <div className="official-balance">
                  <span>官方可用余额</span>
                  <strong>{money(a.balance, a.currency)}</strong>
                </div>
                <div className="balance-breakdown">
                  <div>
                    <small>赠送余额</small>
                    <b>{money(a.grantedBalance, a.currency)}</b>
                  </div>
                  <div>
                    <small>充值余额</small>
                    <b>{money(a.toppedUpBalance, a.currency)}</b>
                  </div>
                </div>
                <div className="account-meta">
                  <Status
                    ok={a.syncStatus === 'ok'}
                    text={
                      a.syncStatus === 'ok'
                        ? '同步正常'
                        : a.syncStatus === 'never'
                          ? '待首次同步'
                          : '同步异常'
                    }
                  />
                  <span className="small muted">{a.hasUserToken ? 'Token 已接入' : '未配置用户 Token'}</span>
                </div>
                <div className="account-meta small muted">
                  <span>记账起始日</span>
                  <span>{a.trackingFrom.slice(0, 10)}（北京时间）</span>
                </div>
                {a.syncError && <ErrorBox error={a.syncError} />}
                <div className="account-meta small muted">
                  <span>{a.maskedApiKey}</span>
                  <span>{dateTime(a.lastSyncAt)}</span>
                </div>
                <div className="account-buttons">
                  <button disabled={!!syncing || mutation.busy} onClick={() => void sync(a)}>
                    <RefreshCw size={15} className={syncing === a.id ? 'spin' : ''} />
                    {syncing === a.id ? '同步中…' : '同步'}
                  </button>
                  <button onClick={() => setEditing(a)}>
                    <Pencil size={15} />
                    编辑接入
                  </button>
                  <button
                    className="icon-button danger-text"
                    aria-label={`删除 ${a.name}`}
                    onClick={() => setDeleting(a)}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </section>
            ))}
          </div>
          {resource.data
            .filter((a) => a.hasUserToken)
            .map((a) => (
              <OfficialKeyUsagePanel key={a.id} account={a} refreshKey={a.lastSyncAt} />
            ))}
        </>
      ) : (
        <section className="panel">
          <Empty
            title="接入你的第一个官方账号"
            text="用 DeepSeek 官方登录取得 Token。Token 可以读取你创建的 API Key，并按这些 Key 查询用量。"
          />
        </section>
      )}
      {editing && (
        <AccountEditor
          value={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void resource.reload();
          }}
        />
      )}
      {deleting && (
        <Modal title="确认删除官方账号" onClose={() => setDeleting(null)}>
          <p>确定删除「{deleting.name}」？请先移除其下的所有 Key，否则服务器将拒绝删除。</p>
          <ErrorBox error={mutation.error} />
          <div className="form-actions">
            <button onClick={() => setDeleting(null)}>取消</button>
            <button
              className="danger-button"
              disabled={mutation.busy}
              onClick={() =>
                void mutation.run(async () => {
                  await api(`/admin/accounts/${deleting.id}`, 'DELETE');
                  notify('官方账号已删除');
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
type BrowserLoginState = {
  status: 'waiting' | 'success' | 'error' | 'cancelled';
  message: string;
  userToken?: string;
};
/** Opens a visible Chrome window on the server machine and waits for the admin to sign in there. */
function useBrowserLogin(onToken: (token: string) => void) {
  const [available, setAvailable] = useState<{ available: boolean; reason: string | null } | null>(null);
  const [session, setSession] = useState<{
    id: string;
    status: BrowserLoginState['status'];
    message: string;
  } | null>(null);
  const [error, setError] = useState('');
  const tokenRef = useRef(onToken);
  tokenRef.current = onToken;
  useEffect(() => {
    api<{ available: boolean; reason: string | null }>('/admin/accounts/browser-login')
      .then(setAvailable)
      .catch(() => setAvailable({ available: false, reason: '无法确认服务端是否支持浏览器登录' }));
  }, []);
  const id = session?.status === 'waiting' ? session.id : null;
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const next = await api<BrowserLoginState>(`/admin/accounts/browser-login/${id}`);
        if (stopped) return;
        if (next.userToken) tokenRef.current(next.userToken);
        setSession({ id, status: next.status, message: next.message });
        if (next.status === 'error' || next.status === 'cancelled') setError(next.message);
      } catch (e) {
        if (stopped) return;
        setSession(null);
        setError((e as Error).message);
      }
    }, 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [id]);
  // Close the window if the editor is closed while still waiting.
  useEffect(
    () => () => {
      if (id) void api(`/admin/accounts/browser-login/${id}`, 'DELETE').catch(() => undefined);
    },
    [id],
  );
  async function start() {
    setError('');
    try {
      const started = await api<{ id: string }>('/admin/accounts/browser-login', 'POST', {});
      setSession({ id: started.id, status: 'waiting', message: '请在弹出的浏览器窗口中登录 DeepSeek' });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function cancel() {
    if (id) await api(`/admin/accounts/browser-login/${id}`, 'DELETE').catch(() => undefined);
    setSession(null);
  }
  return { available, session, error, start, cancel, waiting: Boolean(id) };
}
function AccountEditor({
  value,
  onClose,
  onSaved,
}: {
  value: Account | 'new';
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = value !== 'new';
  const mutation = useMutation();
  const { notify } = useApp();
  const [token, setToken] = useState('');
  const [email, setEmail] = useState(editing ? value.email : '');
  const [password, setPassword] = useState('');
  const browser = useBrowserLogin((userToken) => {
    setToken(userToken);
    notify('已从浏览器取得官方 Token，确认其他信息后点击保存');
  });
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await mutation.run(async () => {
      let userToken = token || undefined;
      if (password) {
        if (!email.trim()) throw new Error('请先填写官方邮箱');
        const result = await api<{ userToken: string }>('/admin/accounts/login', 'POST', { email, password });
        userToken = result.userToken;
        setToken(result.userToken);
        setPassword('');
      }
      const apiKey = String(f.get('apiKey') || '') || undefined;
      if (!editing && !userToken && !apiKey)
        throw new Error('请先点击「弹出浏览器登录」取得 Token，或填写 sk- 开头的 API Key');
      await api(editing ? `/admin/accounts/${value.id}` : '/admin/accounts', editing ? 'PATCH' : 'POST', {
        name: String(f.get('name')),
        email,
        apiKey,
        userToken,
        currency: String(f.get('currency')),
        trackingFrom: String(f.get('trackingFrom')),
      });
      notify(password ? '官方登录成功，账号已保存' : '账号接入已保存');
      onSaved();
    });
  }
  return (
    <Modal title={editing ? '编辑官方账号' : '接入官方账号'} onClose={onClose}>
      <form onSubmit={submit}>
        <label>
          账号名称
          <input
            name="name"
            required
            maxLength={100}
            defaultValue={editing ? value.name : ''}
            placeholder="例如：团队主账号"
          />
        </label>
        <div className="form-grid">
          <label>
            官方邮箱
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              autoComplete="off"
            />
          </label>
          <label>
            币种
            <Select
              name="currency"
              defaultValue={editing ? value.currency : 'CNY'}
              options={[
                { value: 'CNY', label: 'CNY' },
                { value: 'USD', label: 'USD' },
              ]}
            />
          </label>
        </div>
        <div className="browser-login">
          <div className="browser-login__head">
            <strong>官方登录</strong>
            {browser.waiting ? (
              <button type="button" onClick={browser.cancel}>
                取消
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                onClick={browser.start}
                disabled={!browser.available?.available}
              >
                {token ? '重新弹出浏览器登录' : '弹出浏览器登录'}
              </button>
            )}
          </div>
          <p className="field-help">
            {browser.waiting
              ? '已在服务端电脑上打开 Chrome 窗口。请在窗口里登录 DeepSeek（验证码、MFA 都在官方页面完成），登录成功后窗口会自动关闭并填好 Token。'
              : browser.available && !browser.available.available
                ? browser.available.reason
                : '会在运行本服务的电脑上弹出一个无痕 Chrome 窗口，你在官方页面自己登录，系统只读取登录后的 Token，不经手密码。窗口关闭时不会退出登录，Token 保持有效。'}
          </p>
          {browser.session?.status === 'success' && (
            <p className="field-help ok">已取得 Token，点击「保存接入」生效。</p>
          )}
          {browser.error && <p className="field-help bad">{browser.error}</p>}
        </div>
        <label>
          登录 Token
          <textarea
            aria-label="用户 Token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
            rows={3}
            placeholder={
              editing
                ? '浏览器登录后自动填入；也可粘贴新 Token。留空保留现有值'
                : '浏览器登录后自动填入，也可手动粘贴 userToken'
            }
          />
        </label>
        <p className="field-help">
          手动获取：在浏览器登录 platform.deepseek.com，按 F12 打开控制台，输入
          localStorage.getItem("userToken")，把引号里的内容粘贴到上面。
        </p>
        <details className="password-login">
          <summary>其他方式：用官方密码直接登录（常被官方风控拒绝）</summary>
          <label>
            官方密码 {editing && <small>（留空则不重新登录）</small>}
            <input
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="密码不会保存"
            />
          </label>
          <p className="field-help">
            需要先填写上面的官方邮箱。官方会用浏览器设备指纹做风控，服务端直接提交密码通常会被判为「风险设备」，此时请改用浏览器登录。
          </p>
        </details>
        <label>
          记账起始日期（北京时间）
          <input
            name="trackingFrom"
            type="date"
            required
            min={earliestTracking()}
            max={todayShanghai()}
            defaultValue={editing ? value.trackingFrom.slice(0, 10) : todayShanghai()}
          />
        </label>
        <p className="field-help">
          默认从今天记账，最多回溯 365 天。Key 已用金额按该日起的账本消费计算；修改起始日期会影响预算剩余。
        </p>
        <label>
          官方 API Key {editing ? <small>（留空保留）</small> : <small>（可选）</small>}
          <input name="apiKey" type="password" autoComplete="off" placeholder="sk-… 不是登录密码" />
        </label>
        <p className="field-help">
          这个 Token 用来读取你创建的 API Key，并按这些 Key 查询用量和余额。密钥与 Token
          只发到你的服务端，不写入浏览器持久存储。
        </p>
        <ErrorBox error={mutation.error} />
        <div className="form-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={mutation.busy}>
            {mutation.busy ? '保存中…' : '保存接入'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function UsersPage() {
  const resource = useResource<User[]>('/admin/users');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [search, setSearch] = useState('');
  const users =
    resource.data?.filter((u) =>
      `${u.username} ${u.displayName}`.toLowerCase().includes(search.toLowerCase()),
    ) ?? [];
  return (
    <>
      <PageHeader title="用户管理" subtitle="为团队成员创建独立账号，再按需分配 Key 和预算。">
        <button className="primary" onClick={() => setEditing('new')}>
          <Plus size={17} />
          创建用户
        </button>
      </PageHeader>
      <Retry error={resource.error} reload={resource.reload} />
      <section className="panel">
        <div className="panel-heading">
          <h2>
            团队成员 <span className="count">{resource.data?.length ?? 0}</span>
          </h2>
          <div className="search">
            <Search size={16} />
            <input
              placeholder="搜索成员"
              aria-label="搜索成员"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        {resource.loading && !resource.data ? (
          <Loading />
        ) : users.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>成员</th>
                  <th>登录用户名</th>
                  <th>角色</th>
                  <th>创建时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="table-name">
                        <span className="avatar">{u.displayName.slice(0, 1)}</span>
                        <strong>{u.displayName}</strong>
                      </div>
                    </td>
                    <td>{u.username}</td>
                    <td>
                      <span className="pill">{u.role === 'admin' ? '管理员' : '普通成员'}</span>
                    </td>
                    <td>{dateTime(u.createdAt)}</td>
                    <td>
                      <button className="text-button" onClick={() => setEditing(u)}>
                        <Pencil size={15} />
                        编辑 / 重置密码
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="没有匹配的成员" />
        )}
      </section>
      {editing && (
        <UserEditor
          value={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void resource.reload();
          }}
        />
      )}
    </>
  );
}
function UserEditor({
  value,
  onClose,
  onSaved,
}: {
  value: User | 'new';
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = value !== 'new';
  const mutation = useMutation();
  const { notify } = useApp();
  return (
    <Modal title={editing ? '编辑成员' : '创建团队成员'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const password = String(f.get('password') || '');
          void mutation.run(async () => {
            await api(editing ? `/admin/users/${value.id}` : '/admin/users', editing ? 'PATCH' : 'POST', {
              ...(editing ? {} : { username: String(f.get('username')) }),
              displayName: String(f.get('displayName')),
              ...(password ? { password } : {}),
            });
            notify(editing ? '成员信息已更新' : '成员账号已创建');
            onSaved();
          });
        }}
      >
        {!editing && (
          <label>
            登录用户名
            <input
              name="username"
              required
              minLength={3}
              maxLength={64}
              autoComplete="off"
              placeholder="至少 3 位"
            />
          </label>
        )}
        <label>
          显示名称
          <input name="displayName" required maxLength={80} defaultValue={editing ? value.displayName : ''} />
        </label>
        <label>
          {editing ? '新密码（留空保持现有密码）' : '初始密码'}
          <input
            type="password"
            name="password"
            autoComplete="new-password"
            required={!editing}
            minLength={10}
            placeholder="至少 10 位"
          />
        </label>
        <ErrorBox error={mutation.error} />
        <div className="form-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={mutation.busy}>
            {mutation.busy ? '保存中…' : '保存成员'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
type NotificationInput = {
  enabled: boolean;
  domain: 'feishu' | 'lark';
  appId: string;
  appSecret: string;
  chatId: string;
  chatName: string;
  dailyEnabled: boolean;
  dailyTime: string;
  timezone: string;
};
function FeishuSettings({
  value,
  busy,
  error,
  onSave,
}: {
  value: NotificationSettings;
  busy: boolean;
  error: string;
  onSave: (body: NotificationInput) => Promise<void>;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [chatId, setChatId] = useState(value.chatId);
  const [chatName, setChatName] = useState(value.chatName);
  const [chats, setChats] = useState<FeishuChat[] | null>(null);
  const [chatsError, setChatsError] = useState('');
  const [loadingChats, setLoadingChats] = useState(false);
  const fields = () => {
    const f = new FormData(form.current!);
    return {
      domain: (String(f.get('domain') || 'feishu') === 'lark' ? 'lark' : 'feishu') as 'feishu' | 'lark',
      appId: String(f.get('appId') || '').trim(),
      appSecret: String(f.get('appSecret') || '').trim(),
    };
  };
  async function loadChats() {
    setLoadingChats(true);
    setChatsError('');
    try {
      const list = await api<FeishuChat[]>('/admin/notifications/chats', 'POST', fields());
      setChats(list);
      if (!list.length)
        setChatsError('机器人还没有加入任何群。请先在飞书群设置里添加该应用的机器人，再重新读取。');
    } catch (e) {
      setChatsError((e as Error).message);
    } finally {
      setLoadingChats(false);
    }
  }
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>
          <Bell size={19} />
          飞书应用设置
        </h2>
        <span className="pill">App ID / Secret</span>
      </div>
      <form
        ref={form}
        className="panel-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void onSave({
            ...fields(),
            chatId: chatId.trim(),
            chatName,
            enabled: f.get('enabled') === 'on',
            dailyEnabled: f.get('dailyEnabled') === 'on',
            dailyTime: String(f.get('dailyTime')),
            timezone: String(f.get('timezone')),
          });
        }}
      >
        <label className="switch-row">
          <span>
            <strong>启用低余额告警</strong>
            <small>当 Key 剩余预算低于设定阈值时推送</small>
          </span>
          <input type="checkbox" name="enabled" defaultChecked={value.enabled} />
        </label>
        <p className="muted small">
          在飞书开放平台创建企业自建应用，启用「机器人」能力，开通 im:message:send_as_bot 与 im:chat:readonly
          权限并发布版本，然后把机器人拉进接收通知的群。
        </p>
        <div className="form-grid">
          <label>
            平台
            <Select
              name="domain"
              defaultValue={value.domain}
              options={[
                { value: 'feishu', label: '飞书（open.feishu.cn）' },
                { value: 'lark', label: 'Lark（open.larksuite.com）' },
              ]}
            />
          </label>
          <label>
            App ID
            <input
              name="appId"
              defaultValue={value.appId}
              autoComplete="off"
              spellCheck={false}
              placeholder="cli_…"
            />
          </label>
        </div>
        <label>
          App Secret
          <input
            type="password"
            name="appSecret"
            autoComplete="off"
            placeholder={
              value.hasAppSecret ? '已配置，留空保留（更换 App ID 时需重新填写）' : '应用凭证中的 App Secret'
            }
          />
        </label>
        <label>
          接收群
          <div className="inline-field">
            {chats?.length ? (
              <Select
                ariaLabel="选择接收群"
                value={chatId}
                onChange={(id) => {
                  setChatId(id);
                  setChatName(chats.find((c) => c.chatId === id)?.name ?? '');
                }}
                placeholder="选择机器人所在的群"
                options={chats.map((c) => ({ value: c.chatId, label: c.name, hint: c.chatId }))}
              />
            ) : (
              <input
                value={chatId}
                onChange={(e) => {
                  setChatId(e.target.value);
                  setChatName('');
                }}
                autoComplete="off"
                spellCheck={false}
                placeholder={value.chatName ? value.chatName : 'oc_…，或点右侧读取群列表'}
              />
            )}
            <button type="button" onClick={() => void loadChats()} disabled={loadingChats}>
              <RefreshCw size={15} className={loadingChats ? 'spin' : ''} />
              {loadingChats ? '读取中…' : '读取群列表'}
            </button>
          </div>
          {chatName && <small>当前：{chatName}</small>}
        </label>
        <ErrorBox error={chatsError} />
        <div className="form-divider" />
        <label className="switch-row">
          <span>
            <strong>自动发送每日消费报告</strong>
            <small>按币种汇总账号余额与 Key 消费</small>
          </span>
          <input name="dailyEnabled" type="checkbox" defaultChecked={value.dailyEnabled} />
        </label>
        <div className="form-grid">
          <label>
            发送时间
            <input name="dailyTime" type="time" required defaultValue={value.dailyTime} />
          </label>
          <label>
            时区
            <Select
              name="timezone"
              defaultValue={value.timezone}
              options={[
                { value: 'Asia/Shanghai', label: 'Asia/Shanghai（北京时间）' },
                { value: 'UTC', label: 'UTC' },
                ...(['Asia/Shanghai', 'UTC'].includes(value.timezone)
                  ? []
                  : [{ value: value.timezone, label: value.timezone }]),
              ]}
            />
          </label>
        </div>
        <ErrorBox error={error} />
        <div className="form-actions">
          <button className="primary" disabled={busy}>
            {busy ? '处理中…' : '保存设置'}
          </button>
        </div>
      </form>
    </section>
  );
}
export function NotificationsPage() {
  const resource = useResource<NotificationSettings>('/admin/notifications');
  const logs = useResource<NotificationLog[]>('/admin/notifications/logs');
  const mutation = useMutation();
  const { notify } = useApp();
  const [action, setAction] = useState('');
  async function send(kind: 'test' | 'daily') {
    setAction(kind);
    await mutation.run(async () => {
      await api(`/admin/notifications/${kind}`, 'POST');
      notify(kind === 'test' ? '测试消息已发送' : '日报已发送');
      await Promise.all([resource.reload(), logs.reload()]);
    });
    setAction('');
  }
  return (
    <>
      <PageHeader
        title="告警与日报"
        subtitle="通过飞书自建应用的机器人推送低余额告警，并每日自动发送消费报告。"
      />
      <Retry error={resource.error} reload={resource.reload} />
      {resource.loading && !resource.data ? (
        <Loading />
      ) : (
        resource.data && (
          <div className="settings-grid">
            <FeishuSettings
              key={
                resource.data.lastNotificationAt +
                String(resource.data.enabled) +
                resource.data.appId +
                resource.data.chatId +
                resource.data.dailyTime
              }
              value={resource.data}
              busy={mutation.busy}
              error={mutation.error}
              onSave={(body) =>
                mutation.run(async () => {
                  await api('/admin/notifications', 'PUT', body);
                  notify('通知设置已保存');
                  await resource.reload();
                })
              }
            />
            <section className="panel">
              <div className="panel-heading">
                <h2>通知状态</h2>
                <ShieldCheck className="purple" size={20} />
              </div>
              <div className="panel-form">
                <div className="info-row">
                  <span>最近发送</span>
                  <strong>
                    {resource.data.lastNotificationAt
                      ? dateTime(resource.data.lastNotificationAt)
                      : '尚未发送'}
                  </strong>
                </div>
                <div className="info-row">
                  <span>最近日报日期</span>
                  <strong>{resource.data.lastDailyDate || '尚未发送'}</strong>
                </div>
                <ErrorBox error={resource.data.lastError || ''} />
                <p className="muted small">
                  先保存设置，再发送测试消息检查应用机器人能否在群里发言。手动发送日报将立即触发真实通知。
                </p>
                <div className="stack-actions">
                  <button disabled={mutation.busy} onClick={() => void send('test')}>
                    <Bell size={16} />
                    {action === 'test' ? '发送中…' : '发送测试消息'}
                  </button>
                  <button disabled={mutation.busy} onClick={() => void send('daily')}>
                    <ArrowUpRight size={16} />
                    {action === 'daily' ? '发送中…' : '立即发送今日日报'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )
      )}
      <section className="panel space-top">
        <div className="panel-heading">
          <h2>通知记录</h2>
          <button className="icon-button" aria-label="刷新通知记录" onClick={() => void logs.reload()}>
            <RefreshCw size={16} />
          </button>
        </div>
        <Retry error={logs.error} reload={logs.reload} />
        {logs.loading && !logs.data ? (
          <Loading />
        ) : logs.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>类型</th>
                  <th>状态</th>
                  <th>详情</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {logs.data.map((l) => (
                  <tr key={l.id}>
                    <td>
                      {(
                        {
                          daily: '每日消费报告',
                          test: '测试消息',
                          alert: '低余额告警',
                          balance: '低余额告警',
                          portal_daily: '用户端 · 用量日报',
                          portal_balance: '用户端 · 余额预警',
                          portal_test: '用户端 · 测试消息',
                        } as Record<string, string>
                      )[l.kind] ?? l.kind}
                    </td>
                    <td>
                      <Status
                        ok={l.status === 'success' || l.status === 'ok' || l.status === 'sent'}
                        text={l.status}
                      />
                    </td>
                    <td className="wrap-cell">{l.message}</td>
                    <td>{dateTime(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="暂无通知记录" text="保存飞书应用设置后，可发送测试消息验证接入。" />
        )}
      </section>
    </>
  );
}
export function SettingsPage() {
  const resource = useResource<AppSettings>('/admin/settings');
  const audit = useResource<AuditEntry[]>('/admin/audit');
  const mutation = useMutation();
  const { notify } = useApp();
  return (
    <>
      <PageHeader title="系统设置" subtitle="设置同步频率与通知、审计日志保留时间，查看团队操作记录。" />
      <Retry error={resource.error} reload={resource.reload} />
      {resource.data && (
        <section className="panel settings-panel">
          <div className="panel-heading">
            <h2>同步与存储</h2>
            <RefreshCw size={19} className="purple" />
          </div>
          <form
            className="panel-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void mutation.run(async () => {
                await api('/admin/settings', 'PUT', {
                  syncIntervalMinutes: Number(f.get('syncIntervalMinutes')),
                  retentionDays: Number(f.get('retentionDays')),
                });
                notify('系统设置已保存');
                await resource.reload();
              });
            }}
          >
            <div className="form-grid">
              <label>
                自动同步间隔（分钟）
                <input
                  type="number"
                  name="syncIntervalMinutes"
                  required
                  min="5"
                  max="1440"
                  step="1"
                  defaultValue={resource.data.syncIntervalMinutes}
                />
              </label>
              <label>
                通知与审计日志保留天数
                <input
                  type="number"
                  name="retentionDays"
                  required
                  min="30"
                  max="3650"
                  step="1"
                  defaultValue={resource.data.retentionDays}
                />
              </label>
            </div>
            <p className="field-help">
              同步将访问官方接口，间隔为 5 至 1440
              分钟。通知与审计日志到期清理；消费历史永久保留，保证预算计算准确。
            </p>
            <ErrorBox error={mutation.error} />
            <button className="primary" disabled={mutation.busy}>
              {mutation.busy ? '保存中…' : '保存设置'}
            </button>
          </form>
        </section>
      )}
      {resource.loading && !resource.data && <Loading />}
      <section className="panel space-top">
        <div className="panel-heading">
          <h2>操作审计</h2>
          <button className="icon-button" aria-label="刷新操作审计" onClick={() => void audit.reload()}>
            <RefreshCw size={16} />
          </button>
        </div>
        <Retry error={audit.error} reload={audit.reload} />
        {audit.loading && !audit.data ? (
          <Loading />
        ) : audit.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>操作人</th>
                  <th>操作</th>
                  <th>详情</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {audit.data.map((a) => (
                  <tr key={a.id}>
                    <td>{a.actor}</td>
                    <td>
                      <span className="pill">{a.action}</span>
                    </td>
                    <td className="wrap-cell">{a.detail}</td>
                    <td>{dateTime(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="暂无操作记录" text="管理员执行配置变更后，记录会显示在这里。" />
        )}
      </section>
    </>
  );
}
