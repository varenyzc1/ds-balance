/** 官方账号: connect DeepSeek accounts (password, browser login or token) and sync them. */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CreditCard, KeyRound, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { Account, OfficialUsageResponse, SyncResult } from '@ds-balance/shared';
import { api, dateTime, money, number } from '../api';
import { Empty, ErrorBox, Loading, Modal, useApp } from '../ui';
import { Select } from '../select';
import { DateInput } from '../pickers';
import {
  useResource,
  PageHeader,
  Retry,
  Status,
  useMutation,
  todayShanghai,
  earliestTracking,
  syncErrorLabel,
  syncErrorText,
} from './common';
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
                          : syncErrorLabel[a.syncErrorKind ?? 'other']
                    }
                  />
                  <span className="small muted">{a.hasUserToken ? 'Token 已接入' : '未配置用户 Token'}</span>
                </div>
                <div className="account-meta small muted">
                  <span>记账起始日</span>
                  <span>{a.trackingFrom.slice(0, 10)}（北京时间）</span>
                </div>
                {a.syncStatus === 'error' ? (
                  <ErrorBox error={syncErrorText(a)} />
                ) : (
                  a.syncError && <ErrorBox error={a.syncError} />
                )}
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
          <DateInput
            name="trackingFrom"
            ariaLabel="记账起始日期"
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
