/** 系统设置: sync interval, log retention and the audit log. */
import { useState } from 'react';
import { Copy, Download, Puzzle, RefreshCw, Trash2 } from 'lucide-react';
import type { AccessToken, AccessTokenCreated, AppSettings, AuditEntry } from '@ds-balance/shared';
import { api, dateTime, number } from '../api';
import { Empty, ErrorBox, Loading, Modal, useApp } from '../ui';
import { ThemePicker } from '../theme';
import { useResource, PageHeader, Retry, useMutation } from './common';
import { NumberInput } from '../pickers';
export function SettingsPage() {
  const resource = useResource<AppSettings>('/admin/settings');
  const audit = useResource<AuditEntry[]>('/admin/audit');
  const mutation = useMutation();
  const { notify } = useApp();
  return (
    <>
      <PageHeader title="系统设置" subtitle="设置同步频率与通知、审计日志保留时间，查看团队操作记录。" />
      <section className="panel settings-panel appearance-panel" aria-labelledby="appearance-heading">
        <div className="panel-heading">
          <div>
            <h2 id="appearance-heading">外观</h2>
            <p>主题偏好保存在当前浏览器，管理端和用户端共用。</p>
          </div>
          <ThemePicker />
        </div>
      </section>
      <Retry error={resource.error} reload={resource.reload} />
      {resource.data && (
        <section className="panel settings-panel">
          <div className="panel-heading">
            <h2>同步与存储</h2>
            <RefreshCw size={19} className="purple" />
          </div>
          <form
            className="panel-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void mutation.run(async () => {
                await api('/admin/settings', 'PUT', {
                  syncIntervalMinutes: Number(f.get('syncIntervalMinutes')),
                  retentionDays: Number(f.get('retentionDays')),
                });
                notify('系统设置已保存');
                await resource.reload();
              });
            }}
          >
            <div className="form-grid">
              <label>
                自动同步间隔（分钟）
                <NumberInput
                  name="syncIntervalMinutes"
                  increment={5}
                  required
                  min="5"
                  max="1440"
                  step="1"
                  defaultValue={resource.data.syncIntervalMinutes}
                />
              </label>
              <label>
                通知与审计日志保留天数
                <NumberInput
                  name="retentionDays"
                  required
                  min="30"
                  max="3650"
                  step="1"
                  defaultValue={resource.data.retentionDays}
                />
              </label>
            </div>
            <p className="field-help">
              同步将访问官方接口，间隔为 5 至 1440
              分钟。通知与审计日志到期清理；消费历史永久保留，保证预算计算准确。
            </p>
            <ErrorBox error={mutation.error} />
            <button className="primary" disabled={mutation.busy}>
              {mutation.busy ? '保存中…' : '保存设置'}
            </button>
          </form>
        </section>
      )}
      {resource.loading && !resource.data && <Loading />}
      <ExtensionPanel />
      <section className="panel space-top">
        <div className="panel-heading">
          <h2>操作审计</h2>
          <button className="icon-button" aria-label="刷新操作审计" onClick={() => void audit.reload()}>
            <RefreshCw size={16} />
          </button>
        </div>
        <Retry error={audit.error} reload={audit.reload} />
        {audit.loading && !audit.data ? (
          <Loading />
        ) : audit.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>操作人</th>
                  <th>操作</th>
                  <th>详情</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {audit.data.map((a) => (
                  <tr key={a.id}>
                    <td>{a.actor}</td>
                    <td>
                      <span className="pill">{a.action}</span>
                    </td>
                    <td className="wrap-cell">{a.detail}</td>
                    <td>{dateTime(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="暂无操作记录" text="管理员执行配置变更后，记录会显示在这里。" />
        )}
      </section>
    </>
  );
}
/** The browser extension for platform.deepseek.com: download, setup steps and its access tokens. */
function ExtensionPanel() {
  const tokens = useResource<AccessToken[]>('/admin/access-tokens');
  const mutation = useMutation();
  const { notify } = useApp();
  const [created, setCreated] = useState<AccessTokenCreated | null>(null);
  const [revoking, setRevoking] = useState<AccessToken | null>(null);
  const server = window.location.origin;
  const copy = (text: string, what: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => notify(`${what}已复制`),
      () => notify('复制失败，请手动选中复制', true),
    );
  return (
    <section className="panel settings-panel space-top" aria-labelledby="extension-heading">
      <div className="panel-heading">
        <div>
          <h2 id="extension-heading">浏览器插件</h2>
          <p>在 DeepSeek 开放平台的 API Key 旁直接查看和管理归属、预算与余量，并一键更新官方登录 Token。</p>
        </div>
        <Puzzle size={19} className="purple" />
      </div>
      <div className="panel-form">
        {window.location.protocol === 'http:' &&
          !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname) && (
            <p className="demo-banner" role="note">
              当前通过 http 访问：登录密码、会话、插件访问令牌和官方登录 Token 都以明文经过网络。建议先配置
              HTTPS（域名 + 证书），并把 COOKIE_SECURE 设为 true。
            </p>
          )}
        <ol className="extension-steps">
          <li>
            <a className="button-link" href="/admin/downloads/ds-balance-extension.zip" download>
              <Download size={15} />
              下载插件
            </a>
            ，解压到一个固定的文件夹。
          </li>
          <li>
            在 Chrome 或 Edge 打开 <code>chrome://extensions</code>
            ，打开右上角「开发者模式」，点「加载已解压的扩展程序」，选择解压出来的
            <code>ds-balance-extension</code> 文件夹。
          </li>
          <li>
            点浏览器工具栏里的插件图标打开设置，填写服务地址
            <button type="button" className="text-button" onClick={() => copy(server, '服务地址')}>
              <code>{server}</code> <Copy size={13} />
            </button>
            和下面生成的访问令牌。
          </li>
          <li>登录 platform.deepseek.com，API Key 旁会出现预算标注，页面右下角有 DS Balance 面板。</li>
          <li>
            更新：有新版本时，面板会提示「立即更新」。第一次需要选择插件所在的文件夹并允许修改，之后点一下就会自动下载、校验、覆盖并重新加载插件。
          </li>
        </ol>
        <form
          className="inline-field"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const name = String(new FormData(form).get('name') || '').trim() || '浏览器插件';
            void mutation.run(async () => {
              setCreated(await api<AccessTokenCreated>('/admin/access-tokens', 'POST', { name }));
              form.reset();
              await tokens.reload();
            });
          }}
        >
          <input
            name="name"
            aria-label="令牌名称"
            placeholder="令牌名称，例如：我的办公电脑"
            maxLength={60}
          />
          <button className="primary" disabled={mutation.busy}>
            生成访问令牌
          </button>
        </form>
        <p className="field-help">
          令牌只能读取和修改 Key、预算以及官方登录 Token，不能改系统设置和通知；可随时撤销。
        </p>
        <ErrorBox error={mutation.error} />
        <Retry error={tokens.error} reload={tokens.reload} />
        {tokens.data?.length ? (
          <ul className="token-list">
            {tokens.data.map((t) => (
              <li key={t.id}>
                <div>
                  <strong>{t.name}</strong>
                  <small className="muted">
                    创建于 {dateTime(t.createdAt)} ·{' '}
                    {t.lastUsedAt ? `最近使用 ${dateTime(t.lastUsedAt)}` : '尚未使用'}
                  </small>
                </div>
                <button
                  className="icon-button danger-text"
                  aria-label={`撤销 ${t.name}`}
                  title="撤销"
                  onClick={() => setRevoking(t)}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          !tokens.loading && <p className="muted small">还没有访问令牌。</p>
        )}
      </div>
      {created && (
        <Modal title="访问令牌已生成" onClose={() => setCreated(null)}>
          <p>请现在复制并粘贴到插件设置里。关闭后无法再次查看，丢了只能撤销后重新生成。</p>
          <div className="inline-field">
            <input
              readOnly
              aria-label="新的访问令牌"
              value={created.token}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" onClick={() => copy(created.token, '访问令牌')}>
              <Copy size={15} />
              复制
            </button>
          </div>
          <div className="form-actions">
            <button className="primary" onClick={() => setCreated(null)}>
              我已保存
            </button>
          </div>
        </Modal>
      )}
      {revoking && (
        <Modal title="撤销访问令牌" onClose={() => setRevoking(null)}>
          <p>撤销「{revoking.name}」后，使用它的插件会立即失去访问权限。</p>
          <div className="form-actions">
            <button onClick={() => setRevoking(null)}>取消</button>
            <button
              className="danger-button"
              disabled={mutation.busy}
              onClick={() =>
                void mutation.run(async () => {
                  await api(`/admin/access-tokens/${revoking.id}`, 'DELETE');
                  notify('访问令牌已撤销');
                  setRevoking(null);
                  await tokens.reload();
                })
              }
            >
              确认撤销
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
