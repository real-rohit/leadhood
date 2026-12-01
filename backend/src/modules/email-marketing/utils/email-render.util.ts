/**
 * Blocks → a mail-client-safe HTML body (600px table layout, inline styles) and a plain-text part.
 * The same function renders the editor preview, test sends and real sends, so what the owner
 * sees is what goes out. Pure.
 */
import type { EmailBlock } from '../../../core/database/schema/email_marketing.js';
import { escapeHtml, fillMergeFields } from './merge-fields.util.js';

export type RenderProduct = {
  name: string;
  imageUrl?: string | null;
  price?: string | null;
  url?: string | null;
};

export type EmailFooter = {
  businessName: string;
  postalAddress: string;
  note?: string | null;
};

export type RenderInput = {
  subject: string;
  preheader?: string;
  blocks: EmailBlock[];
  footer: EmailFooter;
  merge: Record<string, string>;
  products?: Record<string, RenderProduct>;
  brandColor?: string;
  /**
   * Tracking for a real send: links become `clickUrl(index)` (index into `collectLinks`), and an
   * open pixel is added. Absent for previews.
   */
  track?: { clickUrl: (index: number) => string; openPixelUrl: string };
};

export type RenderOutput = { subject: string; html: string; text: string };

const DEFAULT_COLOR = '#1c64f2';
const UNSUB = '{{unsubscribe_url}}';

/** Every distinct link a template can click to, in order (merge fields left in). */
export function collectLinks(blocks: EmailBlock[]): string[] {
  const out: string[] = [];
  const add = (href: unknown) => {
    if (typeof href !== 'string' || !href || href.replace(/\s/g, '') === UNSUB) return;
    if (/^(mailto|tel):/i.test(href)) return;
    if (!out.includes(href)) out.push(href);
  };
  for (const b of blocks) {
    if (b.type === 'hero') add((b.cta as any)?.href);
    if (b.type === 'image' || b.type === 'button') add(b.href);
    if (b.type === 'text') for (const m of String(b.body || '').matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) add(m[2]);
  }
  return out;
}

/** `**bold**`, `[label](url)`, blank line = paragraph, newline = line break. Escapes first. */
function inlineText(raw: string, ctx: Ctx): string {
  const filled = fillMergeFields(raw, ctx.merge);
  let html = escapeHtml(filled);
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    const target = ctx.href(unescapeHref(href), filledFromRaw(raw, href));
    return target ? `<a href="${escapeHtml(target)}" style="color:${ctx.color};">${label}</a>` : label;
  });
  return html
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, '<br>'))
    .join('</p><p style="margin:0 0 14px;">');
}

function unescapeHref(href: string) {
  return href.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

/** The raw (pre-merge) href of a filled markdown link, so tracking can find its index. */
function filledFromRaw(raw: string, filledHref: string): string | null {
  for (const m of raw.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    if (escapeHtml(m[2]) === filledHref || m[2] === unescapeHref(filledHref)) return m[2];
  }
  return null;
}

type Ctx = {
  merge: Record<string, string>;
  color: string;
  links: string[];
  /** `raw` is the template href (merge fields in) when known, for click tracking. */
  href: (filled: string, raw?: string | null) => string | null;
};

function textOf(raw: string, merge: Record<string, string>) {
  return fillMergeFields(raw, merge)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)');
}

