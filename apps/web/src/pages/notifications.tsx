/** 告警与日报: the team Feishu app, alert and daily-report settings, and the send log. */
import { useRef, useState } from 'react';
import { ArrowUpRight, Bell, RefreshCw, ShieldCheck } from 'lucide-react';
import type { FeishuChat, NotificationLog, NotificationSettings } from '@ds-balance/shared';
import { api, dateTime } from '../api';
import { Empty, ErrorBox, Loading, useApp } from '../ui';
import { Select } from '../select';
import { useResource, PageHeader, Retry, Status, useMutation } from './common';
import { TimeInput } from '../pickers';
type NotificationInput = {
  enabled: boolean;
  domain: 'feishu' | 'lark';
  appId: string;
  appSecret: string;
  chatId: string;
  chatName: string;
  dailyEnabled: boolean;
  dailyTime: string;
  timezone: string;
  anomalyEnabled: boolean;
  anomalyMultiplier: number;
  anomalyMinCost: number;
  authAlertEnabled: boolean;
};
function FeishuSettings({
  value,
  busy,
  error,
  onSave,
}: {
  value: NotificationSettings;
  busy: boolean;
  error: string;
  onSave: (body: NotificationInput) => Promise<void>;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [chatId, setChatId] = useState(value.chatId);
  const [chatName, setChatName] = useState(value.chatName);
  const [chats, setChats] = useState<FeishuChat[] | null>(null);
  const [chatsError, setChatsError] = useState('');
  const [loadingChats, setLoadingChats] = useState(false);
  const [sample, setSample] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [sampleError, setSampleError] = useState('');
  const { notify } = useApp();
  async function sendSample() {
    setSample('sending');
    setSampleError('');
    try {
      await api('/admin/notifications/auth-sample', 'POST');
      setSample('sent');
      notify('示例已发送，请到飞书群查看');
    } catch (e) {
      setSample('idle');
      setSampleError((e as Error).message);
    }
  }
  const fields = () => {
    const f = new FormData(form.current!);
    return {
      domain: (String(f.get('domain') || 'feishu') === 'lark' ? 'lark' : 'feishu') as 'feishu' | 'lark',
      appId: String(f.get('appId') || '').trim(),
      appSecret: String(f.get('appSecret') || '').trim(),
    };
  };
  async function loadChats() {
    setLoadingChats(true);
    setChatsError('');
    try {
      const list = await api<FeishuChat[]>('/admin/notifications/chats', 'POST', fields());
      setChats(list);
      if (!list.length)
        setChatsError('机器人还没有加入任何群。请先在飞书群设置里添加该应用的机器人，再重新读取。');
    } catch (e) {
      setChatsError((e as Error).message);
    } finally {
      setLoadingChats(false);
    }
  }
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>
          <Bell size={19} />
          飞书应用设置
        </h2>
        <span className="pill">App ID / Secret</span>
      </div>
      <form
        ref={form}
        className="panel-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void onSave({
            ...fields(),
            chatId: chatId.trim(),
            chatName,
            enabled: f.get('enabled') === 'on',
            dailyEnabled: f.get('dailyEnabled') === 'on',
            dailyTime: String(f.get('dailyTime')),
            timezone: String(f.get('timezone')),
            anomalyEnabled: f.get('anomalyEnabled') === 'on',
            anomalyMultiplier: Number(f.get('anomalyMultiplier')),
            anomalyMinCost: Number(f.get('anomalyMinCost')),
            authAlertEnabled: f.get('authAlertEnabled') === 'on',
          });
        }}
      >
        <label className="switch-row">
          <span>
            <strong>启用告警</strong>
            <small>Key 剩余预算低于阈值时推送；官方接口变更、网络长时间不通导致同步失败时也会提醒</small>
          </span>
          <input type="checkbox" name="enabled" defaultChecked={value.enabled} />
        </label>
        <label className="switch-row">
          <span>
            <strong>官方登录失效提醒</strong>
            <small>
              官方登录 Token 过期或被 DeepSeek 拒绝、余额和用量停止更新时推送，同一账号 12
              小时内最多一次，恢复后再通知一次
            </small>
          </span>
          <input type="checkbox" name="authAlertEnabled" defaultChecked={value.authAlertEnabled} />
        </label>
        <div className="inline-actions">
          <button type="button" onClick={() => void sendSample()} disabled={sample === 'sending'}>
            {sample === 'sending' ? '发送中…' : sample === 'sent' ? '已发送，再发一次' : '发送登录失效示例'}
          </button>
          <small className="muted">用已保存的飞书配置发一张示例卡片，看看提醒长什么样</small>
        </div>
        <ErrorBox error={sampleError} />
        <p className="muted small">
          在飞书开放平台创建企业自建应用，启用「机器人」能力，开通 im:message:send_as_bot 与 im:chat:readonly
          权限并发布版本，然后把机器人拉进接收通知的群。
        </p>
        <div className="form-grid">
          <label>
            平台
            <Select
              name="domain"
              defaultValue={value.domain}
              options={[
                { value: 'feishu', label: '飞书（open.feishu.cn）' },
                { value: 'lark', label: 'Lark（open.larksuite.com）' },
              ]}
            />
          </label>
          <label>
            App ID
            <input
              name="appId"
              defaultValue={value.appId}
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
              value.hasAppSecret ? '已配置，留空保留（更换 App ID 时需重新填写）' : '应用凭证中的 App Secret'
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
                onChange={(e) => {
                  setChatId(e.target.value);
                  setChatName('');
                }}
                autoComplete="off"
                spellCheck={false}
                placeholder={value.chatName ? value.chatName : 'oc_…，或点右侧读取群列表'}
              />
            )}
            <button type="button" onClick={() => void loadChats()} disabled={loadingChats}>
              <RefreshCw size={15} className={loadingChats ? 'spin' : ''} />
              {loadingChats ? '读取中…' : '读取群列表'}
            </button>
          </div>
          {chatName && <small>当前：{chatName}</small>}
        </label>
        <ErrorBox error={chatsError} />
        <div className="form-divider" />
        <label className="switch-row">
          <span>
            <strong>自动发送每日消费报告</strong>
            <small>按币种汇总账号余额与 Key 消费</small>
          </span>
          <input name="dailyEnabled" type="checkbox" defaultChecked={value.dailyEnabled} />
        </label>
        <div className="form-grid">
          <label>
            发送时间
            <TimeInput name="dailyTime" ariaLabel="发送时间" required defaultValue={value.dailyTime} />
          </label>
          <label>
            时区
            <Select
              name="timezone"
              defaultValue={value.timezone}
              options={[
                { value: 'Asia/Shanghai', label: 'Asia/Shanghai（北京时间）' },
                { value: 'UTC', label: 'UTC' },
                ...(['Asia/Shanghai', 'UTC'].includes(value.timezone)
                  ? []
                  : [{ value: value.timezone, label: value.timezone }]),
              ]}
            />
          </label>
        </div>
        <div className="form-divider" />
        <label className="switch-row">
          <span>
            <strong>用量异常提醒</strong>
            <small>
              监控中的 Key 今日消费达到近 7 天日均的指定倍数时推送，每个 Key
              每天最多一次。需同时开启上方「启用告警」
            </small>
          </span>
          <input name="anomalyEnabled" type="checkbox" defaultChecked={value.anomalyEnabled} />
        </label>
        <div className="form-grid">
          <label>
            倍数阈值
            <input
              name="anomalyMultiplier"
              type="number"
              min="1.5"
              max="100"
              step="0.5"
              required
              defaultValue={value.anomalyMultiplier}
            />
          </label>
          <label>
            最低金额 <small>（今日消费低于此值不提醒）</small>
            <input
              name="anomalyMinCost"
              type="number"
              min="0"
              step="0.01"
              required
              defaultValue={value.anomalyMinCost}
            />
          </label>
        </div>
        <ErrorBox error={error} />
        <div className="form-actions">
          <button className="primary" disabled={busy}>
            {busy ? '处理中…' : '保存设置'}
          </button>
        </div>
      </form>
    </section>
  );
}
export function NotificationsPage() {
  const resource = useResource<NotificationSettings>('/admin/notifications');
  const logs = useResource<NotificationLog[]>('/admin/notifications/logs');
  const mutation = useMutation();
  const { notify } = useApp();
  const [action, setAction] = useState('');
  async function send(kind: 'test' | 'daily') {
    setAction(kind);
    await mutation.run(async () => {
      await api(`/admin/notifications/${kind}`, 'POST');
      notify(kind === 'test' ? '测试消息已发送' : '日报已发送');
      await Promise.all([resource.reload(), logs.reload()]);
    });
    setAction('');
  }
  return (
    <>
      <PageHeader
        title="告警与日报"
        subtitle="通过飞书自建应用的机器人推送低余额、用量异常和官方登录失效告警，并每日自动发送消费报告。"
      />
      <Retry error={resource.error} reload={resource.reload} />
      {resource.loading && !resource.data ? (
        <Loading />
      ) : (
        resource.data && (
          <div className="settings-grid">
            <FeishuSettings
              key={
                resource.data.lastNotificationAt +
                String(resource.data.enabled) +
                resource.data.appId +
                resource.data.chatId +
                resource.data.dailyTime +
                String(resource.data.anomalyEnabled) +
                resource.data.anomalyMultiplier +
                resource.data.anomalyMinCost +
                String(resource.data.authAlertEnabled)
              }
              value={resource.data}
              busy={mutation.busy}
              error={mutation.error}
              onSave={(body) =>
                mutation.run(async () => {
                  await api('/admin/notifications', 'PUT', body);
                  notify('通知设置已保存');
                  await resource.reload();
                })
              }
            />
            <section className="panel">
              <div className="panel-heading">
                <h2>通知状态</h2>
                <ShieldCheck className="purple" size={20} />
              </div>
              <div className="panel-form">
                <div className="info-row">
                  <span>最近发送</span>
                  <strong>
                    {resource.data.lastNotificationAt
                      ? dateTime(resource.data.lastNotificationAt)
                      : '尚未发送'}
                  </strong>
                </div>
                <div className="info-row">
                  <span>最近日报日期</span>
                  <strong>{resource.data.lastDailyDate || '尚未发送'}</strong>
                </div>
                <ErrorBox error={resource.data.lastError || ''} />
                <p className="muted small">
                  先保存设置，再发送测试消息检查应用机器人能否在群里发言。手动发送日报将立即触发真实通知。
                </p>
                <div className="stack-actions">
                  <button disabled={mutation.busy} onClick={() => void send('test')}>
                    <Bell size={16} />
                    {action === 'test' ? '发送中…' : '发送测试消息'}
                  </button>
                  <button disabled={mutation.busy} onClick={() => void send('daily')}>
                    <ArrowUpRight size={16} />
                    {action === 'daily' ? '发送中…' : '立即发送今日日报'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )
      )}
      <section className="panel space-top">
        <div className="panel-heading">
          <h2>通知记录</h2>
          <button className="icon-button" aria-label="刷新通知记录" onClick={() => void logs.reload()}>
            <RefreshCw size={16} />
          </button>
        </div>
        <Retry error={logs.error} reload={logs.reload} />
        {logs.loading && !logs.data ? (
          <Loading />
        ) : logs.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>类型</th>
                  <th>状态</th>
                  <th>详情</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {logs.data.map((l) => (
                  <tr key={l.id}>
                    <td>
                      {(
                        {
                          daily: '每日消费报告',
                          test: '测试消息',
                          alert: '低余额告警',
                          balance: '低余额告警',
                          sync_error: '官方同步失败',
                          auth_expired: '官方登录失效',
                          auth_sample: '官方登录失效（示例）',
                          upstream_changed: '官方接口变更',
                          anomaly: '用量异常',
                          sync_ok: '官方同步恢复',
                          portal_daily: '用户端 · 用量日报',
                          portal_balance: '用户端 · 余额预警',
                          portal_test: '用户端 · 测试消息',
                        } as Record<string, string>
                      )[l.kind] ?? l.kind}
                    </td>
                    <td>
                      <Status
                        ok={l.status === 'success' || l.status === 'ok' || l.status === 'sent'}
                        text={l.status}
                      />
                    </td>
                    <td className="wrap-cell">{l.message}</td>
                    <td>{dateTime(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="暂无通知记录" text="保存飞书应用设置后，可发送测试消息验证接入。" />
        )}
      </section>
    </>
  );
}
