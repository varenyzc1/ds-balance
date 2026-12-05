import { randomUUID } from 'node:crypto';
import type { Browser } from 'playwright-core';
import { normalizeUserToken, verifyUserToken } from './deepseek.js';

/**
 * Browser-assisted official login: open a visible Chrome window on this machine, let the
 * administrator sign in to platform.deepseek.com by hand (password, captcha, MFA all happen in the
 * official page with its own risk SDK), then read localStorage.userToken from that page.
 *
 * Nothing is automated inside the official page: no typing, no clicking, no fingerprint changes.
 * Each attempt uses a fresh, in-memory context (like an incognito window) and the window is closed
 * without logging out, so the server-side session behind the token stays valid.
 */
const SIGN_IN = 'https://platform.deepseek.com/sign_in';
const PLATFORM_ORIGIN = 'https://platform.deepseek.com';
const TIMEOUT_MS = 10 * 60_000;
const RESULT_TTL_MS = 5 * 60_000;
const POLL_MS = 1000;

export type BrowserLoginStatus = 'waiting' | 'success' | 'error' | 'cancelled';
interface Session {
  id: string;
  status: BrowserLoginStatus;
  message: string;
  userToken?: string;
  browser?: Browser;
  expiresAt: number;
}
let current: Session | null = null;

export function browserLoginUnavailableReason(): string | null {
  if (process.env.BROWSER_LOGIN === 'false')
    return '服务端已关闭浏览器登录（BROWSER_LOGIN=false），请手动填写 userToken';
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)
    return '服务端没有图形界面（例如 Docker 或远程服务器），无法弹出浏览器，请手动填写 userToken';
  return null;
}

function finish(session: Session, status: BrowserLoginStatus, message: string, userToken?: string): void {
  if (session.status !== 'waiting') return;
  session.status = status;
  session.message = message;
  session.userToken = userToken;
  session.expiresAt = Date.now() + RESULT_TTL_MS;
  const browser = session.browser;
  session.browser = undefined;
  // Closing the window does not log out; the official session behind the token remains valid.
  void browser?.close().catch(() => undefined);
}

async function launch(): Promise<Browser> {
  const { chromium } = await import('playwright-core');
  const options = { headless: false, args: ['--window-size=1100,860'] };
  try {
    return await chromium.launch({ ...options, channel: 'chrome' });
  } catch {
    try {
      return await chromium.launch(options);
    } catch {
      throw new Error('没有找到可用的浏览器。请安装 Google Chrome，或执行 npx playwright install chromium');
    }
  }
}

async function watch(session: Session): Promise<void> {
  const browser = session.browser!;
  const context = await browser.newContext({ viewport: null, locale: 'zh-CN' });
  const page = await context.newPage();
  await page.goto(SIGN_IN, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
  let lastTried = '';
  const deadline = Date.now() + TIMEOUT_MS;
  while (session.status === 'waiting') {
    if (Date.now() > deadline) return finish(session, 'error', '等待登录超时（10 分钟），窗口已关闭，请重试');
    for (const tab of context.pages()) {
      if (session.status !== 'waiting') return;
      let raw: string | null = null;
      try {
        if (new URL(tab.url()).origin !== PLATFORM_ORIGIN) continue;
        raw = await tab.evaluate(() => window.localStorage.getItem('userToken'));
      } catch {
        continue; // navigating or closed; try again on the next tick
      }
      const token = normalizeUserToken(raw);
      if (!token || token === lastTried) continue;
      lastTried = token;
      try {
        await verifyUserToken(token);
        return finish(session, 'success', '已取得官方登录 Token', token);
      } catch {
        // Not (yet) a working session; keep waiting for the administrator to finish signing in.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

export async function startBrowserLogin(): Promise<{ id: string }> {
  const reason = browserLoginUnavailableReason();
  if (reason) throw new Error(reason);
  if (current?.status === 'waiting')
    throw new Error('已经有一个浏览器登录窗口在等待，请先在那个窗口完成登录或关闭它');
  const session: Session = {
    id: randomUUID(),
    status: 'waiting',
    message: '请在弹出的浏览器窗口中登录 DeepSeek',
    expiresAt: 0,
  };
  current = session;
  try {
    session.browser = await launch();
  } catch (error) {
    session.status = 'error';
    session.message = error instanceof Error ? error.message : '浏览器启动失败';
    throw new Error(session.message);
  }
  session.browser.on('disconnected', () => finish(session, 'cancelled', '浏览器窗口已关闭，未取得 Token'));
  void watch(session).catch(() => finish(session, 'error', '浏览器登录过程出错，请重试'));
  return { id: session.id };
}

/** The token is handed out once; afterwards only the status remains. */
export function browserLoginStatus(
  id: string,
): { status: BrowserLoginStatus; message: string; userToken?: string } | null {
  const session = current;
  if (!session || session.id !== id) return null;
  if (session.status !== 'waiting' && Date.now() > session.expiresAt) {
    current = null;
    return null;
  }
  const result = { status: session.status, message: session.message, userToken: session.userToken };
  session.userToken = undefined;
  return result;
}

export function cancelBrowserLogin(id: string): boolean {
  if (!current || current.id !== id) return false;
  finish(current, 'cancelled', '已取消浏览器登录');
  return true;
}
