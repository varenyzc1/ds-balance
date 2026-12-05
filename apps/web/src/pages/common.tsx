/** Shared hooks and small components for the admin pages. */
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api';
import { ErrorBox, useApp } from '../ui';
export function useResource<T>(path: string) {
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
export function PageHeader({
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
export function Retry({ error, reload }: { error: string; reload: () => unknown }) {
  return error ? (
    <div className="retry">
      <ErrorBox error={error} />
      <button onClick={() => reload()}>重试</button>
    </div>
  ) : null;
}
export function Status({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span className={`status ${ok ? 'ok' : 'bad'}`}>
      <i />
      {text}
    </span>
  );
}
/** Whether a key can be looked up on the user portal. */
export function useMutation() {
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
export const todayShanghai = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export const earliestTracking = () => {
  const date = new Date(`${todayShanghai()}T00:00:00+08:00`);
  date.setUTCDate(date.getUTCDate() - 365);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
};