function button(label: string, href: string | null, color: string, alignTo = 'center') {
  if (!href) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${alignTo}" style="margin:8px auto;"><tr><td style="border-radius:6px;background:${color};"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 24px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">${escapeHtml(label)}</a></td></tr></table>`;
}

function row(inner: string, pad = '8px 32px') {
  return `<tr><td style="padding:${pad};">${inner}</td></tr>`;
}

export function renderEmail(input: RenderInput): RenderOutput {
  const color = input.brandColor && /^#[0-9a-f]{6}$/i.test(input.brandColor) ? input.brandColor : DEFAULT_COLOR;
  const links = collectLinks(input.blocks);
  const merge = input.merge;
  const ctx: Ctx = {
    merge,
    color,
    links,
    href: (filled, raw) => {
      if (!filled) return null;
      if (raw && raw.replace(/\s/g, '') === UNSUB) return merge.unsubscribe_url || null;
      if (input.track && raw != null) {
        const i = links.indexOf(raw);
        if (i >= 0) return input.track.clickUrl(i);
      }
      return filled;
    },
  };
  const link = (raw: unknown) => {
    if (typeof raw !== 'string' || !raw) return null;
    return ctx.href(fillMergeFields(raw, merge), raw);
  };

  const html: string[] = [];
  const text: string[] = [];
  for (const b of input.blocks) {
    switch (b.type) {
      case 'hero': {
        const c = b.cta as { label: string; href: string } | undefined;
        const img = b.imageUrl
          ? `<img src="${escapeHtml(String(b.imageUrl))}" alt="" width="536" style="display:block;width:100%;max-width:536px;height:auto;border-radius:8px;margin:0 0 16px;">`
          : '';
        html.push(
          row(
            `${img}<h1 style="margin:0 0 8px;font-size:26px;line-height:1.25;color:#111827;">${escapeHtml(fillMergeFields(String(b.heading), merge))}</h1>` +
              (b.subheading ? `<p style="margin:0 0 12px;font-size:16px;color:#4b5563;">${escapeHtml(fillMergeFields(String(b.subheading), merge))}</p>` : '') +
              (c ? button(c.label, link(c.href), color) : ''),
            '24px 32px 8px',
          ),
        );
        text.push(fillMergeFields(String(b.heading), merge), b.subheading ? fillMergeFields(String(b.subheading), merge) : '', c ? `${c.label}: ${fillMergeFields(c.href, merge)}` : '');
        break;
      }
      case 'heading': {
        const size = b.level === 2 ? 20 : 24;
        html.push(row(`<h${b.level === 2 ? 2 : 1} style="margin:8px 0;font-size:${size}px;line-height:1.3;color:#111827;text-align:${b.align || 'left'};">${escapeHtml(fillMergeFields(String(b.text), merge))}</h${b.level === 2 ? 2 : 1}>`));
        text.push(fillMergeFields(String(b.text), merge).toUpperCase());
        break;
      }
      case 'text':
        html.push(row(`<p style="margin:0 0 14px;font-size:16px;line-height:1.6;color:#374151;text-align:${b.align || 'left'};">${inlineText(String(b.body), ctx)}</p>`));
        text.push(textOf(String(b.body), merge));
        break;
      case 'image': {
        const img = `<img src="${escapeHtml(String(b.imageUrl))}" alt="${escapeHtml(String(b.alt || ''))}" width="536" style="display:block;width:100%;max-width:536px;height:auto;border-radius:6px;margin:0 auto;">`;
        const href = link(b.href);
        html.push(row(href ? `<a href="${escapeHtml(href)}">${img}</a>` : img));
        if (b.alt) text.push(`[${b.alt}]`);
        break;
      }
      case 'button':
        html.push(row(button(String(b.label), link(b.href), (b.color as string) || color, String(b.align || 'center'))));
        text.push(`${b.label}: ${fillMergeFields(String(b.href), merge)}`);
        break;
      case 'features': {
        const items = (b.items as Array<{ title: string; text: string }>) || [];
        html.push(
          row(
            (b.heading ? `<h2 style="margin:8px 0 12px;font-size:20px;color:#111827;">${escapeHtml(String(b.heading))}</h2>` : '') +
              items
                .map((i) => `<p style="margin:0 0 10px;font-size:15px;line-height:1.5;color:#374151;"><strong style="color:#111827;">${escapeHtml(i.title)}</strong>${i.text ? `<br>${escapeHtml(i.text)}` : ''}</p>`)
                .join(''),
          ),
        );
        if (b.heading) text.push(String(b.heading).toUpperCase());
        for (const i of items) text.push(`- ${i.title}${i.text ? `: ${i.text}` : ''}`);
        break;
      }
      case 'products': {
        const list = ((b.productIds as string[]) || []).map((id) => input.products?.[id]).filter((p): p is RenderProduct => !!p);
        if (!list.length) break;
        const cells = list
          .map((p) => {
            const href = p.url ? ctx.href(p.url, p.url) || p.url : null;
            const img = p.imageUrl ? `<img src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(p.name)}" width="160" style="display:block;width:100%;max-width:160px;height:auto;border-radius:6px;margin:0 auto 8px;">` : '';
            const body = `${img}<div style="font-size:14px;font-weight:600;color:#111827;">${escapeHtml(p.name)}</div>${b.showPrices !== false && p.price ? `<div style="font-size:13px;color:#4b5563;">${escapeHtml(p.price)}</div>` : ''}`;
            return `<td width="33%" valign="top" style="padding:6px;text-align:center;">${href ? `<a href="${escapeHtml(href)}" style="text-decoration:none;">${body}</a>` : body}</td>`;
          })
          .reduce<string[][]>((rows, cell, i) => {
            if (i % 3 === 0) rows.push([]);
            rows[rows.length - 1].push(cell);
            return rows;
          }, [])
          .map((r) => `<tr>${r.join('')}</tr>`)
          .join('');
        html.push(row((b.heading ? `<h2 style="margin:8px 0 12px;font-size:20px;color:#111827;">${escapeHtml(String(b.heading))}</h2>` : '') + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${cells}</table>`));
        if (b.heading) text.push(String(b.heading).toUpperCase());
        for (const p of list) text.push(`- ${p.name}${b.showPrices !== false && p.price ? ` (${p.price})` : ''}${p.url ? `: ${p.url}` : ''}`);
        break;
      }
      case 'divider':
        html.push(row('<hr style="border:none;border-top:1px solid #e5e7eb;margin:8px 0;">'));
        text.push('----');
        break;
      case 'spacer':
        html.push(`<tr><td style="height:${Number(b.size) || 24}px;line-height:${Number(b.size) || 24}px;font-size:1px;">&nbsp;</td></tr>`);
        break;
    }
  }

  const f = input.footer;
  const unsub = merge.unsubscribe_url || '';
  const footerHtml =
    `<tr><td style="padding:24px 32px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.6;color:#6b7280;text-align:center;">` +
    `<div><strong>${escapeHtml(f.businessName)}</strong></div>` +
    (f.postalAddress ? `<div>${escapeHtml(f.postalAddress).replace(/\n/g, '<br>')}</div>` : '') +
    (f.note ? `<div style="margin-top:6px;">${escapeHtml(f.note)}</div>` : '') +
    `<div style="margin-top:8px;">You are getting this email because you are in touch with ${escapeHtml(f.businessName)}.` +
    (unsub ? ` <a href="${escapeHtml(unsub)}" style="color:#6b7280;text-decoration:underline;">Unsubscribe</a>` : '') +
    `</div></td></tr>`;

  const subject = fillMergeFields(input.subject, merge).replace(/[\r\n]+/g, ' ').trim();
  const preheader = fillMergeFields(input.preheader || '', merge);
  const pixel = input.track ? `<img src="${escapeHtml(input.track.openPixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px;">` : '';
  const doc =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">` +
    (preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>` : '') +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f4f6;"><tr><td align="center" style="padding:24px 8px;">` +
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:10px;">` +
    `<tr><td style="height:16px;"></td></tr>${html.join('')}${footerHtml}</table>${pixel}</td></tr></table></body></html>`;

  const footerText = [f.businessName, f.postalAddress, f.note || '', unsub ? `Unsubscribe: ${unsub}` : ''].filter(Boolean).join('\n');
  const body = text.filter((t) => t && t.trim()).join('\n\n');
  return { subject, html: doc, text: `${preheader ? `${preheader}\n\n` : ''}${body}\n\n--\n${footerText}\n` };
}

/** What is missing before a campaign may go out (empty = ready). Codes the UI translates. */
export function readinessProblems(input: {
  subject: string;
  blocks: EmailBlock[];
  audienceId?: string | null;
  fromAddressId?: string | null;
  postalAddress?: string | null;
  businessName?: string | null;
}): string[] {
  const out: string[] = [];
  if (!input.subject.trim()) out.push('no_subject');
  if (!input.blocks.length) out.push('no_content');
  if (!input.audienceId) out.push('no_audience');
  if (!input.fromAddressId) out.push('no_from_address');
  if (!(input.postalAddress || '').trim()) out.push('no_postal_address');
  if (!(input.businessName || '').trim()) out.push('no_business_name');
  return out;
}
