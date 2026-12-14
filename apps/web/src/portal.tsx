import React, { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Bell, CircleAlert, Eye, EyeOff, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { budgetUnits, keyFingerprint, officialKeyMask } from '@ds-balance/shared';
import type {
  FeishuChat,
  PortalKey,
  PortalKeyStatus,
  PortalLookupRequest,
  PortalLookupResponse,
  PortalNotifierInput,
  PortalNotifierState,
} from '@ds-balance/shared';
import { api, dateTime, money } from './api';
import { Empty, ErrorBox, Loading } from './ui';
import {
  CostChart,
  DateRangePicker,
  ExportCsvButton,
  ModelUsageSection,
  presetRange,
  rangeLabel,
  todayCn,
} from './usage';
import type { CostGroup, DateRange } from './usage';
import {
  combineForecasts,
  FilterMenu,
  ForecastLine,
  PeriodDelta,
  Progress,
  UsageFigure,
  WhaleMark,
} from './widgets';
import { Select } from './select';
import { ThemePicker } from './theme';
import './styles.css';
import { NumberInput, TimeInput } from './pickers';

const STORAGE = 'ds-balance.portal.keys';
const MAX_KEYS = 20;
/**
 * A key as the portal keeps it: its fingerprint (what the server matches), how to show it, and the
 * official mask the server uses to tell whether a one-time binding is possible. Never the key itself.
 */
type KeyEntryState = { hash: string; masked: string; official: string; hidden: boolean };
type Lookup = {
  hashes: string[];
  data: PortalLookupResponse | null;
  loading: boolean;
  error: string;
};
/**
 * Full keys typed in this tab, by fingerprint, kept in memory only: a sync-imported key has to be
 * verified with DeepSeek once before it is bound, and only that one request carries the full key.
 */
const typedKeys = new Map<string, string>();
const mask = (key: string) => (key.length > 12 ? `${key.slice(0, 5)}••••${key.slice(-4)}` : '••••');
function entryFor(key: string, hidden = false): KeyEntryState {
  const trimmed = key.trim();
  const hash = keyFingerprint(trimmed);
  typedKeys.set(hash, trimmed);
  return { hash, masked: mask(trimmed), official: officialKeyMask(trimmed), hidden };
}
/** Whether storage still held full keys from an older version; they are rewritten as fingerprints. */
let legacyStorage = false;
function loadSaved(): KeyEntryState[] {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE) || '[]');
    if (!Array.isArray(value)) return [];
    return value
      .flatMap<KeyEntryState>((entry: unknown) => {
        if (typeof entry === 'string') {
          legacyStorage = true;
          return [entryFor(entry)];
        }
        if (!entry || typeof entry !== 'object') return [];
        const hidden = 'hidden' in entry && entry.hidden === true;
        if ('key' in entry && typeof entry.key === 'string') {
          legacyStorage = true;
          return [entryFor(entry.key, hidden)];
        }
        const e = entry as Partial<KeyEntryState>;
        if (typeof e.hash !== 'string' || !/^[0-9a-f]{64}$/.test(e.hash)) return [];
        return [
          {
            hash: e.hash,
            masked: typeof e.masked === 'string' ? e.masked : '••••',
            official: typeof e.official === 'string' ? e.official : '',
            hidden,
          },
        ];
      })
      .slice(0, MAX_KEYS);
  } catch {
    return [];
  }
}
function save(entries: KeyEntryState[], remember: boolean) {
  try {
    if (remember && entries.length) localStorage.setItem(STORAGE, JSON.stringify(entries));
    else localStorage.removeItem(STORAGE);
  } catch {
    /* storage blocked: keys stay in memory for this tab only */
  }
}
/** One key per line; also accepts commas or spaces between keys. */
const parseKeys = (text: string) =>
  text
    .split(/[\s,，]+/)
    .map((k) => k.trim())
    .filter(Boolean);
const statusText: Record<PortalKeyStatus, string> = {
  ok: '已找到',
  unknown: '未登记',
  unverified: '暂未验证',
  bindable: '需重新填写',
};

