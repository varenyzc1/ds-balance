import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

/**
 * Self-drawn replacements for <select> and <input list>/<datalist>.
 * The list is portaled to <body> with fixed positioning so modals (overflow: auto) never clip it,
 * and keyboard handling stops propagation so Escape closes the list, not the surrounding modal.
 */
export interface SelectOption {
  value: string;
  label: ReactNode;
  /** Plain text used for type-ahead and filtering; defaults to label when it is a string. */
  text?: string;
  hint?: ReactNode;
  disabled?: boolean;
}

/** Fixed position under (or above) the anchor; at least minWidth wide, at most maxHeight tall. */
export function usePopoverPosition(
  anchor: React.RefObject<HTMLElement | null>,
  open: boolean,
  minWidth = 0,
  maxHeight = 300,
) {
  const [style, setStyle] = useState<React.CSSProperties>();
  const update = useCallback(() => {
    const el = anchor.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const placeAbove = below < Math.min(maxHeight, 180) && above > below;
    const width = Math.max(rect.width, minWidth);
    setStyle({
      position: 'fixed',
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      width,
      maxHeight: Math.max(0, Math.min(maxHeight, placeAbove ? above : below)),
      ...(placeAbove ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    });
  }, [anchor, minWidth, maxHeight]);
  useLayoutEffect(() => {
    if (!open) {
      setStyle(undefined);
      return;
    }
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, update]);
  return style;
}

export function useOutsideClose(
  refs: React.RefObject<HTMLElement | null>[],
  open: boolean,
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (refs.some((ref) => ref.current?.contains(event.target as Node))) return;
      close();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, close, refs]);
}

const textOf = (option: SelectOption) =>
  option.text ?? (typeof option.label === 'string' ? option.label : option.value);

function OptionList({
  id,
  options,
  value,
  active,
  style,
  listRef,
  empty,
  onPick,
  onHover,
}: {
  id: string;
  options: SelectOption[];
  value: string;
  active: number;
  style: React.CSSProperties;
  listRef: React.RefObject<HTMLUListElement | null>;
  empty?: ReactNode;
  onPick: (option: SelectOption) => void;
  onHover: (index: number) => void;
}) {
  useEffect(() => {
    const list = listRef.current;
    const option = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!list || !option) return;
    const top = list.getBoundingClientRect().top + list.clientTop;
    const bottom = top + list.clientHeight;
    const rect = option.getBoundingClientRect();
    // Keep keyboard navigation inside the popup instead of scrolling its anchor out of view.
    if (rect.top < top) list.scrollTop += rect.top - top;
    else if (rect.bottom > bottom) list.scrollTop += rect.bottom - bottom;
  }, [active, listRef]);
  return createPortal(
    <ul className="ds-select-list" role="listbox" id={id} style={style} ref={listRef}>
      {options.length ? (
        options.map((option, index) => (
          <li
            key={option.value}
            id={`${id}-${index}`}
            role="option"
            data-index={index}
            aria-selected={option.value === value}
            aria-disabled={option.disabled || undefined}
            className={`${index === active ? 'active' : ''} ${option.value === value ? 'selected' : ''} ${option.disabled ? 'disabled' : ''}`}
            // mousedown keeps focus on the trigger/input instead of blurring it first
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => !option.disabled && onPick(option)}
            onMouseEnter={() => onHover(index)}
          >
            <span className="ds-select-label">
              {option.label}
              {option.hint && <small>{option.hint}</small>}
            </span>
            {option.value === value && <Check size={15} />}
          </li>
        ))
      ) : (
        <li className="ds-select-empty">{empty ?? '没有可选项'}</li>
      )}
    </ul>,
    document.body,
  );
}

const nextEnabled = (options: SelectOption[], from: number, step: 1 | -1) => {
  for (let i = 1; i <= options.length; i++) {
    const index = (from + step * i + options.length) % options.length;
    if (!options[index]!.disabled) return index;
  }
  return from;
};

