/** 系统设置: sync interval, log retention and the audit log. */
import { RefreshCw } from 'lucide-react';
import type { AppSettings, AuditEntry } from '@ds-balance/shared';
import { api, dateTime, number } from '../api';
import { Empty, ErrorBox, Loading, useApp } from '../ui';
import { ThemePicker } from '../theme';
import { useResource, PageHeader, Retry, useMutation } from './common';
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
                <input
                  type="number"
                  name="syncIntervalMinutes"
                  required
                  min="5"
                  max="1440"
                  step="1"
                  defaultValue={resource.data.syncIntervalMinutes}
                />
              </label>
              <label>
                通知与审计日志保留天数
                <input
                  type="number"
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