function KeyEntry({
  first,
  existing,
  onAdd,
}: {
  first: boolean;
  existing: string[];
  onAdd: (keys: string[], remember: boolean) => void;
}) {
  const [error, setError] = useState('');
  const [remember, setRemember] = useState(false);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = String(new FormData(e.currentTarget).get('keys') || '');
    const keys = parseKeys(text).filter(
      (k, i, all) => all.indexOf(k) === i && !existing.includes(keyFingerprint(k)),
    );
    if (!keys.length) return setError('请填写至少一个新的 API Key');
    if (keys.some((k) => k.length < 10)) return setError('API Key 格式不正确，请粘贴完整的 sk- 开头的 Key');
    if (existing.length + keys.length > MAX_KEYS) return setError(`最多添加 ${MAX_KEYS} 个 Key`);
    setError('');
    e.currentTarget.reset();
    onAdd(keys, remember);
  }
  return (
    <form className="portal-entry" onSubmit={submit}>
      <label>
        {first ? 'API Key' : '添加 API Key'}
        <textarea
          name="keys"
          rows={first ? 4 : 2}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder={'sk-…\n可填写多个，每行一个'}
        />
      </label>
      {first && (
        <label className="portal-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          在本浏览器记住这些 Key
          <small>（公用电脑请勿勾选）</small>
        </label>
      )}
      <ErrorBox error={error} />
      <button className="primary">
        {first ? (
          '查询用量'
        ) : (
          <>
            <Plus size={15} /> 添加
          </>
        )}
      </button>
    </form>
  );
}

function Welcome({ demo, onAdd }: { demo: boolean; onAdd: (keys: string[], remember: boolean) => void }) {
  return (
    <main className="auth-page">
      <section className="auth-card portal-welcome">
        <div className="brand auth-brand">
          <span className="brand-symbol">
            <WhaleMark />
          </span>
          DeepSeek
        </div>
        {demo && (
          <div className="demo-credentials">
            <strong>演示环境 · 示例 Key</strong>
            <code>sk-demo-key-0-for-preview-only</code>
          </div>
        )}
        <span className="pill">用量查询</span>
        <h2>查看我的 Key 用量</h2>
        <p className="muted">填写管理员分配给你的 API Key，即可查看消费趋势和剩余额度，无需注册或登录。</p>
        <KeyEntry first existing={[]} onAdd={onAdd} />
        <p className="portal-privacy">
          <ShieldCheck size={14} />
          服务端只用 Key 的指纹匹配记录，不保存你填写的原文。
        </p>
        <div className="auth-appearance">
          <ThemePicker />
        </div>
      </section>
    </main>
  );
}

