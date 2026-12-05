import type { ExtensionContext } from '@ds-balance/shared';
import { callApi, insecure, readSettings, serverOrigin } from './shared';

const form = document.getElementById('form') as HTMLFormElement;
const serverInput = document.getElementById('serverUrl') as HTMLInputElement;
const tokenInput = document.getElementById('token') as HTMLInputElement;
const inlineInput = document.getElementById('inline') as HTMLInputElement;
const status = document.getElementById('status') as HTMLParagraphElement;
const submit = form.querySelector('button[type=submit]') as HTMLButtonElement;

function show(text: string, tone: 'ok' | 'bad' | 'warn' | '' = '') {
  status.textContent = text;
  status.className = tone;
}

void readSettings().then(async (settings) => {
  if (!settings) return;
  serverInput.value = settings.serverUrl;
  tokenInput.value = settings.token;
  inlineInput.checked = settings.inline;
  await test();
});

async function test() {
  show('正在连接…');
  try {
    const context = await callApi<ExtensionContext>('POST', '/admin/ext/context', {});
    const settings = await readSettings();
    const warning =
      settings && insecure(settings.serverUrl)
        ? ' 注意：服务地址是 http，访问令牌和更新时的官方登录 Token 会以明文经过网络，建议为服务配置 HTTPS。'
        : '';
    show(
      `已连接：${context.user.displayName} · ${context.accounts.length} 个官方账号。打开 platform.deepseek.com 即可使用。${warning}`,
      warning ? 'warn' : 'ok',
    );
  } catch (error) {
    show(`连接失败：${(error as Error).message}`, 'bad');
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const origin = serverOrigin(serverInput.value);
  const token = tokenInput.value.trim();
  if (!origin) return show('服务地址格式不正确，应以 http:// 或 https:// 开头', 'bad');
  if (!/^dsb_[A-Za-z0-9_-]{20,100}$/.test(token)) return show('访问令牌格式不正确，应以 dsb_ 开头', 'bad');
  serverInput.value = origin;
  submit.disabled = true;
  await chrome.storage.local.set({ serverUrl: origin, token, inline: inlineInput.checked });
  await test();
  submit.disabled = false;
});
inlineInput.addEventListener('change', () => void chrome.storage.local.set({ inline: inlineInput.checked }));
document.getElementById('clear')!.addEventListener('click', async () => {
  await chrome.storage.local.remove(['serverUrl', 'token']);
  tokenInput.value = '';
  show('已断开。官网上不再显示 DS Balance 信息。');
});
