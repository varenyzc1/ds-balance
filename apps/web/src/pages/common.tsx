/** Shared hooks and small components for the admin pages. */
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Account, SyncErrorKind } from '@ds-balance/shared';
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
/** Short status for an account whose last sync failed, by what the admin has to do about it. */
export const syncErrorLabel: Record<SyncErrorKind, string> = {
  auth: '登录已失效',
  schema: '官方接口可能已变更',
  network: '暂时连不上官方',
  other: '同步异常',
};
const syncErrorAdvice: Record<SyncErrorKind, string> = {
  auth: '请编辑该账号重新登录 DeepSeek 后保存。',
  schema:
    'DeepSeek 返回的数据格式和本程序预期不一致，为避免记错账已暂停同步。重新登录一般无法解决，请升级 DeepSeek Balance 到最新版本；已是最新版本请到项目仓库反馈。',
  network: '系统会按同步周期自动重试；长时间未恢复请检查服务器网络。',
  other: '请检查账号设置与官方接口状态。',
};
export function syncErrorText(account: Pick<Account, 'name' | 'syncError' | 'syncErrorKind'>): string {
  const kind = account.syncErrorKind ?? 'other';
  return `官方账号「${account.name}」${syncErrorLabel[kind]}：${account.syncError || '同步失败'}。${syncErrorAdvice[kind]}当前余额与消费可能尚未更新。`;
}
