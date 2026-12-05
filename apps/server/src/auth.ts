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
export function loadSession(req: Request, _res: Response, next: NextFunction): void {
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
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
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
