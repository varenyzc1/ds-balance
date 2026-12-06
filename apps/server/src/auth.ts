import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { db, type UserRow } from './db.js';
import { config } from './config.js';
import { AppError, fingerprint, newToken, hashPassword } from './security.js';
import type { SessionResponse, User } from '@ds-balance/shared';
declare global {
  namespace Express {
    interface Request {
      currentUser?: UserRow;
      csrfToken?: string;
      /** Authenticated by a browser-extension access token, not a session cookie. */
      viaToken?: boolean;
    }
  }
}
export const publicUser = (row: UserRow): User => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
  role: row.role,
  createdAt: row.created_at,
});
export function createAdmin(username: string, password: string, displayName: string): UserRow {
  return insertUser(username, displayName, hashPassword(password), 'admin');
}
/** A key owner is only a label on keys: no password, cannot sign in. */
export function createOwner(displayName: string): UserRow {
  return insertUser(`owner-${randomUUID().slice(0, 8)}`, displayName, '', 'user');
}
function insertUser(
  username: string,
  displayName: string,
  passwordHash: string,
  role: 'admin' | 'user',
): UserRow {
  const row: UserRow = {
    id: randomUUID(),
    username,
    display_name: displayName,
    password_hash: passwordHash,
    role,
    created_at: new Date().toISOString(),
  };
  db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?)').run(
    row.id,
    row.username,
    row.display_name,
    row.password_hash,
    row.role,
    row.created_at,
  );
  return row;
}
export function issueSession(user: UserRow, res: Response): SessionResponse {
  const token = newToken(),
    csrfToken = newToken();
  db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(
    fingerprint(token),
    user.id,
    csrfToken,
    new Date(Date.now() + 7 * 86400000).toISOString(),
  );
  res.cookie('ds_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.secureCookie,
    path: '/',
    maxAge: 7 * 86400000,
  });
  return { user: publicUser(user), csrfToken };
}
/**
 * The only routes an extension access token may call (method, path inside /api). Everything else,
 * including token management, settings and notifications, needs a signed-in admin session.
 */
const TOKEN_ROUTES: [string, RegExp][] = [
  ['POST', /^\/admin\/ext\/context$/],
  ['GET', /^\/admin\/ext\/version$/],
  ['GET', /^\/admin\/ext\/package$/],
  ['POST', /^\/admin\/ext\/accounts\/[^/]+\/token$/],
  ['POST', /^\/admin\/ext\/accounts\/[^/]+\/usage$/],
  ['POST', /^\/admin\/accounts\/[^/]+\/sync$/],
  ['GET', /^\/admin\/keys$/],
  ['POST', /^\/admin\/keys$/],
  ['PATCH', /^\/admin\/keys\/[^/]+$/],
  ['POST', /^\/admin\/ext\/keys\/[^/]+\/official-name$/],
  ['GET', /^\/admin\/keys\/[^/]+\/budget-history$/],
];
export const ACCESS_TOKEN_PREFIX = 'dsb_';
/**
 * Bearer access tokens for the browser extension. A request that carries one is judged by it alone:
 * cookies are ignored, so a token request never rides on a browser session and needs no CSRF token.
 */
export function loadAccessToken(req: Request, _res: Response, next: NextFunction): void {
  const header = req.get('authorization');
  if (!header) return next();
  const match = /^Bearer (dsb_[A-Za-z0-9_-]{20,100})$/.exec(header);
  if (!match) return next(new AppError(401, '访问令牌格式不正确', 'TOKEN_INVALID'));
  const token = db
    .prepare('SELECT id,user_id,last_used_at FROM access_tokens WHERE token_hash=?')
    .get(fingerprint(match[1]!)) as { id: string; user_id: string; last_used_at: string | null } | undefined;
  const user = token
    ? (db.prepare("SELECT * FROM users WHERE id=? AND role='admin'").get(token.user_id) as unknown as
        UserRow | undefined)
    : undefined;
  if (!token || !user)
    return next(new AppError(401, '访问令牌无效或已撤销，请在管理端重新生成', 'TOKEN_INVALID'));
  if (!TOKEN_ROUTES.some(([method, path]) => method === req.method && path.test(req.path)))
    return next(new AppError(403, '插件令牌无权访问这个接口', 'TOKEN_FORBIDDEN'));
  if (!token.last_used_at || Date.now() - Date.parse(token.last_used_at) > 60_000)
    db.prepare('UPDATE access_tokens SET last_used_at=? WHERE id=?').run(new Date().toISOString(), token.id);
  // Audit entries and budget history show that the change came through the extension.
  req.currentUser = { ...user, username: `${user.username}（插件）` };
  req.viaToken = true;
  next();
}
export function loadSession(req: Request, _res: Response, next: NextFunction): void {
  if (req.viaToken) return next();
  const token = req.cookies?.ds_session;
  if (typeof token === 'string') {
    const session = db
      .prepare('SELECT user_id,csrf_token FROM sessions WHERE token_hash=? AND expires_at>?')
      .get(fingerprint(token), new Date().toISOString()) as
      { user_id: string; csrf_token: string } | undefined;
    // Only administrators sign in; a leftover session of a former member account is ignored.
    const user = session
      ? (db.prepare("SELECT * FROM users WHERE id=? AND role='admin'").get(session.user_id) as unknown as
          UserRow | undefined)
      : undefined;
    if (session && user) {
      req.currentUser = user;
      req.csrfToken = session.csrf_token;
    }
  }
  next();
}
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.currentUser) return next(new AppError(401, '请先登录', 'UNAUTHENTICATED'));
  next();
}
export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (req.currentUser?.role !== 'admin') return next(new AppError(403, '仅管理员可执行此操作', 'FORBIDDEN'));
  next();
}
export function protectMutation(req: Request, _res: Response, next: NextFunction): void {
  // A bearer token is never sent by the browser on its own, so cross-site forgery does not apply.
  if (req.viaToken || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('sec-fetch-site') === 'cross-site') return next(new AppError(403, '请求来源不被允许'));
  const origin = req.get('origin');
  if (origin) {
    const allowed = new Set([config.publicOrigin, `${req.protocol}://${req.get('host')}`]);
    if (process.env.NODE_ENV !== 'production') {
      allowed.add('http://localhost:5173');
      allowed.add('http://127.0.0.1:5173');
    }
    if (!allowed.has(origin)) return next(new AppError(403, '请求来源不被允许，请检查 PUBLIC_ORIGIN 配置'));
  }
  if (
    !['/setup', '/auth/login'].includes(req.path) &&
    req.currentUser &&
    req.get('x-csrf-token') !== req.csrfToken
  )
    return next(new AppError(403, '会话校验失败，请刷新页面', 'CSRF_INVALID'));
  next();
}
