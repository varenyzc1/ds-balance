import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { KeyForecast, PreviousPeriod } from '@ds-balance/shared';
import { money, number } from './api';
export function WhaleMark() {
  return (
    <svg className="whale" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45"
      />
    </svg>
  );
}
export function FilterMenu({
  label,
  ariaLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const current = options.find((option) => option.value === value)?.label ?? '';
  return (
    <div className={`usage-chip usage-picker ${open ? 'open' : ''}`} ref={root}>
      <span>{label}</span>
      <i />
      <button
        type="button"
        className="usage-picker-btn"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((next) => !next)}
      >
        {current}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="usage-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((option) => (
            <button
              type="button"
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              className={option.value === value ? 'selected' : ''}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
export function UsageFigure({
  value,
  currency,
  unit,
  loading,
  failed,
}: {
  value?: number | null;
  currency?: string;
  unit?: string;
  loading?: boolean;
  failed?: boolean;
}) {
  const text = loading
    ? '…'
    : failed || value == null
      ? '—'
      : currency
        ? `¥${new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`
        : new Intl.NumberFormat('zh-CN').format(value);
  const suffix = !loading && !failed && value != null ? currency || unit : '';
  return (
    <strong className="usage-figure">
      {text}
      {suffix ? <small>{suffix}</small> : null}
    </strong>
  );
}
export function Progress({ used, budget }: { used: number; budget: number }) {
  const percent = budget > 0 ? Math.min(100, Math.max(0, (used / budget) * 100)) : 0;
  return (
    <div className={`progress ${percent >= 90 ? 'danger' : ''}`}>
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}

/** 「较上月同期 ↑ 12.5%」 under a metric; nothing while loading or without a comparable window. */
export function PeriodDelta({
  current,
  previous,
  pick,
  currency,
  loading,
}: {
  current: number;
  previous: PreviousPeriod | undefined;
  pick: (period: PreviousPeriod) => number;
  currency?: string;
  loading?: boolean;
}) {
  if (loading || !previous) return null;
  const before = pick(previous);
  const format = (value: number) => (currency ? money(value, currency) : number(value));
  const title = `${previous.label}（${previous.from} ~ ${previous.to}）：${format(before)}`;
  if (!previous.complete && before === 0)
    return (
      <p className="usage-delta" title={title}>
        {previous.label}不在记账范围内
      </p>
    );
  let text: string;
  let tone: 'up' | 'down' | 'flat';
  if (before === 0) {
    text = current > 0 ? '新增' : '持平';
    tone = current > 0 ? 'up' : 'flat';
  } else {
    const change = ((current - before) / before) * 100;
    const shown = Math.abs(change) >= 100 ? Math.round(Math.abs(change)) : Math.abs(change).toFixed(1);
    tone = Math.abs(change) < 0.05 ? 'flat' : change > 0 ? 'up' : 'down';
    text = tone === 'flat' ? '持平' : `${tone === 'up' ? '↑' : '↓'} ${shown}%`;
  }
  return (
    <p className={`usage-delta ${tone}`} title={title}>
      较{previous.label} <b>{text}</b>
    </p>
  );
}
const shortDate = (day: string) => `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`;
/**
 * Several keys' budgets as one pool: the money still left on keys that have some, against those keys'
 * combined pace. Keys already over budget are counted separately so they cannot offset the others.
 */
export function combineForecasts(
  keys: { remaining: number; forecast: KeyForecast | null }[],
  today: string,
): { forecast: KeyForecast | null; exhausted: number } {
  const budgeted = keys.filter((k) => k.forecast);
  const running = budgeted.filter((k) => k.forecast!.daysLeft !== 0);
  const exhausted = budgeted.length - running.length;
  if (!running.length)
    return {
      forecast: exhausted ? { dailyAverage: 0, days: 0, daysLeft: 0, exhaustDate: null } : null,
      exhausted: 0,
    };
  const remaining = running.reduce((n, k) => n + k.remaining, 0);
  const dailyAverage = running.reduce((n, k) => n + k.forecast!.dailyAverage, 0);
  const days = Math.max(...running.map((k) => k.forecast!.days));
  const daysLeft = dailyAverage > 0 ? Math.max(1, Math.floor(remaining / dailyAverage)) : null;
  const exhaust = daysLeft ? new Date(Date.parse(`${today}T00:00:00Z`) + daysLeft * 86_400_000) : null;
  return {
    forecast: { dailyAverage, days, daysLeft, exhaustDate: exhaust?.toISOString().slice(0, 10) ?? null },
    exhausted,
  };
}
/** 「按近 7 天日均 ¥2.00，预计还能用 36 天（1 月 11 日前后用完）」 */
export function forecastText(forecast: KeyForecast | null, currency: string): string | null {
  if (!forecast) return null;
  if (forecast.daysLeft === 0) return '预算已用完';
  if (forecast.daysLeft === null)
    return forecast.days ? `近 ${forecast.days} 天没有消费，暂无法预估` : '今天开始记账，明天起可预估';
  const average = new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(forecast.dailyAverage);
  const pace = `按近 ${forecast.days} 天日均 ${average}`;
  if (forecast.daysLeft > 365) return `${pace}，一年以上用不完`;
  return `${pace}，预计还能用 ${forecast.daysLeft} 天（${shortDate(forecast.exhaustDate!)}前后用完）`;
}
export function ForecastLine({
  forecast,
  currency,
  exhausted = 0,
}: {
  forecast: KeyForecast | null;
  currency: string;
  /** Keys left out of a combined forecast because their budget is used up. */
  exhausted?: number;
}) {
  const text = forecastText(forecast, currency);
  if (!text) return null;
  const urgent = exhausted > 0 || (forecast!.daysLeft !== null && forecast!.daysLeft <= 7);
  return (
    <div className={`forecast-line ${urgent ? 'urgent' : ''}`}>
      {exhausted > 0 ? `其余 Key ${text}；另有 ${exhausted} 个 Key 预算已用完` : text}
    </div>
  );
}
