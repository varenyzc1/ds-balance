/**
 * Floating switcher for the GitHub Pages demo: jump between the user portal and the admin app,
 * reset the sample data, or go to the repository.
 */
import { resetDemo } from './mock';

const REPO = 'https://github.com/varenyzc1/ds-balance';
const base = import.meta.env.BASE_URL;

const css = `
.demo-switch{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483000;display:flex;align-items:center;gap:4px;padding:5px;border-radius:999px;background:rgba(255,255,255,.92);border:1px solid rgba(15,23,42,.1);box-shadow:0 10px 30px rgba(15,23,42,.18);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);font:500 13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#334155;white-space:nowrap}
.demo-switch .ds-tag{padding:0 10px 0 8px;color:#4d6bfe;font-weight:600}
.demo-switch a,.demo-switch button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:999px;color:inherit;transition:background .15s,color .15s}
.demo-switch a:hover,.demo-switch button:hover{background:rgba(77,107,254,.1)}
.demo-switch a.active{background:#4d6bfe;color:#fff}
.demo-switch .ds-sep{width:1px;height:18px;background:rgba(15,23,42,.12);margin:0 2px}
.demo-switch .ds-icon{padding:0 9px}
.demo-switch svg{width:16px;height:16px;fill:currentColor}
[data-theme=dark] .demo-switch{background:rgba(30,30,34,.92);border-color:rgba(255,255,255,.12);color:#e2e8f0;box-shadow:0 10px 30px rgba(0,0,0,.5)}
[data-theme=dark] .demo-switch .ds-sep{background:rgba(255,255,255,.14)}
[data-theme=dark] .demo-switch .ds-tag{color:#8ea2ff}
body{padding-bottom:72px}
@media (max-width:520px){.demo-switch{bottom:12px;font-size:12px}.demo-switch .ds-tag{display:none}.demo-switch a,.demo-switch button{padding:0 11px}}
@media print{.demo-switch{display:none}}
`;
const github =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>';
const reset =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5V2L7 6l5 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z"/></svg>';

export function mountDemoBar(current: 'portal' | 'admin', onReset: () => void) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  const bar = document.createElement('nav');
  bar.className = 'demo-switch';
  bar.setAttribute('aria-label', '演示切换');
  bar.innerHTML = `
    <span class="ds-tag">在线演示</span>
    <a href="${base}" class="${current === 'portal' ? 'active' : ''}">用户端</a>
    <a href="${base}admin/overview" class="${current === 'admin' ? 'active' : ''}">管理端</a>
    <span class="ds-sep"></span>
    <button type="button" class="ds-icon" title="重置演示数据" aria-label="重置演示数据">${reset}</button>
    <a class="ds-icon" href="${REPO}" target="_blank" rel="noopener" title="GitHub 仓库" aria-label="GitHub 仓库">${github}</a>`;
  bar.querySelector('button')!.addEventListener('click', () => {
    if (!confirm('恢复初始的演示数据？你在演示站里做的修改会被清除。')) return;
    resetDemo();
    onReset();
  });
  document.body.append(bar);
  // Files the real server serves (the browser extension zip) do not exist on the static demo.
  document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest?.('a[href*="/downloads/"]');
    if (!link) return;
    event.preventDefault();
    alert('演示站点不提供插件下载。部署自己的 DS Balance 后，可在「系统设置 → 浏览器插件」下载。');
  });
}
