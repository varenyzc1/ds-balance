import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Settings,
  Users,
  X,
} from 'lucide-react';
import type { SessionResponse, SetupStatus } from '@ds-balance/shared';
import { api, ApiError, setSession } from './api';
import { DashboardPage, KeysPage, AccountsPage, UsersPage, NotificationsPage, SettingsPage } from './pages';
import { AppContext, ErrorBox, Loading } from './ui';
import { WhaleMark } from './widgets';
import './styles.css';
type Toast = {
  message: string;
  error: boolean;
};
function DemoNotice() {
  return (
    <div className="demo-banner" role="note">
      <CircleAlert size={17} />
      <span>演示环境 · 所有金额均为示例数据</span>
    </div>
  );
}
function Auth({
  setup,
  demo,
  onSession,
}: {
  setup: boolean;
  demo: boolean;
  onSession: (session: SessionResponse) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await onSession(await api<SessionResponse>(setup ? '/setup' : '/auth/login', 'POST', data));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand auth-brand">
          <span className="brand-symbol">
            <WhaleMark />
          </span>
          DeepSeek
        </div>
        {demo && (
          <>
            <DemoNotice />
            {!setup && (
              <div className="demo-credentials">
                <strong>演示登录账号</strong>
                <div>
                  管理员：<code>admin</code> / <code>DemoAdmin2026!</code>
                </div>
                <div>
                  用户端示例 Key：<code>sk-demo-key-0-for-preview-only</code>
                </div>
              </div>
            )}
          </>
        )}
        <span className="pill">{setup ? '首次配置' : '欢迎回来'}</span>
        <h2>{setup ? '创建管理员账号' : '登录'}</h2>
        <p className="muted">
          {setup
            ? '设置第一位管理员，开始管理团队的 DeepSeek 资源。'
            : '使用管理员账号登录。成员查询用量请前往用户端，无需登录。'}
        </p>
        <form onSubmit={submit}>
          <label>
            用户名
            <input
              name="username"
              autoComplete="username"
              required
              minLength={3}
              maxLength={64}
              placeholder="请输入用户名"
            />
          </label>
          {setup && (
            <label>
              显示名称
              <input
                name="displayName"
                autoComplete="name"
                required
                maxLength={80}
                placeholder="你的名字或团队名称"
              />
            </label>
          )}
          <label>
            密码
            <input
              name="password"
              type="password"
              autoComplete={setup ? 'new-password' : 'current-password'}
              required
              minLength={setup ? 10 : 1}
              placeholder={setup ? '至少 10 位密码' : '请输入密码'}
            />
          </label>
          <ErrorBox error={error} />
          <button className="primary full" disabled={busy}>
            {busy ? '处理中…' : setup ? '创建并进入工作台' : '登录'}
          </button>
        </form>
        <p className="auth-foot">DeepSeek Balance · 让预算更透明</p>
      </section>
    </main>
  );
}
function Shell({
  session,
  demo,
  logout,
}: {
  session: SessionResponse;
  demo: boolean;
  logout: () => Promise<void>;
}) {
  const [toast, setToast] = useState<Toast | null>(null);
  const [mobile, setMobile] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const location = useLocation();
  const notify = useCallback((message: string, error = false) => setToast({ message, error }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => setMobile(false), [location.pathname]);
  const admin = session.user.role === 'admin';
  const prefix = admin ? '/admin' : '/app';
  const nav = [
    { path: `${prefix}/overview`, title: '用量信息', icon: LayoutDashboard },
    { path: `${prefix}/keys`, title: admin ? 'Key 与预算' : '我的 API Keys', icon: KeyRound },
    ...(admin
      ? [
          { path: '/admin/accounts', title: '官方账号', icon: CreditCard },
          { path: '/admin/users', title: '用户管理', icon: Users },
          { path: '/admin/notifications', title: '告警与日报', icon: Bell },
          { path: '/admin/settings', title: '系统设置', icon: Settings },
        ]
      : []),
  ];
  return (
    <AppContext.Provider value={{ session, notify }}>
      <div className="app-shell">
        {mobile && (
          <button className="sidebar-shade" aria-label="关闭菜单" onClick={() => setMobile(false)} />
        )}
        <aside className={`sidebar ${mobile ? 'open' : ''}`}>
          <NavLink to={prefix} className="brand">
            <span className="brand-symbol">
              <WhaleMark />
            </span>
            <span className="brand-word">deepseek</span>
            <span className="brand-badge">开放平台</span>
          </NavLink>
          <nav>
            {nav.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              >
                <item.icon size={19} />
                {item.title}
                <ChevronRight className="nav-arrow" size={15} />
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-user">
            <span className="avatar">{session.user.displayName.slice(0, 1).toUpperCase()}</span>
            <span className="sidebar-user-meta">
              <strong>{session.user.displayName}</strong>
              <small>{admin ? '管理员' : '成员'}</small>
            </span>
            <button
              className="icon-button"
              aria-label="退出登录"
              title="退出登录"
              disabled={loggingOut}
              onClick={async () => {
                setLoggingOut(true);
                try {
                  await logout();
                } catch (e) {
                  notify((e as Error).message, true);
                } finally {
                  setLoggingOut(false);
                }
              }}
            >
              <LogOut size={16} />
            </button>
          </div>
        </aside>
        <div className="main-shell">
          <header className="topbar">
            <button className="icon-button mobile-menu" aria-label="打开菜单" onClick={() => setMobile(true)}>
              <Menu size={22} />
            </button>
            <div className="breadcrumbs">
              工作台 <ChevronRight size={14} />
              <span>{nav.find((n) => n.path === location.pathname)?.title || '数据概览'}</span>
            </div>
            <div className="user-menu">
              <span className="role-badge">{admin ? '管理员' : '成员'}</span>
              <span className="avatar">{session.user.displayName.slice(0, 1).toUpperCase()}</span>
              <span className="username">{session.user.displayName}</span>
              <button
                className="icon-button"
                aria-label="退出登录"
                title="退出登录"
                disabled={loggingOut}
                onClick={async () => {
                  setLoggingOut(true);
                  try {
                    await logout();
                  } catch (e) {
                    notify((e as Error).message, true);
                  } finally {
                    setLoggingOut(false);
                  }
                }}
              >
                <LogOut size={17} />
              </button>
            </div>
          </header>
          <main className="content">
            {demo && <DemoNotice />}
            <Routes>
              <Route
                path="/app/*"
                element={
                  admin ? (
                    <Navigate to="/admin/overview" replace />
                  ) : (
                    <Routes>
                      <Route path="overview" element={<DashboardPage />} />
                      <Route path="keys" element={<KeysPage />} />
                      <Route path="*" element={<Navigate to="/app/overview" replace />} />
                    </Routes>
                  )
                }
              />
              <Route
                path="/admin/*"
                element={
                  admin ? (
                    <Routes>
                      <Route path="overview" element={<DashboardPage />} />
                      <Route path="keys" element={<KeysPage />} />
                      <Route path="accounts" element={<AccountsPage />} />
                      <Route path="users" element={<UsersPage />} />
                      <Route path="notifications" element={<NotificationsPage />} />
                      <Route path="settings" element={<SettingsPage />} />
                      <Route path="*" element={<Navigate to="/admin/overview" replace />} />
                    </Routes>
                  ) : (
                    <Navigate to="/app/overview" replace />
                  )
                }
              />
              <Route path="*" element={<Navigate to={`${prefix}/overview`} replace />} />
            </Routes>
          </main>
          <footer className="page-footer">
            DeepSeek Balance <span>数据以最近一次官方同步为准</span>
          </footer>
        </div>
        {toast && (
          <div className={`toast ${toast.error ? 'toast-error' : ''}`} role="status">
            {toast.error ? <CircleAlert size={18} /> : <CheckCircle2 size={18} />} {toast.message}
            <button className="icon-button" aria-label="关闭通知" onClick={() => setToast(null)}>
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </AppContext.Provider>
  );
}
function App() {
  const [session, updateSession] = useState<SessionResponse | null>(null);
  const [setup, setSetup] = useState(false);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const accept = async (value: SessionResponse) => {
    if (value.user.role !== 'admin') {
      // Members no longer sign in here: the user portal looks keys up without an account.
      setSession(value);
      await api('/auth/logout', 'POST').catch(() => {});
      setSession(null);
      throw new Error(
        '管理端仅限管理员登录。查询自己 Key 的用量请访问用户端，直接填写 API Key 即可，无需账号。',
      );
    }
    setSession(value);
    updateSession(value);
    setSetup(false);
    navigate(value.user.role === 'admin' ? '/admin/overview' : '/app/overview', { replace: true });
  };
  async function init() {
    setLoading(true);
    setError('');
    try {
      const status = await api<SetupStatus>('/setup');
      setSetup(status.needsSetup);
      setDemo(status.demo === true);
      if (!status.needsSetup) {
        try {
          const current = await api<SessionResponse>('/auth/me');
          if (current.user.role === 'admin') {
            setSession(current);
            updateSession(current);
          }
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 401)) throw e;
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void init();
    const expired = () => {
      setSession(null);
      updateSession(null);
    };
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, []);
  if (loading) return <Loading />;
  if (error)
    return (
      <div className="startup-error">
        <ErrorBox error={error} />
        <button onClick={() => void init()}>重新连接</button>
      </div>
    );
  return session ? (
    <Shell
      session={session}
      demo={demo}
      logout={async () => {
        await api('/auth/logout', 'POST');
        setSession(null);
        updateSession(null);
        navigate('/admin');
      }}
    />
  ) : (
    <Auth setup={setup} demo={demo} onSession={accept} />
  );
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
