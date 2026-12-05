import React, { createContext, useContext, useEffect, useRef } from 'react';
import { Activity, CircleAlert, RefreshCw, X } from 'lucide-react';
import type { SessionResponse } from '@ds-balance/shared';
type AppContextType = {
  session: SessionResponse;
  notify: (message: string, error?: boolean) => void;
};
export const AppContext = createContext<AppContextType | null>(null);
export function useApp() {
  return useContext(AppContext)!;
}
export function ErrorBox({ error }: { error: string }) {
  return error ? (
    <div className="error" role="alert">
      <CircleAlert size={18} />
      <span>{error}</span>
    </div>
  ) : null;
}
export function Empty({
  title = '暂无数据',
  text = '完成账号接入与 Key 分配后，数据会显示在这里。',
}: {
  title?: string;
  text?: string;
}) {
  return (
    <div className="empty">
      <Activity size={30} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(
        dialog.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([type="hidden"]):not([data-select-proxy]), select:not([disabled]), textarea:not([disabled]), a[href]',
        ) ?? [],
      );
    // Self-drawn selects render hidden/proxy inputs; skip those and treat their trigger as a field.
    const firstInput = dialog.current?.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([data-select-proxy]), select, textarea, .ds-select-trigger',
    );
    (firstInput || focusable()[0])?.focus();
    const listener = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key === 'Tab') {
        const nodes = focusable();
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', listener);
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', listener);
      document.body.style.overflow = old;
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="panel-heading">
          <h2>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={20} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
export function Loading() {
  return (
    <div className="loading" role="status">
      <RefreshCw className="spin" size={22} />
      正在加载工作台…
    </div>
  );
}
