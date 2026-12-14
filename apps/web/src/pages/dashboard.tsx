/** 用量信息: official balances, budgets and usage charts across all keys. */
import { useEffect, useMemo, useState } from 'react';
import { CreditCard, RefreshCw, ShieldCheck } from 'lucide-react';
import { budgetUnits } from '@ds-balance/shared';
import type { Account, Dashboard, SyncResult, UsageResponse } from '@ds-balance/shared';
import { api, dateTime, money, number } from '../api';
import { Empty, ErrorBox, Loading, useApp } from '../ui';
import { combineForecasts, FilterMenu, ForecastLine, PeriodDelta, Progress, UsageFigure } from '../widgets';
import {
  CostChart,
  DateRangePicker,
  ExportCsvButton,
  ModelUsageSection,
  presetRange,
  rangeLabel,
  todayCn,
} from '../usage';
import type { CostGroup, DateRange } from '../usage';
import { useResource, Retry, useMutation, syncErrorText } from './common';
export function DashboardPage() {
  const { notify } = useApp();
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
  // A pool's budget counts once, however many of its keys are in view.
  const units = budgetUnits(scoped);
  const budget = units.reduce((sum, k) => sum + k.budget, 0);
  const remaining = units.reduce((sum, k) => sum + k.remaining, 0);
  const pooled = combineForecasts(units, todayCn());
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
          <ErrorBox key={account.id} error={syncErrorText(account)} />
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
                <ForecastLine
                  forecast={pooled.forecast}
                  exhausted={pooled.exhausted}
                  currency={activeCurrency}
                />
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
              <button className="black usage-sync" disabled={mutation.busy} onClick={() => void sync()}>
                <RefreshCw size={15} className={mutation.busy ? 'spin' : ''} />
                {mutation.busy ? '同步中…' : '同步'}
              </button>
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
                <PeriodDelta
                  current={usage?.totals.cost ?? 0}
                  previous={usage?.previous}
                  pick={(p) => p.cost}
                  currency={activeCurrency}
                  loading={usageLoading}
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
                <PeriodDelta
                  current={usage?.totals.requests ?? 0}
                  previous={usage?.previous}
                  pick={(p) => p.requests}
                  loading={usageLoading}
                />
              </article>
              <article className="usage-card compact">
                <div className="usage-card-label">Tokens</div>
                <UsageFigure
                  value={(usage?.totals.inputTokens ?? 0) + (usage?.totals.outputTokens ?? 0)}
                  loading={usageLoading}
                  failed={Boolean(usageError)}
                />
                <PeriodDelta
                  current={(usage?.totals.inputTokens ?? 0) + (usage?.totals.outputTokens ?? 0)}
                  previous={usage?.previous}
                  pick={(p) => p.tokens}
                  loading={usageLoading}
                />
              </article>
            </section>
            <section className="usage-chart">
              <div className="usage-chart-head">
                <strong>
                  消费金额（{activeCurrency}）
                  {!usageLoading && !usageError ? ` ${money(usage?.totals.cost ?? 0, activeCurrency)}` : ''}
                </strong>
                <div className="usage-chart-actions">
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
                  <ExportCsvButton
                    usage={usageLoading || usageError ? null : usage}
                    currency={activeCurrency}
                    group={group}
                  />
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
                    {activeCurrency} · {units.length} 项
                  </span>
                </div>
                {units.length ? (
                  units.map((k) => (
                    <div className="key-overview" key={k.pool?.id ?? k.id}>
                      <div className="row-between">
                        <strong>
                          {k.pool ? (
                            <>
                              额度池「{k.pool.name}」<small>{k.ownerName}</small>
                            </>
                          ) : (
                            k.name
                          )}
                        </strong>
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
                        <span>{k.pool ? `${k.pool.keyCount} 个 Key 共用` : k.maskedKey}</span>
                        <span>
                          {k.budget > 0
                            ? `已用 ${money(k.used, k.currency)} / ${money(k.budget, k.currency)}`
                            : '未分配预算'}
                        </span>
                      </div>
                      <ForecastLine forecast={k.forecast} currency={k.currency} />
                      {k.pool && (
                        <div className="muted small pool-members">
                          {scoped
                            .filter((m) => m.pool?.id === k.pool!.id)
                            .map((m) => `${m.name} 已用 ${money(m.keyUsed, m.currency)}`)
                            .join(' · ')}
                        </div>
                      )}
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
                  <h2>官方账号余额</h2>
                  <ShieldCheck size={18} className="purple" />
                </div>
                {data.accounts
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
                  ))}
                {!data.accounts.filter((a) => a.currency === activeCurrency).length && (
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
