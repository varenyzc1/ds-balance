/** Styles for the shadow roots; the official page's CSS never reaches in and ours never leaks out. */
const base = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  button {
    font: inherit; font-size: 13px; padding: 7px 14px; border-radius: 8px; cursor: pointer; line-height: 1.4;
    border: 1px solid var(--line); background: var(--panel); color: var(--text);
  }
  button:hover:not(:disabled) { border-color: var(--primary); color: var(--primary); }
  button:disabled { opacity: .6; cursor: default; }
  button.primary { background: var(--primary); border-color: var(--primary); color: #fff; }
  button.primary:hover:not(:disabled) { color: #fff; filter: brightness(1.08); }
  button.ghost { border: 0; background: none; font-size: 20px; line-height: 1; padding: 4px 8px; color: var(--muted); }
  button.link { border: 0; background: none; padding: 7px 4px; color: var(--primary); }
  button.link.start { margin-right: auto; }
  /* Thin rounded scrollbars on a transparent track, so rounded panels keep their corners. */
  ::-webkit-scrollbar { width: 10px; height: 10px; }
  ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-thumb { border: 3px solid transparent; border-radius: 999px; background: #8a8f9866 padding-box; }
  ::-webkit-scrollbar-thumb:hover { background: #8a8f98aa padding-box; }
  .panel::-webkit-scrollbar-track, .dialog::-webkit-scrollbar-track, .dd-list::-webkit-scrollbar-track { margin: 14px 0; }
`;
const theme = `
  .dsb, .overlay, .dd-list {
    --text: #1f2329; --muted: #6b7280; --line: #e3e6eb; --panel: #fff; --soft: #f5f6f8;
    --primary: #4d6bfe; --ok: #2f855a; --ok-soft: #e9f7ef; --bad: #c53030; --warn: #9a6114; --warn-soft: #fff6e5;
    font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
    font-size: 14px; line-height: 1.6; color: var(--text);
  }
  @media (prefers-color-scheme: dark) {
    .dsb, .overlay, .dd-list {
      --text: #e6e6e8; --muted: #9a9aa2; --line: #34343a; --panel: #1d1d20; --soft: #26262a;
      --ok: #68d391; --ok-soft: #1f3a2c; --bad: #fc8181; --warn: #f6c56b; --warn-soft: #3a2f1c;
    }
  }
`;
export const panelCss = `${base}${theme}
  .dsb { display: flex; flex-direction: column; align-items: flex-end; gap: 12px; }
  .launcher {
    display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 999px;
    box-shadow: 0 4px 16px #0000001f; font-size: 14px; font-weight: 600; order: 2;
  }
  .launcher small { font-weight: 400; color: var(--muted); }
  .launcher .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }
  .launcher.warn .dot { background: var(--warn); }
  .panel {
    width: min(460px, calc(100vw - 40px)); max-height: min(78vh, 760px); overflow-y: auto; order: 1;
    background: var(--panel); border: 1px solid var(--line); border-radius: 16px; padding: 20px 24px 22px;
    box-shadow: 0 12px 40px #00000029;
  }
  header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
  header strong { font-size: 16px; }
  section { padding-bottom: 18px; border-bottom: 1px solid var(--line); }
  p { margin: 10px 0; }
  h3 { margin: 20px 0 8px; font-size: 14px; }
  h4 { margin: 20px 0 8px; font-size: 13px; color: var(--muted); font-weight: 500; }
  .muted { color: var(--muted); font-size: 13px; }
  .bad-text { color: var(--bad); }
  .warn-box { padding: 12px 14px; border-radius: 10px; background: var(--warn-soft); color: var(--warn); font-size: 13px; }
  .notice { padding: 12px 14px; border-radius: 10px; font-size: 13px; margin: 0 0 14px; }
  .update-box { padding: 14px 16px; margin-bottom: 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--soft); }
  .update-box strong { font-size: 14px; }
  .update-box .row { margin-top: 10px; }
  .update-box pre {
    margin: 10px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line);
    font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; word-break: break-all;
    max-height: 140px; overflow: auto;
  }
  .launcher .pill { font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 999px; background: var(--primary); color: #fff; }
  .toast {
    order: 1; margin: 0; max-width: min(380px, calc(100vw - 40px)); padding: 12px 16px; border-radius: 12px;
    background: var(--ok-soft); color: var(--ok); border: 1px solid var(--line); box-shadow: 0 8px 24px #0000001f;
  }
  .diag { margin: 16px 0 0; color: var(--muted); font-size: 12px; line-height: 1.7; }
  .stack { display: grid; gap: 4px; }
  .notice.ok { background: var(--ok-soft); color: var(--ok); }
  .notice.bad { background: var(--warn-soft); color: var(--bad); }
  .account { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .account strong { font-size: 15px; }
  .status { font-size: 12px; padding: 3px 10px; border-radius: 999px; white-space: nowrap; }
  .status.ok { background: var(--ok-soft); color: var(--ok); }
  .status.bad { background: var(--warn-soft); color: var(--bad); }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; }
  .row.end { justify-content: flex-end; }
  .row a { color: var(--primary); font-size: 13px; text-decoration: none; margin-left: auto; }
  select, input:not([type='checkbox']) {
    font: inherit; font-size: 14px; padding: 9px 12px; border-radius: 8px; border: 1px solid var(--line);
    background: var(--panel); color: var(--text); width: 100%;
  }
  .row select { width: auto; flex: 1; min-width: 0; }
  .num { position: relative; display: flex; width: 100%; }
  .num input { padding-right: 40px; font-variant-numeric: tabular-nums; appearance: textfield; -moz-appearance: textfield; }
  .num input::-webkit-outer-spin-button, .num input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  .num-steps {
    position: absolute; top: 1px; right: 1px; bottom: 1px; display: flex; flex-direction: column; width: 30px;
    border-left: 1px solid var(--line); border-radius: 0 7px 7px 0; overflow: hidden; opacity: .7; transition: opacity .15s;
  }
  .num:hover .num-steps, .num:focus-within .num-steps { opacity: 1; }
  .num-steps button {
    flex: 1 1 0; display: flex; align-items: center; justify-content: center; min-height: 0; padding: 0;
    border: 0; border-radius: 0; background: transparent; color: var(--muted); user-select: none; touch-action: manipulation;
  }
  .num-steps button + button { border-top: 1px solid var(--line); }
  .num-steps button:hover:not(:disabled) { background: var(--soft); color: var(--primary); }
  .num-steps button:disabled { opacity: .35; cursor: default; }
  .dd { position: relative; width: 100%; }
  .dd-trigger {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%;
    font-size: 14px; font-weight: 400; padding: 9px 12px; text-align: left;
  }
  .dd-trigger span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dd-trigger svg { flex: none; color: var(--muted); transition: transform .15s; }
  .dd-trigger:hover:not(:disabled) { color: var(--text); border-color: var(--muted); }
  .dd.open .dd-trigger { border-color: var(--primary); box-shadow: 0 0 0 3px #4d6bfe26; }
  .dd.open .dd-trigger svg { transform: rotate(180deg); }
  .dd-list {
    position: fixed; z-index: 2147483647; margin: 0; padding: 6px; list-style: none; overflow-y: auto;
    background: var(--panel); border: 1px solid var(--line); border-radius: 10px;
    box-shadow: 0 12px 32px #00000033; font-size: 14px;
  }
  .dd-list li {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 8px 10px; border-radius: 6px; cursor: pointer; color: var(--text);
  }
  .dd-list li span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dd-list li.active { background: var(--soft); }
  .dd-list li.selected { color: var(--primary); font-weight: 500; }
  .keys { list-style: none; margin: 0; padding: 0; }
  .keys li { display: flex; align-items: center; gap: 16px; padding: 14px 0; border-bottom: 1px solid var(--line); }
  .keys li:last-child { border-bottom: 0; }
  .key-main, .key-figures { display: grid; gap: 2px; min-width: 0; }
  .key-main { flex: 1; }
  .key-main strong { overflow-wrap: anywhere; }
  .key-figures { text-align: right; }
  small { color: var(--muted); font-size: 12px; }
  .overlay {
    position: fixed; inset: 0; background: #0000004d; display: grid; place-items: center; z-index: 2147483647;
  }
  .dialog {
    width: min(520px, calc(100vw - 32px)); max-height: calc(100vh - 48px); overflow-y: auto;
    background: var(--panel); border-radius: 16px; padding: 24px 28px; box-shadow: 0 16px 48px #00000040;
  }
  .dialog h3 { margin: 0 0 6px; font-size: 17px; }
  form label { display: grid; gap: 6px; margin: 16px 0; font-size: 13px; font-weight: 500; }
  form label.check { display: flex; align-items: center; gap: 8px; font-weight: 400; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .grid label { margin: 0; }
  .dialog .row.end { margin-top: 22px; }
  .dialog.wide { width: min(760px, calc(100vw - 32px)); }
  .dialog header { margin-bottom: 4px; }
  .usage-all { margin-top: 14px; }
  .usage-all .range { font-weight: 500; }
  .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
  .stat { display: grid; align-content: start; gap: 2px; padding: 12px 14px; border-radius: 12px; background: var(--soft); }
  .stat b { font-size: 20px; font-weight: 600; overflow-wrap: anywhere; }
  .bars { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; font-size: 13px; }
  .bars li { display: grid; grid-template-columns: 64px 1fr 110px 72px; align-items: center; gap: 12px; }
  .track { height: 10px; border-radius: 5px; background: var(--soft); overflow: hidden; }
  .bar { display: block; height: 100%; border-radius: 5px; background: var(--primary); min-width: 2px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 6px; border-bottom: 1px solid var(--line); text-align: left; }
  th { color: var(--muted); font-weight: 500; }
  th.num, td.num { text-align: right; }
  @media (max-width: 560px) {
    .stats { grid-template-columns: 1fr; }
    .bars li { grid-template-columns: 56px 1fr 96px; }
    .bars li small { display: none; }
  }
  .history ul { list-style: none; margin: 0; padding: 0; }
  .history li { display: grid; gap: 2px; padding: 10px 0; border-bottom: 1px solid var(--line); font-size: 13px; }
`;
export const badgeCss = `${base}
  .badge {
    --primary: #4d6bfe; --line: #d9dde5; --panel: #fff; --text: #374151;
    font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
    font-size: 12px; line-height: 1.5; padding: 3px 10px; border-radius: 999px; white-space: normal;
    text-align: left; max-width: 100%;
  }
  .badge.ok { background: #e9f7ef; border-color: #c7ead5; color: #2f855a; }
  .badge.low { background: #fdecec; border-color: #f5c6c6; color: #c53030; }
  .badge.none { background: #f3f4f6; color: #6b7280; }
  .badge.new { background: #fff6e5; border-color: #f2dcb0; color: #9a6114; }
  .detail {
    margin-top: 4px; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
    font-size: 12px; line-height: 1.5; color: #6b7280;
  }
  @media (prefers-color-scheme: dark) { .detail { color: #9a9aa2; } }
`;

/** The DS Balance cell in the official keys table: inherits the page's font and text colour (light or dark). */
export const cellCss = `
  :host { display: block; }
  button.cell {
    all: unset; box-sizing: border-box; display: grid; gap: 6px; width: 100%; cursor: pointer;
    font: inherit; color: inherit; line-height: 1.45; border-radius: 6px;
  }
  button.cell:focus-visible { outline: 2px solid #4d6bfe; outline-offset: 4px; }
  .top { display: flex; align-items: baseline; gap: 6px; white-space: nowrap; }
  .amount { font-weight: 600; font-variant-numeric: tabular-nums; }
  .amount small { font-size: 12px; font-weight: 400; opacity: .62; }
  .amount.low { color: #f76707; }
  .of { font-size: 12px; opacity: .55; font-variant-numeric: tabular-nums; }
  .none { opacity: .62; }
  .bar { display: block; height: 5px; border-radius: 5px; overflow: hidden; background: color-mix(in srgb, currentColor 14%, transparent); }
  .bar span { display: block; height: 100%; border-radius: 5px; background: #4d6bfe; }
  .bar.danger span { background: #f76707; }
  .meta { font-size: 12px; opacity: .62; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tag {
    justify-self: start; padding: 2px 10px; border-radius: 999px; font-size: 12px;
    border: 1px dashed color-mix(in srgb, currentColor 45%, transparent); opacity: .8;
  }
  button.cell:hover .amount, button.cell:hover .tag, button.cell:hover .none { color: #4d6bfe; opacity: 1; }
`;
/** 「全部」 on the usage page, laid out like the admin app; .dark follows the official page's theme. */
export const usageCss = `
  :host { display: block; margin-top: 16px; }
  * { box-sizing: border-box; }
  .all {
    --text: #1f2329; --muted: #8a8f98; --line: #e9ebef; --card: #fff; --soft: #f4f5f7; --primary: #4d6bfe;
    color: var(--text); font: inherit; display: grid; gap: 16px;
  }
  .all.dark { --text: #e8e8ea; --muted: #9a9aa2; --line: #ffffff17; --card: #ffffff0a; --soft: #ffffff12; }
  .note { margin: 0; font-size: 13px; color: var(--muted); }
  .state { margin: 0; padding: 48px 0; text-align: center; color: var(--muted); }
  .state.bad { color: #f76707; }
  .card { position: relative; padding: 20px 24px; border: 1px solid var(--line); border-radius: 16px; background: var(--card); }
  .label { font-size: 14px; color: var(--muted); }
  .metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
  .metric { display: grid; gap: 6px; align-content: start; }
  .metric strong { font-size: 26px; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .metric small { font-size: 12px; color: var(--muted); }
  .chart-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
  .chart-head strong { display: block; margin-top: 4px; font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .controls { display: flex; gap: 8px; flex-wrap: wrap; }
  .segment { display: inline-flex; padding: 3px; border-radius: 10px; background: var(--soft); }
  .segment button {
    font: inherit; font-size: 13px; padding: 5px 12px; border: 0; border-radius: 8px; cursor: pointer;
    background: none; color: var(--muted);
  }
  .segment button.on { background: var(--card); color: var(--text); box-shadow: 0 1px 3px #0000001f; }
  .all.dark .segment button.on { background: #ffffff1f; }
  .chart { position: relative; }
  .chart svg { display: block; max-width: 100%; height: auto; overflow: visible; }
  .tip {
    position: absolute; top: 8px; width: 260px; padding: 12px 14px; border-radius: 12px; pointer-events: none;
    background: var(--card); border: 1px solid var(--line); box-shadow: 0 8px 24px #00000029; font-size: 13px; z-index: 1;
  }
  .all.dark .tip { background: #2b2c30; }
  .tip[hidden] { display: none; }
  .tip-head { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
  .tip ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .tip li { display: grid; grid-template-columns: 1fr auto; column-gap: 8px; }
  .tip li span { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tip li small { grid-column: 1 / -1; padding-left: 14px; color: var(--muted); font-size: 12px; }
  .tip p { margin: 0; color: var(--muted); }
  .tip-foot { display: block; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
  .tip i, .legend i, .swatch { display: inline-block; width: 8px; height: 8px; border-radius: 2px; flex: none; }
  .legend { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 12px; font-size: 13px; color: var(--muted); }
  .legend span { display: inline-flex; align-items: center; gap: 6px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 14px; }
  th, td { padding: 10px 8px; border-bottom: 1px solid var(--line); text-align: left; }
  tr:last-child td { border-bottom: 0; }
  th { font-weight: 400; font-size: 13px; color: var(--muted); }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .swatch { margin-right: 8px; }
  @media (max-width: 720px) { .metrics { grid-template-columns: 1fr; } }
`;
