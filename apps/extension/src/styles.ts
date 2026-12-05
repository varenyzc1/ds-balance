/** Styles for the shadow roots; the official page's CSS never reaches in and ours never leaks out. */
const base = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  button {
    font: inherit; font-size: 12px; padding: 5px 10px; border-radius: 7px; cursor: pointer;
    border: 1px solid var(--line); background: var(--panel); color: var(--text);
  }
  button:hover:not(:disabled) { border-color: var(--primary); color: var(--primary); }
  button:disabled { opacity: .6; cursor: default; }
  button.primary { background: var(--primary); border-color: var(--primary); color: #fff; }
  button.primary:hover:not(:disabled) { color: #fff; filter: brightness(1.08); }
  button.ghost { border: 0; background: none; font-size: 18px; line-height: 1; padding: 2px 6px; color: var(--muted); }
`;
const theme = `
  .dsb, .overlay {
    --text: #1f2329; --muted: #6b7280; --line: #e3e6eb; --panel: #fff; --soft: #f5f6f8;
    --primary: #4d6bfe; --ok: #2f855a; --ok-soft: #e9f7ef; --bad: #c53030; --warn: #9a6114; --warn-soft: #fff6e5;
    font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
    font-size: 13px; line-height: 1.5; color: var(--text);
  }
  @media (prefers-color-scheme: dark) {
    .dsb, .overlay {
      --text: #e6e6e8; --muted: #9a9aa2; --line: #34343a; --panel: #1d1d20; --soft: #26262a;
      --ok: #68d391; --ok-soft: #1f3a2c; --bad: #fc8181; --warn: #f6c56b; --warn-soft: #3a2f1c;
    }
  }
`;
export const panelCss = `${base}${theme}
  .dsb { display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
  .launcher {
    display: inline-flex; align-items: center; gap: 7px; padding: 8px 14px; border-radius: 999px;
    box-shadow: 0 4px 16px #0000001f; font-size: 13px; font-weight: 600; order: 2;
  }
  .launcher small { font-weight: 400; color: var(--muted); }
  .launcher .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }
  .launcher.warn .dot { background: var(--warn); }
  .panel {
    width: min(400px, calc(100vw - 40px)); max-height: min(70vh, 640px); overflow-y: auto; order: 1;
    background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px 16px;
    box-shadow: 0 12px 40px #00000029;
  }
  header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
  header strong { font-size: 14px; }
  section { padding-bottom: 12px; border-bottom: 1px solid var(--line); }
  p { margin: 6px 0; }
  h3 { margin: 14px 0 6px; font-size: 13px; }
  h4 { margin: 14px 0 6px; font-size: 12px; color: var(--muted); font-weight: 500; }
  .muted { color: var(--muted); font-size: 12px; }
  .bad-text { color: var(--bad); }
  .warn-box { padding: 8px 10px; border-radius: 8px; background: var(--warn-soft); color: var(--warn); font-size: 12px; }
  .notice { padding: 8px 10px; border-radius: 8px; font-size: 12px; }
  .notice.ok { background: var(--ok-soft); color: var(--ok); }
  .notice.bad { background: var(--warn-soft); color: var(--bad); }
  .account { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .status { font-size: 12px; padding: 1px 8px; border-radius: 999px; white-space: nowrap; }
  .status.ok { background: var(--ok-soft); color: var(--ok); }
  .status.bad { background: var(--warn-soft); color: var(--bad); }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
  .row.end { justify-content: flex-end; }
  .row a { color: var(--primary); font-size: 12px; text-decoration: none; margin-left: auto; }
  select, input:not([type='checkbox']) {
    font: inherit; font-size: 13px; padding: 6px 8px; border-radius: 7px; border: 1px solid var(--line);
    background: var(--panel); color: var(--text); width: 100%;
  }
  .row select { width: auto; flex: 1; min-width: 0; }
  .keys { list-style: none; margin: 0; padding: 0; }
  .keys li { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); }
  .keys li:last-child { border-bottom: 0; }
  .key-main, .key-figures { display: grid; min-width: 0; }
  .key-main { flex: 1; }
  .key-main strong { overflow-wrap: anywhere; }
  .key-figures { text-align: right; }
  small { color: var(--muted); font-size: 11px; }
  .overlay {
    position: fixed; inset: 0; background: #0000004d; display: grid; place-items: center; z-index: 2147483647;
  }
  .dialog {
    width: min(440px, calc(100vw - 32px)); max-height: calc(100vh - 48px); overflow-y: auto;
    background: var(--panel); border-radius: 14px; padding: 16px 18px; box-shadow: 0 16px 48px #00000040;
  }
  form label { display: grid; gap: 4px; margin: 10px 0; font-size: 12px; font-weight: 500; }
  form label.check { display: flex; align-items: center; gap: 6px; font-weight: 400; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .history ul { list-style: none; margin: 0; padding: 0; }
  .history li { display: grid; padding: 6px 0; border-bottom: 1px solid var(--line); font-size: 12px; }
`;
export const badgeCss = `${base}
  .badge {
    --primary: #4d6bfe; --line: #d9dde5; --panel: #fff; --text: #374151;
    font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
    font-size: 11px; line-height: 1.4; padding: 1px 8px; border-radius: 999px; white-space: nowrap;
  }
  .badge.ok { background: #e9f7ef; border-color: #c7ead5; color: #2f855a; }
  .badge.low { background: #fdecec; border-color: #f5c6c6; color: #c53030; }
  .badge.none { background: #f3f4f6; color: #6b7280; }
  .badge.new { background: #fff6e5; border-color: #f2dcb0; color: #9a6114; }
`;
