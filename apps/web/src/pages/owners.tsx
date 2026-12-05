/** 归属人: display-name labels for who a key belongs to (no accounts, no passwords). */
import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { User } from '@ds-balance/shared';
import { api, dateTime } from '../api';
import { Empty, ErrorBox, Loading, Modal, useApp } from '../ui';
import { useResource, PageHeader, Retry, useMutation } from './common';
export function OwnersPage() {
  const resource = useResource<User[]>('/admin/users');
  const { notify } = useApp();
  const mutation = useMutation();
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null);
  const owners = resource.data?.filter((u) => u.role !== 'admin') ?? [];
  return (
    <>
      <PageHeader
        title="归属人"
        subtitle="标注每个 Key 属于谁，告警和日报里会显示归属人。成员不需要账号，在用户端填写自己的 Key 即可查看用量。"
      >
        <button className="primary" onClick={() => setEditing('new')}>
          <Plus size={17} />
          添加归属人
        </button>
      </PageHeader>
      <Retry error={resource.error} reload={resource.reload} />
      <section className="panel">
        <div className="panel-heading">
          <h2>
            归属人 <span className="count">{owners.length}</span>
          </h2>
        </div>
        {resource.loading && !resource.data ? (
          <Loading />
        ) : owners.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>名称</th>
                  <th>添加时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {owners.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="table-name">
                        <span className="avatar">{u.displayName.slice(0, 1)}</span>
                        <strong>{u.displayName}</strong>
                      </div>
                    </td>
                    <td>{dateTime(u.createdAt)}</td>
                    <td>
                      <div className="actions">
                        <button
                          className="icon-button"
                          aria-label={`编辑 ${u.displayName}`}
                          onClick={() => setEditing(u)}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          className="icon-button danger-text"
                          aria-label={`删除 ${u.displayName}`}
                          onClick={() => setDeleting(u)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="还没有归属人" text="添加后可在「Key 与预算」里为 Key 指定归属人。" />
        )}
      </section>
      {editing && (
        <Modal title={editing === 'new' ? '添加归属人' : '编辑归属人'} onClose={() => setEditing(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const displayName = String(new FormData(e.currentTarget).get('displayName'));
              void mutation.run(async () => {
                await api(
                  editing === 'new' ? '/admin/users' : `/admin/users/${editing.id}`,
                  editing === 'new' ? 'POST' : 'PATCH',
                  { displayName },
                );
                notify(editing === 'new' ? '归属人已添加' : '归属人已更新');
                setEditing(null);
                await resource.reload();
              });
            }}
          >
            <label>
              名称
              <input
                name="displayName"
                required
                maxLength={80}
                defaultValue={editing === 'new' ? '' : editing.displayName}
                placeholder="成员姓名或团队名称"
              />
            </label>
            <ErrorBox error={mutation.error} />
            <div className="form-actions">
              <button type="button" onClick={() => setEditing(null)}>
                取消
              </button>
              <button className="primary" disabled={mutation.busy}>
                {mutation.busy ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleting && (
        <Modal title="确认删除归属人" onClose={() => setDeleting(null)}>
          <p>确定删除「{deleting.displayName}」？其名下的 Key 会变为未指定归属人，Key 本身和预算不受影响。</p>
          <ErrorBox error={mutation.error} />
          <div className="form-actions">
            <button onClick={() => setDeleting(null)}>取消</button>
            <button
              className="danger-button"
              disabled={mutation.busy}
              onClick={() =>
                void mutation.run(async () => {
                  await api(`/admin/users/${deleting.id}`, 'DELETE');
                  notify('归属人已删除');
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
