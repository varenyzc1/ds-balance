import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  InputHTMLAttributes,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock } from 'lucide-react';
import { stepValue } from '@ds-balance/shared';
import { usePopoverPosition, useOutsideClose } from './select';

/**
 * Self-drawn replacements for <input type="date"> and <input type="time">, styled like Select and
 * usable in plain forms: the value travels in a hidden input named `name`.
 */
const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const shiftDay = (day: string, n: number) => new Date(toUtc(day) + n * 86_400_000).toISOString().slice(0, 10);
const addMonths = (month: string, n: number) => {
  const d = new Date(toUtc(`${month}-01`));
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const daysIn = (month: string) => Number(shiftDay(`${addMonths(month, 1)}-01`, -1).slice(8));
const todayCn = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const dayLabel = (day: string) => `${day.slice(0, 4)}年${Number(day.slice(5, 7))}月${Number(day.slice(8))}日`;

/** Keeps the browser's required-field check, pointing it at our trigger. */
function RequiredProxy({ value, onInvalid }: { value: string; onInvalid: () => void }) {
  return (
    <input
      className="ds-select-proxy"
      tabIndex={-1}
      aria-hidden="true"
      required
      value={value}
      onChange={() => {}}
      onInvalid={(e) => {
        e.preventDefault();
        onInvalid();
      }}
    />
  );
}

export function DateInput({
  name,
  defaultValue = '',
  min,
  max,
  required,
  ariaLabel,
}: {
  name: string;
  defaultValue?: string;
  min?: string;
  max?: string;
  required?: boolean;
  ariaLabel?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState((defaultValue || max || todayCn()).slice(0, 7));
  const [invalid, setInvalid] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const refs = useMemo(() => [trigger, pop], []);
  const style = usePopoverPosition(trigger, open, 300, 420);
  useOutsideClose(refs, open, () => setOpen(false));
  const today = todayCn();
  const allowed = (day: string) => (!min || day >= min) && (!max || day <= max);
  const first = `${month}-01`;
  const lead = new Date(toUtc(first)).getUTCDay();
  const cells = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: daysIn(month) }, (_, i) => shiftDay(first, i)),
  ];
  function pick(day: string) {
    setValue(day);
    setInvalid(false);
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  }
  return (
    <div className={`ds-select ${open ? 'open' : ''} ${invalid ? 'invalid' : ''}`} onKeyDown={onKeyDown}>
      <button
        type="button"
        ref={trigger}
        className="ds-select-trigger"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!open) setMonth((value || max || today).slice(0, 7));
          setOpen(!open);
        }}
      >
        <span className={value ? '' : 'placeholder'}>{value ? dayLabel(value) : '选择日期'}</span>
        <CalendarDays size={16} />
      </button>
      <input type="hidden" name={name} value={value} />
      {required && <RequiredProxy value={value} onInvalid={() => setInvalid(true)} />}
      {open &&
        style &&
        createPortal(
          <div className="ds-picker-pop" style={style} ref={pop} role="dialog" aria-label="选择日期">
            <div className="ds-cal-nav">
              <button
                type="button"
                aria-label="上个月"
                disabled={!!min && month <= min.slice(0, 7)}
                onClick={() => setMonth(addMonths(month, -1))}
              >
                <ChevronLeft size={16} />
              </button>
              <strong>{`${month.slice(0, 4)}年${Number(month.slice(5))}月`}</strong>
              <button
                type="button"
                aria-label="下个月"
                disabled={!!max && month >= max.slice(0, 7)}
                onClick={() => setMonth(addMonths(month, 1))}
              >
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="ds-cal-week">
              {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <div className="ds-cal-days">
              {cells.map((day, i) =>
                day ? (
                  <button
                    type="button"
                    key={day}
                    disabled={!allowed(day)}
                    className={`${day === value ? 'selected' : ''} ${day === today ? 'today' : ''}`}
                    aria-label={day}
                    aria-pressed={day === value}
                    onClick={() => pick(day)}
                  >
                    {Number(day.slice(8))}
                  </button>
                ) : (
                  <span key={`blank-${i}`} />
                ),
              )}
            </div>
            <div className="ds-cal-foot">
              <button type="button" disabled={!allowed(today)} onClick={() => pick(today)}>
                今天
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Hours and minutes in two scrolling columns; minutes in steps of 5 (plus the current value's). */
export function TimeInput({
  name,
  defaultValue = '09:00',
  required,
  ariaLabel,
}: {
  name: string;
  defaultValue?: string;
  required?: boolean;
  ariaLabel?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const refs = useMemo(() => [trigger, pop], []);
  const style = usePopoverPosition(trigger, open, 180, 280);
  useOutsideClose(refs, open, () => setOpen(false));
  const [hour = '09', minute = '00'] = value.split(':');
  const minutes = [...new Set([...Array.from({ length: 12 }, (_, i) => pad(i * 5)), minute])].sort();
  const set = (h: string, m: string) => {
    setValue(`${h}:${m}`);
    setInvalid(false);
  };
  /** Scrolls the chosen entry of each column into view when the popover opens. */
  const centre = (el: HTMLElement | null) => {
    const chosen = el?.querySelector<HTMLElement>('.selected');
    if (el && chosen) el.scrollTop = chosen.offsetTop - el.clientHeight / 2 + chosen.clientHeight / 2;
  };
  return (
    <div
      className={`ds-select ${open ? 'open' : ''} ${invalid ? 'invalid' : ''}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="ds-select-trigger"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className={value ? '' : 'placeholder'}>{value || '选择时间'}</span>
        <Clock size={16} />
      </button>
      <input type="hidden" name={name} value={value} />
      {required && <RequiredProxy value={value} onInvalid={() => setInvalid(true)} />}
      {open &&
        style &&
        createPortal(
          <div
            className="ds-picker-pop ds-time-pop"
            style={style}
            ref={pop}
            role="dialog"
            aria-label="选择时间"
          >
            <div className="ds-time-cols">
              <div className="ds-time-col" ref={centre} aria-label="时">
                {Array.from({ length: 24 }, (_, h) => pad(h)).map((h) => (
                  <button
                    type="button"
                    key={h}
                    className={h === hour ? 'selected' : ''}
                    onClick={() => set(h, minute)}
                  >
                    {h}
                  </button>
                ))}
              </div>
              <div className="ds-time-col" ref={centre} aria-label="分">
                {minutes.map((m) => (
                  <button
                    type="button"
                    key={m}
                    className={m === minute ? 'selected' : ''}
                    onClick={() => {
                      set(hour, m);
                      setOpen(false);
                      trigger.current?.focus({ preventScroll: true });
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * <input type="number"> with self-drawn step buttons instead of the browser's spinner. The native input
 * stays (uncontrolled, in the form, with its min/max/step checks); the buttons and ↑/↓ move it by
 * `increment` (default: step, or 1), so a money field can validate to 0.0001 yet step by whole yuan.
 * Hold a button to keep stepping.
 */
export function NumberInput({
  increment,
  className,
  onInput,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { increment?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [edge, setEdge] = useState({ min: false, max: false });
  const bounds = () => ({
    min: props.min === undefined ? undefined : String(props.min),
    max: props.max === undefined ? undefined : String(props.max),
    step: props.step === undefined ? undefined : String(props.step),
  });
  const by = increment ?? (props.step && props.step !== 'any' ? Number(props.step) : 1);
  const measure = () => {
    const el = input.current;
    if (!el) return;
    const value = el.value === '' ? NaN : Number(el.value);
    setEdge({
      min: el.min !== '' && value <= Number(el.min),
      max: el.max !== '' && value >= Number(el.max),
    });
  };
  useEffect(measure, [props.min, props.max]);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const step = (up: boolean) => {
    const el = input.current;
    if (!el || el.disabled || el.readOnly) return false;
    const next = stepValue(el.value, up, { by, ...bounds() });
    if (next === null) return false;
    el.value = next;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    measure();
    return true;
  };
  const press = (up: boolean) => (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault(); // keep focus (and the caret) in the field
    input.current?.focus({ preventScroll: true });
    stop();
    if (!step(up)) return;
    const repeat = (delay: number) => {
      timer.current = setTimeout(() => {
        if (step(up)) repeat(Math.max(40, delay * 0.8));
      }, delay);
    };
    repeat(400);
  };
  return (
    <div className={`ds-number ${className ?? ''}`}>
      <input
        {...props}
        ref={input}
        type="number"
        onInput={(e) => {
          measure();
          onInput?.(e);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            step(e.key === 'ArrowUp');
          }
          props.onKeyDown?.(e);
        }}
        // The browser would otherwise step a focused number field on scroll.
        onWheel={(e) => e.currentTarget.blur()}
      />
      <div className="ds-number-steps" aria-hidden="true">
        {([true, false] as const).map((up) => (
          <button
            key={String(up)}
            type="button"
            tabIndex={-1}
            disabled={props.disabled || (up ? edge.max : edge.min)}
            onPointerDown={press(up)}
            onPointerUp={stop}
            onPointerLeave={stop}
            onPointerCancel={stop}
            onClick={(e) => e.preventDefault()}
          >
            {up ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        ))}
      </div>
    </div>
  );
}
