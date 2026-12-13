import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import type { ModelUsageSummary, UsagePoint, UsageResponse } from '@ds-balance/shared';
import { money, number } from './api';

/* ---------- dates (all YYYY-MM-DD in Asia/Shanghai) ---------- */

const MAX_RANGE_DAYS = 366;
export const todayCn = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const shiftDay = (day: string, n: number) => fromUtc(toUtc(day) + n * 86_400_000);
const spanDays = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000) + 1;
const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const addMonths = (month: string, n: number) => {
  const d = new Date(toUtc(`${month}-01`));
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const monthEnd = (month: string) => shiftDay(`${addMonths(month, 1)}-01`, -1);
const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

export type RangePreset =
  'all' | 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'lastMonth' | 'custom';
export interface DateRange {
  preset: RangePreset;
  from: string;
  to: string;
}
const PRESETS: { value: Exclude<RangePreset, 'custom'>; label: string }[] = [
  { value: 'today', label: '今天' },
  { value: 'yesterday', label: '昨天' },
  { value: 'last7', label: '近 7 天' },
  { value: 'last30', label: '近 30 天' },
  { value: 'thisMonth', label: '本月' },
  { value: 'lastMonth', label: '上月' },
  { value: 'all', label: '全部' },
];
/** `firstDate` is the earliest synced day; 「全部」 runs from there to today. */
export function presetRange(
  preset: Exclude<RangePreset, 'custom'>,
  today = todayCn(),
  firstDate: string | null = null,
): DateRange {
  switch (preset) {
    case 'all': {
      const from = firstDate && firstDate < today ? firstDate : today;
      // Never ask for more than the server's window, even if the ledger is older.
      return {
        preset,
        from: spanDays(from, today) > MAX_RANGE_DAYS ? shiftDay(today, 1 - MAX_RANGE_DAYS) : from,
        to: today,
      };
    }
    case 'today':
      return { preset, from: today, to: today };
    case 'yesterday':
      return { preset, from: shiftDay(today, -1), to: shiftDay(today, -1) };
    case 'last7':
      return { preset, from: shiftDay(today, -6), to: today };
    case 'last30':
      return { preset, from: shiftDay(today, -29), to: today };
    case 'thisMonth':
      return { preset, from: monthStart(today), to: today };
    case 'lastMonth': {
      const month = addMonths(today.slice(0, 7), -1);
      return { preset, from: `${month}-01`, to: monthEnd(month) };
    }
  }
}
export function rangeLabel(range: DateRange): string {
  if (range.preset !== 'custom') return PRESETS.find((p) => p.value === range.preset)!.label;
  return range.from === range.to ? short(range.from) : `${short(range.from)} ~ ${short(range.to)}`;
}

/* ---------- date range picker (presets + two-month calendar) ---------- */

function MonthGrid({
  month,
  from,
  to,
  hover,
  pendingStart,
  today,
  onPick,
  onHover,
}: {
  month: string;
  from: string;
  to: string;
  hover: string | null;
  pendingStart: string | null;
  today: string;
  onPick: (day: string) => void;
  onHover: (day: string | null) => void;
}) {
  const first = `${month}-01`;
  const lead = new Date(toUtc(first)).getUTCDay();
  const days = spanDays(first, monthEnd(month));
  const [lo, hi] = pendingStart ? [pendingStart, hover ?? pendingStart].sort() : [from, to];
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => shiftDay(first, i)),
  ];
  return (
    <div className="range-month">
      <div className="range-week">
        {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="range-days" onMouseLeave={() => onHover(null)}>
        {cells.map((day, i) => {
          if (!day) return <span key={`blank-${i}`} />;
          const future = day > today;
          const inRange = day >= lo! && day <= hi!;
          const edge = day === lo || day === hi;
          return (
            <button
              type="button"
              key={day}
              disabled={future}
              className={`${inRange ? 'in-range' : ''} ${edge ? 'edge' : ''} ${day === lo ? 'start' : ''} ${day === hi ? 'end' : ''} ${day === today ? 'today' : ''}`}
              onClick={() => onPick(day)}
              onMouseEnter={() => onHover(day)}
              aria-label={day}
              aria-pressed={edge}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DateRangePicker({
  value,
  firstDate,
  onChange,
}: {
  value: DateRange;
  firstDate: string | null;
  onChange: (range: DateRange) => void;
}) {
  const today = todayCn();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(value.preset === 'custom');
  const [rightMonth, setRightMonth] = useState(value.to.slice(0, 7));
  const [pendingStart, setPendingStart] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [hint, setHint] = useState('');
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  useEffect(() => {
    if (!open) {
      setPendingStart(null);
      setHint('');
      setCustom(value.preset === 'custom');
      setRightMonth(value.to.slice(0, 7));
    }
  }, [open, value]);
  const leftMonth = addMonths(rightMonth, -1);
  function pick(day: string) {
    setCustom(true);
    if (!pendingStart) {
      setPendingStart(day);
      setHint('请选择结束日期');
      return;
    }
    const [from, to] = [pendingStart, day].sort() as [string, string];
    if (spanDays(from, to) > MAX_RANGE_DAYS) {
      setHint(`最多查询 ${MAX_RANGE_DAYS} 天`);
      return;
    }
    setPendingStart(null);
    setHint('');
    onChange({ preset: 'custom', from, to });
    setOpen(false);
  }
  return (
    <div className={`usage-chip usage-picker ${open ? 'open' : ''}`} ref={root}>
      <span>时间维度</span>
      <i />
      <button
        type="button"
        className="usage-picker-btn"
        aria-label="选择时间范围"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((next) => !next)}
      >
        {rangeLabel(value)}
        <ChevronDown size={14} className={open ? 'flip' : ''} />
      </button>
      {open && (
        <div
          className={`range-popover ${custom ? 'with-calendar' : ''}`}
          role="dialog"
          aria-label="选择时间范围"
        >
          <div className="range-presets">
            {PRESETS.map((p) => (
              <button
                type="button"
                key={p.value}
                className={!custom && value.preset === p.value ? 'selected' : ''}
                onClick={() => {
                  onChange(presetRange(p.value, today, firstDate));
                  setOpen(false);
                }}
              >
                {p.label}
                {!custom && value.preset === p.value && <Check size={15} />}
              </button>
            ))}
            <button
              type="button"
              className={custom ? 'selected' : ''}
              onClick={() => {
                setCustom(true);
                setPendingStart(null);
                setHint('请选择开始日期');
              }}
            >
              自定义
              {custom && <Check size={15} />}
            </button>
          </div>
          {custom && (
            <div className="range-calendars">
              <div className="range-nav">
                <button
                  type="button"
                  aria-label="上个月"
                  onClick={() => setRightMonth(addMonths(rightMonth, -1))}
                >
                  <ChevronLeft size={16} />
                </button>
                <strong>{`${leftMonth.slice(0, 4)}年${Number(leftMonth.slice(5))}月`}</strong>
                <strong>{`${rightMonth.slice(0, 4)}年${Number(rightMonth.slice(5))}月`}</strong>
                <button
                  type="button"
                  aria-label="下个月"
                  disabled={rightMonth >= today.slice(0, 7)}
                  onClick={() => setRightMonth(addMonths(rightMonth, 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <div className="range-grids">
                {[leftMonth, rightMonth].map((month) => (
                  <MonthGrid
                    key={month}
                    month={month}
                    from={value.from}
                    to={value.to}
                    hover={hover}
                    pendingStart={pendingStart}
                    today={today}
                    onPick={pick}
                    onHover={setHover}
                  />
                ))}
              </div>
              <div className="range-hint">
                {hint || `${value.from} ~ ${value.to}，共 ${spanDays(value.from, value.to)} 天（北京时间）`}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- stacked cost chart grouped by usage type (model) or API key ---------- */

export type CostGroup = 'model' | 'apiKey';
const PALETTE = [
  'var(--primary)',
  '#22b8cf',
  '#f59f00',
  'var(--chart-purple)',
  '#12b886',
  '#f06595',
  '#868e96',
  '#e8590c',
  'var(--chart-indigo)',
  '#94d82d',
];
const TOKEN_COLORS = ['#0C70F3', '#60B3FE', '#A0DCFD'];
const axisTick = { fill: 'var(--muted)', fontSize: 12 };
const hh = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
/** Axis label of a bar: its hour on a one-day chart, otherwise its day. */
const slotLabel = (p: { date: string; hour?: number }) => (p.hour === undefined ? short(p.date) : hh(p.hour));
/** Tooltip title: 「15:00～16:00」 like the official page, or 「12月13日」. */
const slotTitle = (p: { date: string; hour?: number }) =>
  p.hour === undefined
    ? `${Number(p.date.slice(5, 7))}月${Number(p.date.slice(8))}日`
    : `${hh(p.hour)}～${hh(p.hour + 1)}`;
const compact = (v: number) =>
  new Intl.NumberFormat('zh-CN', {
    notation: v >= 10_000 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(v);

function ChartCursor({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
}: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}) {
  const w = Math.min(72, width);
  return <rect x={x + (width - w) / 2} y={y} width={w} height={height} rx={4} fill="var(--chart-cursor)" />;
}

function CostTooltip({
  active,
  payload,
  currency,
  group,
  colors,
}: {
  active?: boolean;
  payload?: { payload?: UsagePoint }[];
  currency: string;
  group: CostGroup;
  colors: Map<string, string>;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const rows = (group === 'model' ? point.byModel : point.byKey) ?? [];
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__head">
        <strong>{slotTitle(point)}</strong>
        <span>{money(point.cost, currency)}</span>
      </div>
      {rows.length ? (
        <ul>
          {rows.map((k) => (
            <li key={k.keyId}>
              <span className="chart-tooltip__name">
                <i className="swatch" style={{ background: colors.get(k.keyId) }} />
                {k.name}
              </span>
              <span className="chart-tooltip__cost">{money(k.cost, currency)}</span>
              <small>{number(k.requests)} 次</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">{point.hour === undefined ? '当天' : '这一小时'}没有消费</p>
      )}
      <div className="chart-tooltip__foot muted small">
        共 {number(point.requests)} 次请求 · {number(point.inputTokens + point.outputTokens)} tokens
      </div>
    </div>
  );
}

export function CostChart({
  series,
  currency,
  group,
}: {
  series: UsagePoint[];
  currency: string;
  group: CostGroup;
}) {
  const { rows, groups, colors } = useMemo(() => {
    const totals = new Map<string, { name: string; cost: number }>();
    for (const point of series)
      for (const item of (group === 'model' ? point.byModel : point.byKey) ?? []) {
        const t = totals.get(item.keyId) ?? { name: item.name, cost: 0 };
        t.cost += item.cost;
        totals.set(item.keyId, t);
      }
    const groups = [...totals].sort((a, b) => b[1].cost - a[1].cost).map(([id, t]) => ({ id, name: t.name }));
    const colors = new Map(groups.map((g, i) => [g.id, PALETTE[i % PALETTE.length]!]));
    const rows = series.map((point) => {
      const row: Record<string, unknown> = { ...point, slot: slotLabel(point) };
      for (const item of (group === 'model' ? point.byModel : point.byKey) ?? [])
        row[`g:${item.keyId}`] = item.cost;
      return row;
    });
    return { rows, groups, colors };
  }, [series, group]);
  return (
    <>
      <div className="chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="0" vertical={false} stroke="var(--chart-grid)" />
            <XAxis
              dataKey="slot"
              interval="preserveStartEnd"
              axisLine={false}
              tickLine={false}
              tick={axisTick}
              minTickGap={24}
            />
            <YAxis axisLine={false} tickLine={false} tick={axisTick} width={55} />
            <Tooltip
              content={<CostTooltip currency={currency} group={group} colors={colors} />}
              cursor={<ChartCursor />}
            />
            {groups.length ? (
              groups.map((g) => (
                <Bar
                  key={g.id}
                  dataKey={`g:${g.id}`}
                  name={g.name}
                  stackId="cost"
                  fill={colors.get(g.id)}
                  maxBarSize={72}
                  isAnimationActive={false}
                />
              ))
            ) : (
              <Bar dataKey="cost" fill="var(--primary)" maxBarSize={72} isAnimationActive={false} />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {groups.length > 0 && (
        <div className="chart-legend-row">
          {groups.map((g) => (
            <span key={g.id}>
              <i style={{ background: colors.get(g.id) }} />
              {g.name}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

/* ---------- per-model call detail (requests + token split), like the official usage page ---------- */

const TOKEN_KEYS = [
  { key: 'outputTokens', label: '输出' },
  { key: 'cacheHitTokens', label: '输入（命中缓存）' },
  { key: 'cacheMissTokens', label: '输入（未命中缓存）' },
] as const;

function SimpleTooltip({
  active,
  payload,
  rows,
}: {
  active?: boolean;
  payload?: { payload?: Record<string, number | string> }[];
  rows: { key: string; label: string; color: string }[];
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const title = slotTitle({
    date: String(point.date),
    hour: point.hour === undefined ? undefined : Number(point.hour),
  });
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__head">
        <strong>{title}</strong>
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.key}>
            <span className="chart-tooltip__name">
              <i className="swatch" style={{ background: r.color }} />
              {r.label}
            </span>
            <span className="chart-tooltip__cost">{number(Number(point[r.key] ?? 0))}</span>
            <small />
          </li>
        ))}
      </ul>
    </div>
  );
}

const slotted = <T extends { date: string; hour?: number }>(series: T[]) =>
  series.map((p) => ({ ...p, slot: slotLabel(p) }));

function ModelCard({ title, total, children }: { title: string; total: string; children: ReactNode }) {
  return (
    <article className="model-card">
      <div className="model-card-head">
        <span>{title}</span>
        <strong>{total}</strong>
      </div>
      <div className="model-chart">{children}</div>
    </article>
  );
}

export function ModelUsageSection({ models, currency }: { models: ModelUsageSummary[]; currency: string }) {
  if (!models.length) return null;
  const tokenRows = TOKEN_KEYS.map((t, i) => ({ key: t.key, label: t.label, color: TOKEN_COLORS[i]! }));
  return (
    <section className="model-usage">
      {models.map((m) => (
        <div className="model-block" key={m.model}>
          <div className="model-title">
            <h3>{m.model}</h3>
            <span className="muted small">消费 {money(m.cost, currency)}</span>
          </div>
          <div className={`model-grid ${m.inputTokens + m.outputTokens > 0 ? '' : 'single'}`}>
            <ModelCard title="API 请求次数" total={`${number(m.requests)} 次`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={slotted(m.series)} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis
                    dataKey="slot"
                    interval="preserveStartEnd"
                    axisLine={false}
                    tickLine={false}
                    tick={axisTick}
                    minTickGap={20}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={axisTick}
                    width={48}
                    allowDecimals={false}
                    tickFormatter={compact}
                  />
                  <Tooltip
                    content={
                      <SimpleTooltip
                        rows={[{ key: 'requests', label: '请求次数', color: 'var(--primary)' }]}
                      />
                    }
                    cursor={<ChartCursor />}
                  />
                  <Bar
                    dataKey="requests"
                    fill="var(--primary)"
                    maxBarSize={48}
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </ModelCard>
            {m.inputTokens + m.outputTokens > 0 && (
              <ModelCard title="Tokens" total={number(m.inputTokens + m.outputTokens)}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={slotted(m.series)} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                    <XAxis
                      dataKey="slot"
                      interval="preserveStartEnd"
                      axisLine={false}
                      tickLine={false}
                      tick={axisTick}
                      minTickGap={20}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={axisTick}
                      width={48}
                      tickFormatter={compact}
                    />
                    <Tooltip content={<SimpleTooltip rows={tokenRows} />} cursor={<ChartCursor />} />
                    {tokenRows.map((r) => (
                      <Bar
                        key={r.key}
                        dataKey={r.key}
                        name={r.label}
                        stackId="t"
                        fill={r.color}
                        maxBarSize={48}
                        isAnimationActive={false}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
                <div className="chart-legend-row compact">
                  {tokenRows.map((r) => (
                    <span key={r.key}>
                      <i style={{ background: r.color }} />
                      {r.label}
                    </span>
                  ))}
                </div>
              </ModelCard>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

/* ---------- CSV export ---------- */

/** Quotes a cell; text starting like a formula is prefixed so spreadsheets never evaluate it. */
function csvCell(value: string | number): string {
  if (typeof value === 'number') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
/** Daily (or, for one day, hourly) rows of the shown usage, split the same way as the chart. */
export function usageCsv(usage: UsageResponse, currency: string, group: CostGroup): string {
  const when = (p: { date: string; hour?: number }) =>
    p.hour === undefined ? p.date : `${p.date} ${hh(p.hour)}`;
  const head = usage.granularity === 'hour' ? '时段' : '日期';
  const rows: (string | number)[][] =
    group === 'apiKey'
      ? [
          [head, 'API Key', '币种', '消费金额', '请求次数', 'Tokens'],
          ...usage.series.flatMap((point) =>
            (point.byKey ?? []).map((k) => [when(point), k.name, currency, k.cost, k.requests, k.tokens]),
          ),
        ]
      : [
          [
            head,
            '调用类型',
            '币种',
            '消费金额',
            '请求次数',
            '缓存命中输入 Tokens',
            '缓存未命中输入 Tokens',
            '输出 Tokens',
          ],
          ...(usage.models ?? [])
            .flatMap((model) =>
              model.series
                .filter((day) => day.cost > 0 || day.requests > 0)
                .map((day) => [
                  when(day),
                  model.model,
                  currency,
                  day.cost,
                  day.requests,
                  day.cacheHitTokens,
                  day.cacheMissTokens,
                  day.outputTokens,
                ]),
            )
            .sort(
              (a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])),
            ),
        ];
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
export function ExportCsvButton({
  usage,
  currency,
  group,
}: {
  usage: UsageResponse | null;
  currency: string;
  group: CostGroup;
}) {
  return (
    <button
      type="button"
      className="usage-export"
      disabled={!usage}
      title={`按${group === 'apiKey' ? ' API Key ' : '调用类型'}导出每${usage?.granularity === 'hour' ? '小时' : '日'}明细`}
      onClick={() => {
        if (!usage) return;
        // BOM so Excel opens the UTF-8 Chinese headers correctly.
        const blob = new Blob(['\ufeff', usageCsv(usage, currency, group)], {
          type: 'text/csv;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `deepseek-usage-${usage.from}_${usage.to}-${group === 'apiKey' ? 'keys' : 'models'}.csv`;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      <Download size={15} />
      导出 CSV
    </button>
  );
}