export function Select({
  value: controlled,
  defaultValue = '',
  onChange,
  options,
  name,
  placeholder = '请选择',
  required,
  disabled,
  id,
  ariaLabel,
}: {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: SelectOption[];
  name?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
}) {
  const [inner, setInner] = useState(defaultValue);
  const value = controlled ?? inner;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [invalid, setInvalid] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const style = usePopoverPosition(trigger, open);
  const close = useCallback(() => setOpen(false), []);
  const refs = useMemo(() => [trigger, list], []);
  useOutsideClose(refs, open, close);
  const selected = options.find((o) => o.value === value);
  const typed = useRef({ text: '', at: 0 });

  function openList() {
    if (disabled) return;
    const index = options.findIndex((o) => o.value === value);
    setActive(index >= 0 ? index : nextEnabled(options, -1, 1));
    setOpen(true);
  }
  function pick(option: SelectOption) {
    if (controlled === undefined) setInner(option.value);
    setInvalid(false);
    onChange?.(option.value);
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function onKeyDown(e: ReactKeyboardEvent) {
    if (disabled) return;
    const key = e.key;
    if (key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation(); // keep the surrounding modal open
      setOpen(false);
      return;
    }
    if (key === 'Tab') return setOpen(false);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) e.preventDefault();
    if (!open && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) return openList();
    if (!open) return;
    if (key === 'ArrowDown') setActive((i) => nextEnabled(options, i, 1));
    else if (key === 'ArrowUp') setActive((i) => nextEnabled(options, i < 0 ? options.length : i, -1));
    else if (key === 'Home') setActive(nextEnabled(options, -1, 1));
    else if (key === 'End') setActive(nextEnabled(options, options.length, -1));
    else if ((key === 'Enter' || key === ' ') && options[active]) pick(options[active]!);
    else if (key.length === 1) {
      // type-ahead: jump to the first option starting with what was typed
      const now = Date.now();
      typed.current = {
        text: (now - typed.current.at < 600 ? typed.current.text : '') + key.toLowerCase(),
        at: now,
      };
      const index = options.findIndex(
        (o) => !o.disabled && textOf(o).toLowerCase().startsWith(typed.current.text),
      );
      if (index >= 0) setActive(index);
    }
  }
  return (
    <div
      className={`ds-select ${open ? 'open' : ''} ${disabled ? 'disabled' : ''} ${invalid ? 'invalid' : ''}`}
    >
      <button
        type="button"
        ref={trigger}
        id={id}
        className="ds-select-trigger"
        role="combobox"
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
      >
        <span className={selected ? '' : 'placeholder'}>{selected ? selected.label : placeholder}</span>
        <ChevronDown size={16} />
      </button>
      {name && <input type="hidden" name={name} value={value} />}
      {required && (
        // Invisible proxy so the browser's form validation still blocks an empty required choice.
        <input
          className="ds-select-proxy"
          data-select-proxy=""
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => {}}
          onInvalid={(e) => {
            // Replace the browser bubble (which would point at this invisible proxy) with our own hint.
            e.preventDefault();
            setInvalid(true);
            trigger.current?.focus();
          }}
        />
      )}
      {invalid && (
        <span className="ds-select-error" role="alert">
          {placeholder}
        </span>
      )}
      {open && style && (
        <OptionList
          id={listId}
          options={options}
          value={value}
          active={active}
          style={style}
          listRef={list}
          onPick={pick}
          onHover={setActive}
        />
      )}
    </div>
  );
}

/** Free text input with self-drawn suggestions (replaces <input list> + <datalist>). */
export function Combobox({
  name,
  defaultValue = '',
  options,
  placeholder,
  required,
  id,
  openSignal,
}: {
  name: string;
  defaultValue?: string;
  options: SelectOption[];
  placeholder?: string;
  required?: boolean;
  id?: string;
  /** Change this value to pop the suggestions open (e.g. after loading them). */
  openSignal?: unknown;
}) {
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [filtering, setFiltering] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const style = usePopoverPosition(wrap, open);
  const close = useCallback(() => setOpen(false), []);
  const refs = useMemo(() => [wrap, list], []);
  useOutsideClose(refs, open, close);
  const shown = useMemo(() => {
    const q = value.trim().toLowerCase();
    return filtering && q ? options.filter((o) => textOf(o).toLowerCase().includes(q)) : options;
  }, [options, value, filtering]);
  useEffect(() => {
    if (openSignal === undefined || !options.length) return;
    setFiltering(false);
    setActive(-1);
    setOpen(true);
    input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal]);
  function pick(option: SelectOption) {
    setValue(option.value);
    setFiltering(false);
    setOpen(false);
    input.current?.focus();
  }
  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (!options.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(0);
        return;
      }
      if (!shown.length) return;
      setActive((i) =>
        e.key === 'ArrowDown' ? (i + 1) % shown.length : (i - 1 + shown.length) % shown.length,
      );
    } else if (e.key === 'Enter' && open && shown[active]) {
      e.preventDefault(); // pick the suggestion instead of submitting the form
      pick(shown[active]!);
    } else if (e.key === 'Tab') setOpen(false);
  }
  return (
    <div className={`ds-combobox ${open ? 'open' : ''}`} ref={wrap}>
      <input
        ref={input}
        id={id}
        name={name}
        value={value}
        required={required}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          setFiltering(true);
          setActive(0);
          if (options.length) setOpen(true);
        }}
        onFocus={() => options.length && !open && setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {options.length > 0 && (
        <button
          type="button"
          tabIndex={-1}
          className="ds-combobox-toggle"
          aria-label="显示可选项"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setFiltering(false);
            setOpen((o) => !o);
            input.current?.focus();
          }}
        >
          <ChevronDown size={16} />
        </button>
      )}
      {open && style && options.length > 0 && (
        <OptionList
          id={listId}
          options={shown}
          value={value}
          active={active}
          style={style}
          listRef={list}
          empty="没有匹配的选项，可直接使用输入的内容"
          onPick={pick}
          onHover={setActive}
        />
      )}
    </div>
  );
}