function Report({
  entries,
  remember,
  demo,
  onChange,
}: {
  entries: KeyEntryState[];
  remember: boolean;
  demo: boolean;
  onChange: (entries: KeyEntryState[], remember: boolean) => void;
}) {
  const [range, setRange] = useState<DateRange>(() => presetRange('thisMonth'));
  const [group, setGroup] = useState<CostGroup>('apiKey');
  const [keyId, setKeyId] = useState('');
  const [currency, setCurrency] = useState<'' | 'CNY' | 'USD'>('');
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [tick, setTick] = useState(0);
  const [adding, setAdding] = useState(false);
  const visible = entries.filter(({ hidden }) => !hidden);
  const visibleSignature = visible.map((e) => e.hash).join(',');
  // Keep the array identity stable unless the queried keys actually change, so removing or
  // re-saving hidden keys does not trigger another lookup.
  const queried = useMemo(() => visible, [visibleSignature]);
  const hashes = useMemo(() => queried.map((e) => e.hash), [queried]);
  const current = lookup?.hashes === hashes ? lookup : null;
  const data = current?.data ?? null;
  const error = current?.error ?? '';
  const loading = hashes.length > 0 && (current?.loading ?? true);
  useEffect(() => {
    if (!hashes.length) return;
    const controller = new AbortController();
    setLookup((previous) => ({
      hashes,
      data: previous?.hashes === hashes ? previous.data : null,
      loading: true,
      error: '',
    }));
    const body: PortalLookupRequest = {
      keyHashes: hashes,
      keyMasks: queried.map((e) => e.official),
      from: range.from,
      to: range.to,
    };
    if (keyId) body.keyId = keyId;
    if (currency) body.currency = currency;
    const lookupOnce = (extra: Partial<PortalLookupRequest> = {}) =>
      api<PortalLookupResponse>('/portal/lookup', 'POST', { ...body, ...extra }, controller.signal);
    (async () => {
      let result = await lookupOnce();
      // Only keys the server can bind, and only if typed in this tab, are sent in full, once.
      const toBind = hashes.filter((h, i) => result.results[i]?.status === 'bindable' && typedKeys.has(h));
      if (toBind.length) {
        result = await lookupOnce({ apiKeys: toBind.map((h) => typedKeys.get(h)!) });
        for (const h of toBind)
          if (result.results[hashes.indexOf(h)]?.status !== 'unverified') typedKeys.delete(h);
      }
      return result;
    })()
      .then((result) => {
        if (!controller.signal.aborted) setLookup({ hashes, data: result, loading: false, error: '' });
      })
      .catch((e: Error) => {
        if (controller.signal.aborted) return;
        setLookup((previous) => ({
          hashes,
          data: previous?.hashes === hashes ? previous.data : null,
          loading: false,
          error: e.message,
        }));
      });
    return () => controller.abort();
  }, [hashes, queried, range, keyId, currency, tick]);
  const firstUsageDate = data?.firstUsageDate ?? null;
  useEffect(() => {
    if (range.preset !== 'all' || !data) return;
    const next = presetRange('all', undefined, firstUsageDate);
    if (next.from !== range.from || next.to !== range.to) setRange(next);
  }, [data, firstUsageDate, range]);
  const currencies = useMemo(() => [...new Set(data?.keys.map((k) => k.currency) ?? [])].sort(), [data]);
  const activeCurrency =
    data?.usage?.currency && data.usage.currency !== 'MIXED' ? data.usage.currency : currencies[0] || 'CNY';
  const inCurrency = data?.keys.filter((k) => k.currency === activeCurrency) ?? [];
  const scoped = keyId ? inCurrency.filter((k) => k.id === keyId) : inCurrency;
  // Keys of one pool share its budget: count it once.
  const units = budgetUnits(scoped);
  const budget = units.reduce((sum, k) => sum + k.budget, 0);
  const remaining = units.reduce((sum, k) => sum + k.remaining, 0);
  const pooled = combineForecasts(units, todayCn());
  const lastSync = scoped
    .map((k) => k.lastSyncAt)
    .filter((s): s is string => !!s)
    .sort()[0];
  const usage = data?.usage ?? null;
  const found = data?.keys.length ?? 0;
  const resultByHash = new Map(hashes.map((hash, index) => [hash, data?.results[index]]));
  const remove = (hash: string) => {
    setKeyId('');
    typedKeys.delete(hash);
    onChange(
      entries.filter((entry) => entry.hash !== hash),
      remember,
    );
  };
  const toggle = ({ hash, hidden }: KeyEntryState) => {
    const lookedUp = lookup?.data?.results[lookup.hashes.indexOf(hash)];
    if (!hidden && keyId && (!lookup?.data || lookedUp?.keyId === keyId)) setKeyId('');
    onChange(
      entries.map((entry) => (entry.hash === hash ? { ...entry, hidden: !hidden } : entry)),
      remember,
    );
  };
  return (
    <div className="portal-shell">
      <header className="topbar portal-topbar">
        <div className="brand">
          <span className="brand-symbol">
            <WhaleMark />
          </span>
          <span className="brand-word">deepseek</span>
          <span className="brand-badge">用量查询</span>
        </div>
        <div className="portal-header-actions">
          <ThemePicker />
          <button
            className="icon-button"
            title={hashes.length ? '刷新' : '当前没有参与查询的 Key'}
            aria-label="刷新"
            disabled={!hashes.length}
            onClick={() => setTick((n) => n + 1)}
          >
            <RefreshCw size={17} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </header>
      <main className="content portal-content">
        {demo && (
          <div className="demo-banner" role="note">
            <CircleAlert size={17} />
            <span>演示环境 · 所有金额均为示例数据</span>
          </div>
        )}
        <header className="usage-head">
          <div>
            <h1>我的用量</h1>
            <p>
              日期按 GMT+8 显示。每次查询会确保数据在 5
              分钟内从官方同步过，官方统计本身也可能有几分钟延迟。剩余额度是团队内部预算，不是官方钱包余额。
            </p>
          </div>
        </header>
        <section className="panel portal-keys">
          <div className="panel-heading">
            <h2>
              <KeyRound size={16} /> 我的 API Key
            </h2>
            <span className="muted small">
              {entries.length} 个{hashes.length < entries.length && ` · ${hashes.length} 个参与查询`}
              {remember ? ' · 已保存在本浏览器' : ' · 未保存，关闭页面后需重新填写'}
            </span>
          </div>
          <ul className="portal-key-list">
            {entries.map((entry) => {
              const { hash, hidden, masked } = entry;
              const result = resultByHash.get(hash);
              const row = data?.keys.find((k) => k.id === result?.keyId);
              return (
                <li key={hash} className={hidden ? 'key-hidden' : undefined}>
                  <button
                    type="button"
                    className="icon-button portal-key-visibility"
                    aria-label={`查询 ${masked}`}
                    aria-pressed={!hidden}
                    title={hidden ? '显示并恢复查询' : '隐藏并停止查询'}
                    onClick={() => toggle(entry)}
                  >
                    {hidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                  <div className="portal-key-info">
                    <code>{row?.maskedKey || masked}</code>
                    {row?.name && <span className="portal-key-name">{row.name}</span>}
                  </div>
                  {hidden ? (
                    <span className="status portal-hidden-status">已隐藏</span>
                  ) : result ? (
                    <span className={`status ${result.status === 'ok' ? 'ok' : 'bad'}`}>
                      <i />
                      {statusText[result.status]}
                    </span>
                  ) : null}
                  <button
                    className="icon-button"
                    aria-label={`移除 ${masked}`}
                    title="移除"
                    onClick={() => remove(hash)}
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
          {data?.results.some((r) => r.status !== 'ok') && (
            <p className="muted small portal-hint">
              「未登记」：团队账号里找不到这个 Key。请确认粘贴的是完整
              Key；确认无误的话，请联系管理员在管理端「Key 与预算」中为它填写完整 API
              Key。「暂未验证」：暂时无法向 DeepSeek 验证，请稍后点右上角刷新。「需重新填写」：这个 Key
              第一次查询要向 DeepSeek 验证，而本浏览器只保存了它的指纹，请移除后重新粘贴一次完整 Key。
            </p>
          )}
          <div className="portal-key-actions">
            {adding ? (
              <KeyEntry
                first={false}
                existing={entries.map(({ hash }) => hash)}
                onAdd={(added) => {
                  setAdding(false);
                  onChange([...entries, ...added.map((key) => entryFor(key))], remember);
                }}
              />
            ) : (
              <button onClick={() => setAdding(true)} disabled={entries.length >= MAX_KEYS}>
                <Plus size={15} /> 添加 Key
              </button>
            )}
            <label className="portal-remember">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => onChange(entries, e.target.checked)}
              />
              在本浏览器记住
            </label>
            <button className="usage-clear" onClick={() => onChange([], false)}>
              清空全部
            </button>
          </div>
        </section>
        {loading && (
          <p className="portal-syncing" role="status">
            <RefreshCw size={14} className="spin" />
            正在获取数据。距上次同步超过 5 分钟时会先从 DeepSeek 拉取最新用量，可能需要几秒。
          </p>
        )}
        {!loading && data?.syncWarning && <ErrorBox error={data.syncWarning} />}
        {error && (
          <div className="retry">
            <ErrorBox error={error} />
            <button onClick={() => setTick((n) => n + 1)}>重试</button>
          </div>
        )}
        {!hashes.length ? (
          <Empty title="所有 Key 已隐藏" text="点击任意 Key 前的眼睛图标，即可恢复查询。" />
        ) : loading && !data ? (
          <Loading />
        ) : data && !found ? (
          <Empty
            title="没有找到可查询的 Key"
            text="请确认填写的是完整 API Key，并联系管理员在管理端登记该 Key 的完整值。"
          />
        ) : (
          data && (
            <>
              <section className="usage-hero">
                <article className="usage-card">
                  <div className="usage-card-label">
                    剩余额度
                    <span className="usage-note">内部预算，不限制官方调用</span>
                  </div>
                  <div className="usage-card-main">
                    {budget > 0 ? (
                      <UsageFigure value={remaining} currency={activeCurrency} />
                    ) : (
                      <strong className="usage-unassigned">未分配</strong>
                    )}
                  </div>
                  <p className="usage-sub">
                    {budget > 0
                      ? `预算总额 ${money(budget, activeCurrency)} · 已用 ${money(budget - remaining, activeCurrency)}`
                      : '管理员为 Key 分配预算后显示剩余额度'}
                  </p>
                  <ForecastLine
                    forecast={pooled.forecast}
                    exhausted={pooled.exhausted}
                    currency={activeCurrency}
                  />
                </article>
                <article className="usage-card">
                  <div className="usage-card-label">区间消费</div>
                  <div className="usage-card-main">
                    <UsageFigure
                      value={usage?.totals.cost ?? 0}
                      currency={activeCurrency}
                      loading={loading}
                    />
                  </div>
                  <p className="usage-sub">
                    {rangeLabel(range)}（{range.from} ~ {range.to}）· 最近同步{' '}
                    {lastSync ? dateTime(lastSync) : '尚未同步'}
                  </p>
                </article>
              </section>
              <div className="usage-toolbar">
                <DateRangePicker value={range} firstDate={firstUsageDate} onChange={setRange} />
                {currencies.length > 1 && (
                  <FilterMenu
                    label="币种"
                    ariaLabel="选择币种"
                    value={activeCurrency}
                    options={currencies.map((c) => ({ value: c, label: c }))}
                    onChange={(c) => {
                      setCurrency(c as 'CNY' | 'USD');
                      setKeyId('');
                    }}
                  />
                )}
                {inCurrency.length > 1 && (
                  <FilterMenu
                    label="API Key"
                    ariaLabel="筛选 Key"
                    value={keyId}
                    options={[
                      { value: '', label: '全部' },
                      ...inCurrency.map((k) => ({ value: k.id, label: k.name })),
                    ]}
                    onChange={setKeyId}
                  />
                )}
              </div>
              <section className="usage-metrics">
                <article className="usage-card compact">
                  <div className="usage-card-label">消费金额</div>
                  <UsageFigure value={usage?.totals.cost ?? 0} currency={activeCurrency} loading={loading} />
                  <PeriodDelta
                    current={usage?.totals.cost ?? 0}
                    previous={usage?.previous}
                    pick={(p) => p.cost}
                    currency={activeCurrency}
                    loading={loading}
                  />
                </article>
                <article className="usage-card compact">
                  <div className="usage-card-label">API 请求次数</div>
                  <UsageFigure value={usage?.totals.requests ?? 0} unit="次" loading={loading} />
                  <PeriodDelta
                    current={usage?.totals.requests ?? 0}
                    previous={usage?.previous}
                    pick={(p) => p.requests}
                    loading={loading}
                  />
                </article>
                <article className="usage-card compact">
                  <div className="usage-card-label">Tokens</div>
                  <UsageFigure
                    value={(usage?.totals.inputTokens ?? 0) + (usage?.totals.outputTokens ?? 0)}
                    loading={loading}
                  />
                  <PeriodDelta
                    current={(usage?.totals.inputTokens ?? 0) + (usage?.totals.outputTokens ?? 0)}
                    previous={usage?.previous}
                    pick={(p) => p.tokens}
                    loading={loading}
                  />
                </article>
              </section>
              <section className="usage-chart">
                <div className="usage-chart-head">
                  <strong>
                    消费金额（{activeCurrency}）
                    {!loading ? ` ${money(usage?.totals.cost ?? 0, activeCurrency)}` : ''}
                  </strong>
                  <div className="usage-chart-actions">
                    <div
                      className="segmented usage-segmented usage-group"
                      role="tablist"
                      aria-label="消费分组"
                    >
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
                    <ExportCsvButton usage={loading ? null : usage} currency={activeCurrency} group={group} />
                  </div>
                </div>
                {loading ? (
                  <Loading />
                ) : usage?.series.length ? (
                  <CostChart series={usage.series} currency={activeCurrency} group={group} />
                ) : (
                  <Empty title="这个时间段还没有消费记录" text="Key 有调用并完成同步后，即可查看每日趋势。" />
                )}
              </section>
              {!loading && usage?.models && (
                <ModelUsageSection models={usage.models} currency={activeCurrency} />
              )}
              <section className="panel usage-sheet portal-budgets">
                <div className="panel-heading">
                  <h2>Key 额度</h2>
                  <span className="muted small">
                    {activeCurrency} · {units.length} 项
                  </span>
                </div>
                {units.map((k) => {
                  const members = k.pool ? scoped.filter((m) => m.pool?.id === k.pool!.id) : [k];
                  const others = k.pool ? k.pool.keyCount - members.length : 0;
                  return (
                    <div className="key-overview" key={k.pool?.id ?? k.id}>
                      <div className="row-between">
                        <strong>{k.pool ? `额度池「${k.pool.name}」` : k.name}</strong>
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
                        <span>
                          {k.pool ? (others > 0 ? `与其他 ${others} 个 Key 共用` : '共用额度') : k.maskedKey}
                        </span>
                        <span>
                          {k.budget > 0
                            ? `已用 ${money(k.used, k.currency)} / ${money(k.budget, k.currency)}`
                            : '未分配预算'}
                        </span>
                      </div>
                      <ForecastLine forecast={k.forecast} currency={k.currency} />
                      {k.pool && (
                        <div className="muted small pool-members">
                          {members
                            .map((m) => `${m.name}（${m.maskedKey}）已用 ${money(m.keyUsed, m.currency)}`)
                            .join(' · ')}
                        </div>
                      )}
                      <div className="muted small">
                        自 {k.trackingFrom} 起记账 · 最近同步：
                        {k.lastSyncAt ? dateTime(k.lastSyncAt) : '未同步'}
                      </div>
                    </div>
                  );
                })}
              </section>
              <FeishuPanel keyHashes={hashes} found={data.keys} />
            </>
          )
        )}
      </main>
      <footer className="page-footer">
        DeepSeek Balance <span>剩余额度 = 分配预算 − 记账起始日以来的消费</span>
      </footer>
    </div>
  );
}

/** The visitor's own Feishu app sends alerts and daily reports for the keys found above. */
function FeishuPanel({ keyHashes, found }: { keyHashes: string[]; found: PortalKey[] }) {
  const [state, setState] = useState<PortalNotifierState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [chats, setChats] = useState<FeishuChat[] | null>(null);
  const [chatId, setChatId] = useState('');
  const [chatName, setChatName] = useState('');
  const form = React.useRef<HTMLFormElement>(null);
  const currency = found[0]?.currency ?? 'CNY';
  const foundIds = found.map((k) => k.id).join(',');
  useEffect(() => {
    let active = true;
    setLoadError('');
    api<PortalNotifierState>('/portal/notifier', 'POST', { keyHashes })
      .then((next) => {
        if (!active) return;
        setState(next);
        setChatId(next.config?.chatId ?? '');
        setChatName(next.config?.chatName ?? '');
      })
      .catch((e) => active && setLoadError((e as Error).message));
    return () => {
      active = false;
    };
    // Reload when the set of found keys changes, not on every lookup.
  }, [foundIds]);
  const config = state?.config;
  const fields = () => {
    const f = new FormData(form.current!);
    return {
      domain: (f.get('domain') === 'lark' ? 'lark' : 'feishu') as 'feishu' | 'lark',
      appId: String(f.get('appId') || '').trim(),
      appSecret: String(f.get('appSecret') || '').trim(),
    };
  };
  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  const configuredCount = state?.keys.filter((k) => k.configured).length ?? 0;
  return (
    <section className="panel portal-feishu">
      <div className="panel-heading">
        <h2>
          <Bell size={16} /> 飞书通知
        </h2>
        <span className="muted small">
          {config ? `已为 ${configuredCount}/${found.length} 个 Key 开启` : '未配置'}
        </span>
      </div>
      <ErrorBox error={loadError} />
      {!open ? (
        <div className="portal-feishu-summary">
          {config ? (
            <p className="muted small">
              {[
                config.alertEnabled && `剩余额度低于 ${money(config.alertThreshold, currency)} 时提醒`,
                config.dailyEnabled && `每天 ${config.dailyTime}（北京时间）发送昨日用量`,
              ]
                .filter(Boolean)
                .join('；')}
              {config.chatName ? ` · 发送到「${config.chatName}」` : ''}
              {config.lastSentAt ? ` · 最近发送 ${dateTime(config.lastSentAt)}` : ''}
            </p>
          ) : (
            <p className="muted small">
              用你自己的飞书自建应用，在 Key 余额不足时提醒，并每天推送用量日报。设置会应用到上方已找到的全部
              Key。
            </p>
          )}
          <ErrorBox error={config?.lastError || ''} />
          {state?.mixed && config && (
            <p className="muted small">部分 Key 尚未配置或配置不同，保存后将统一为同一份设置。</p>
          )}
          <button onClick={() => setOpen(true)} disabled={!state}>
            {config ? '修改设置' : '设置飞书通知'}
          </button>
        </div>
      ) : (
        <form
          ref={form}
          className="panel-form portal-feishu-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const body: PortalNotifierInput = {
              ...fields(),
              chatId: chatId.trim(),
              chatName,
              alertEnabled: f.get('alertEnabled') === 'on',
              alertThreshold: Number(f.get('alertThreshold') || 0),
              dailyEnabled: f.get('dailyEnabled') === 'on',
              dailyTime: String(f.get('dailyTime') || '09:00'),
            };
            void run('save', async () => {
              setState(
                await api<PortalNotifierState>('/portal/notifier', 'PUT', { keyHashes, config: body }),
              );
              setOpen(false);
            });
          }}
        >
          <p className="muted small">
            在飞书开放平台创建企业自建应用，启用「机器人」能力，开通 im:message:send_as_bot 与
            im:chat:readonly 权限并发布版本，再把机器人拉进接收通知的群。App Secret 加密保存，只有持有这些 Key
            的人能修改。
          </p>
          <div className="form-grid">
            <label>
              平台
              <Select
                name="domain"
                defaultValue={config?.domain ?? 'feishu'}
                options={[
                  { value: 'feishu', label: '飞书' },
                  { value: 'lark', label: 'Lark' },
                ]}
              />
            </label>
            <label>
              App ID
              <input
                name="appId"
                required
                defaultValue={config?.appId ?? ''}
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
                config?.hasAppSecret
                  ? '已配置，留空保留（更换 App ID 时需重新填写）'
                  : '应用凭证中的 App Secret'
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
                  required
                  onChange={(e) => {
                    setChatId(e.target.value);
                    setChatName('');
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="oc_…，或点右侧读取群列表"
                />
              )}
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  void run('chats', async () => {
                    const list = await api<FeishuChat[]>('/portal/notifier/chats', 'POST', {
                      keyHashes,
                      ...fields(),
                    });
                    setChats(list);
                    if (!list.length) setError('机器人还没有加入任何群，请先把应用机器人拉进群后再读取。');
                  })
                }
              >
                <RefreshCw size={15} className={busy === 'chats' ? 'spin' : ''} />
                读取群列表
              </button>
            </div>
            {chatName && <small>当前：{chatName}</small>}
          </label>
          <div className="form-divider" />
          <label className="switch-row">
            <span>
              <strong>低余额告警</strong>
              <small>
                Key 剩余额度低于阈值时提醒，同一 Key 24 小时内最多一次；未分配预算的 Key 不提醒
                {found.some((k) => k.pool) && '；共用额度池的 Key 按池的剩余额度提醒'}
              </small>
            </span>
            <input type="checkbox" name="alertEnabled" defaultChecked={config?.alertEnabled ?? true} />
          </label>
          <label>
            告警阈值（{currency}）
            <NumberInput
              name="alertThreshold"
              increment={1}
              min={0}
              step="0.01"
              defaultValue={config?.alertThreshold ?? 10}
            />
          </label>
          <label className="switch-row">
            <span>
              <strong>每日用量日报</strong>
              <small>推送每个 Key 昨日的消费、请求次数和剩余额度（北京时间）</small>
            </span>
            <input type="checkbox" name="dailyEnabled" defaultChecked={config?.dailyEnabled ?? true} />
          </label>
          <label>
            发送时间（北京时间）
            <TimeInput
              name="dailyTime"
              ariaLabel="发送时间（北京时间）"
              required
              defaultValue={config?.dailyTime ?? '09:00'}
            />
          </label>
          <ErrorBox error={error} />
          <div className="form-actions">
            <button type="button" onClick={() => setOpen(false)} disabled={!!busy}>
              取消
            </button>
            <button className="primary" disabled={!!busy}>
              {busy === 'save' ? '保存中…' : '保存'}
            </button>
          </div>
        </form>
      )}
      {!open && config && (
        <div className="portal-feishu-actions">
          <button
            disabled={!!busy}
            onClick={() =>
              void run('test', async () => {
                await api('/portal/notifier/test', 'POST', { keyHashes });
                setMessage('测试消息已发送，请到飞书群查看');
              })
            }
          >
            <Bell size={15} />
            {busy === 'test' ? '发送中…' : '发送测试消息'}
          </button>
          <button
            className="usage-clear"
            disabled={!!busy}
            onClick={() =>
              void run('delete', async () => {
                if (!window.confirm('删除这些 Key 的飞书通知设置？')) return;
                setState(await api<PortalNotifierState>('/portal/notifier', 'DELETE', { keyHashes }));
                setChatId('');
                setChatName('');
              })
            }
          >
            关闭通知
          </button>
          {message && <span className="muted small">{message}</span>}
          <ErrorBox error={error} />
        </div>
      )}
    </section>
  );
}

function Portal() {
  const [entries, setEntries] = useState(loadSaved);
  const [remember, setRemember] = useState(true);
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    api<{ demo: boolean }>('/portal/meta')
      .then((meta) => setDemo(meta.demo === true))
      .catch(() => {});
    // An older version saved the full keys: replace them with fingerprints right away.
    if (legacyStorage) save(entries, true);
  }, []);
  const update = (next: KeyEntryState[], keep: boolean) => {
    setEntries(next);
    setRemember(keep || !next.length);
    save(next, keep);
  };
  return entries.length ? (
    <Report entries={entries} remember={remember} demo={demo} onChange={update} />
  ) : (
    <Welcome
      demo={demo}
      onAdd={(keys, keep) =>
        update(
          keys.map((key) => entryFor(key)),
          keep,
        )
      }
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Portal />
  </React.StrictMode>,
);
