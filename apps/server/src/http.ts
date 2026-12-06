import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { ZodError } from 'zod';
import { AppError } from './security.js';
import { config } from './config.js';
export function useSecurityHeaders(app: express.Express): void {
  app.disable('x-powered-by');
  // Rate limits key on req.ip; behind a reverse proxy it must come from X-Forwarded-For.
  app.set('trust proxy', config.trustProxy);
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    next();
  });
}
const csp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
/** Serves a built React app at a path prefix with SPA fallback, when the build output exists. */
export function serveSpa(app: express.Express, dist: string, prefix: '/' | `/${string}`): void {
  if (!existsSync(dist)) return;
  app.use(
    prefix,
    express.static(dist, {
      maxAge: '1h',
      index: false,
      redirect: false,
      setHeaders(res, file) {
        // Pages and the extension download must never be served stale after a deploy.
        if (file.endsWith('.html') || file.includes(`${path.sep}downloads${path.sep}`))
          res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  app.get(prefix === '/' ? '/{*path}' : `${prefix}{/*path}`, (_req, res) => {
    res.set('Content-Security-Policy', csp).set('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'index.html'));
  });
}
export function errorHandler(
  error: unknown,
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction,
): void {
  if (error instanceof ZodError) {
    res.status(400).json({
      error: error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'),
      code: 'VALIDATION_ERROR',
    });
    return;
  }
  if (error instanceof AppError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
    res.status(409).json({ error: '记录已存在，请检查用户名、key 或官方 key 名称是否重复' });
    return;
  }
  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({ error: '请求 JSON 格式错误' });
    return;
  }
  console.error('[request error]', error instanceof Error ? error.name : 'unknown');
  res.status(500).json({ error: '服务端处理失败，请检查服务端日志' });
}
