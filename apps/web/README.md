# DeepSeek Balance 前端

React 19 + TypeScript + Vite SPA，使用 React Router、Recharts 与 Lucide。仅依赖共享类型，不修改服务端与共享代码。

## 集成

- 在仓库根统一运行 `npm install`；此子项目未自行安装依赖。
- 开发命令：`npm run dev -w @ds-balance/web`。Vite 默认 5173，`/api` 代理至 `http://127.0.0.1:3001`；可用 `API_PROXY_TARGET` 覆盖。
- 构建命令：`npm run build -w @ds-balance/web`；类型检查：`npm run typecheck -w @ds-balance/web`。
- 生产构建位于 `apps/web/dist`。生产服务须提供 SPA history fallback，使 `/app/*`、`/admin/*` 深链接返回入口 HTML；`/api/*` 由后端处理。
- 已通过构建、类型检查及桌面和 390px 手机浏览器流程验证，测试入口见根目录说明。

## 页面和契约

- 首次 GET `/api/setup` 为 `needsSetup` 时进入管理员创建表单，否则恢复 GET `/api/auth/me` 会话或展示登录页。
- `/admin/overview`、`/admin/accounts`、`/admin/keys`、`/admin/users`、`/admin/notifications`、`/admin/settings`。
- `/app/overview`、`/app/keys`；普通用户不能通过前端路由进入管理页，后台仍需独立实施授权。
- 所有请求 `credentials: same-origin`；mutation 带 `X-CSRF-Token`，token 从 setup/login/me 返回的会话更新，保存在内存，不持久化敏感字段。
- 接口成功响应直接读取契约对象，无 `data` 包装。错误展示服务端 `error`。上游失败不伪造数据。
- 官方登录失败后展示手动获取 Token 的提示；编辑时空 API Key/Token 不发送，保留服务端现有秘密。
- 官方 Key 读取失败会显示错误；用户仍可手工填写官方名称。

## 金额与记账

- 7 / 14 / 30 日按北京时间生成包含首尾的窗口。先选择币种，再筛选该币种 Key。
- 为避免混合金额，趋势调用 `/usage?currency=…&keyId=可选` 一次获取对应币种汇总；响应混合币种或与所选币种不一致时停止金额展示并提示错误。
- 页面显示个人剩余为“分配额度减账号记账起始日以来消费”，并说明该额度不代表官方钱包、不构成官方硬限额。官方钱包余额独立展示。
- 接入账号支持 trackingFrom 日期，默认北京时间今天，最多回溯 365 天；账号卡片显示起始日，Key 卡片及概览显示最近同步，提示私有用量接口存在延迟。
- enabled 仅代表监控与告警，不能停用官方 Key。
- 密码最少 10 位，预算 0..1e9，同步间隔 5..1440 分钟，通知和审计日志保留 30..3650 天。消费历史不清理。

## 实现文件

- `src/api.ts`：同源请求、CSRF、API 错误、格式化。
- `src/main.tsx`：会话、首次引导、登录、角色路由与布局。
- `src/ui.tsx`：共享会话上下文、错误与空状态、加载和带焦点管理的弹窗。
- `src/pages.tsx`：用户与管理员各页面、CRUD 表单、统计、通知与审计。
- `src/styles.css`：浅色蓝紫设计、桌面侧栏、移动菜单、表格滚动、弹窗与表单。
- `vite.config.ts`：代理与 React/图表 vendor 分包；无外部字体请求。
