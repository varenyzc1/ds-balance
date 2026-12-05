import { config } from './config.js';

/**
 * Feishu message cards (msg_type: interactive, card JSON v1) for alerts, daily reports and tests.
 * Only stable v1 elements are used: header, div (lark_md text / two-column fields), hr, note, action button.
 */
export type CardTemplate = 'blue' | 'red' | 'orange' | 'green' | 'grey';
export interface CardField {
  label: string;
  /** lark_md; build with md()/money()/color() so user text is escaped. */
  value: string;
}
export interface CardItem {
  /** Plain text, escaped when rendered. */
  title: string;
  /** Plain text shown grey after the title, e.g. masked key or owner. */
  subtitle?: string;
  fields: CardField[];
}
export interface CardSpec {
  title: string;
  template: CardTemplate;
  /** lark_md paragraph under the header. */
  intro?: string;
  /** Headline figures shown as columns. */
  stats?: CardField[];
  items?: CardItem[];
  /** Grey footnotes. */
  notes?: string[];
  link?: { text: string; url: string };
}
export type FeishuCard = Record<string, unknown>;

/** Escapes text for lark_md so key names cannot inject markup, links or mentions. */
export function md(text: string): string {
  return text.replace(/[&<>*_~`[\]()#|\\]/g, (ch) => `&#${ch.charCodeAt(0)};`).replace(/\r?\n/g, ' ');
}
export function color(text: string, tone: 'red' | 'green' | 'grey'): string {
  return `<font color='${tone}'>${text}</font>`;
}
const symbol: Record<string, string> = { CNY: '¥', USD: '$' };
/** Money with 2–4 decimals; tiny amounts keep their precision. */
export function money(value: number, currency: string): string {
  const text = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(
    value,
  );
  return symbol[currency] ? `${symbol[currency]}${text}` : `${text} ${md(currency)}`;
}
export function count(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value);
}
/** Ten-cell bar of budget used, red from 90 %. */
export function usageBar(used: number, budget: number): string {
  if (budget <= 0) return color('未分配预算', 'grey');
  const ratio = Math.min(1, Math.max(0, used / budget));
  const filled = Math.round(ratio * 10);
  const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
  const text = `${bar} ${Math.round(ratio * 100)}%`;
  return ratio >= 0.9 ? color(text, 'red') : text;
}
/** Remaining budget, red when at or under the alert line, green otherwise. */
export function remainingText(
  remaining: number,
  budget: number,
  currency: string,
  alertLine?: number,
): string {
  if (budget <= 0) return color('未分配', 'grey');
  const low = remaining <= 0 || (alertLine !== undefined && remaining <= alertLine);
  return color(`**${money(remaining, currency)}**`, low ? 'red' : 'green');
}

const fieldsDiv = (fields: CardField[]) => ({
  tag: 'div',
  fields: fields.map((field) => ({
    is_short: true,
    text: { tag: 'lark_md', content: `${color(md(field.label), 'grey')}\n${field.value}` },
  })),
});
/**
 * Absolute http(s) link for the card button, or nothing: Feishu needs absolute URLs and a dead button
 * is worse than none. Portal defaults to PUBLIC_ORIGIN + '/', override with PORTAL_URL.
 */
export function pageUrl(page: 'portal' | 'admin'): string | undefined {
  const origin = config.publicOrigin.replace(/\/+$/, '');
  const url =
    page === 'portal'
      ? process.env.PORTAL_URL || (origin && `${origin}/`)
      : origin && `${origin}/admin/overview`;
  return url && /^https?:\/\//.test(url) ? url : undefined;
}
export function buildCard(spec: CardSpec): FeishuCard {
  const elements: unknown[] = [];
  if (spec.intro) elements.push({ tag: 'div', text: { tag: 'lark_md', content: spec.intro } });
  if (spec.stats?.length) elements.push(fieldsDiv(spec.stats));
  for (const item of spec.items ?? []) {
    elements.push({ tag: 'hr' });
    elements.push({
      tag: 'div',
      text: {
        tag: 'lark_md',
        content: `**${md(item.title)}**${item.subtitle ? `  ${color(md(item.subtitle), 'grey')}` : ''}`,
      },
    });
    if (item.fields.length) elements.push(fieldsDiv(item.fields));
  }
  if (spec.notes?.length || spec.link) elements.push({ tag: 'hr' });
  if (spec.notes?.length)
    elements.push({
      tag: 'note',
      elements: spec.notes.map((note) => ({ tag: 'plain_text', content: note })),
    });
  if (spec.link)
    elements.push({
      tag: 'action',
      actions: [
        {
          tag: 'button',
          text: { tag: 'plain_text', content: spec.link.text },
          type: 'primary',
          url: spec.link.url,
        },
      ],
    });
  return {
    config: { wide_screen_mode: true },
    header: { title: { tag: 'plain_text', content: spec.title }, template: spec.template },
    elements,
  };
}
/** Plain-text digest of a card for notification logs. */
export function cardSummary(spec: CardSpec): string {
  const lines = [
    spec.title,
    ...(spec.stats ?? []).map((s) => `${s.label} ${strip(s.value)}`),
    ...(spec.items ?? []).map(
      (i) => `${i.title}：${i.fields.map((f) => `${f.label} ${strip(f.value)}`).join('，')}`,
    ),
  ];
  return lines.join('；');
}
const strip = (value: string) =>
  value
    .replace(/<[^>]+>/g, '')
    .replace(/\*\*/g, '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\n/g, ' ');
