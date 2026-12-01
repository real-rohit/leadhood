import { createHash } from 'crypto';

/** conversations.customerPhone for an email contact. Max 50 chars (column size). */
export const EMAIL_CUSTOMER_PREFIX = 'email:';

const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Lowercase + trim; null when it isn't a plain address. */
export function normalizeEmailAddress(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const value = String(raw).trim().replace(/^<|>$/g, '').toLowerCase();
  if (value.length > 254 || !EMAIL_RE.test(value)) return null;
  return value;
}

/** rahul+quotes@ventaiq.si → rahul@ventaiq.si (plus-addressing delivers to the base box). */
export function stripPlusTag(address: string): string {
  const [local, domain] = address.split('@');
  const plus = local.indexOf('+');
  return plus > 0 ? `${local.slice(0, plus)}@${domain}` : address;
}

export function emailDomainOf(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1);
}

/** email:<address>, or a stable hash when the address would not fit in 50 chars. */
export function emailCustomerId(address: string): string {
  const id = `${EMAIL_CUSTOMER_PREFIX}${address}`;
  if (id.length <= 50) return id;
  return `${EMAIL_CUSTOMER_PREFIX}h${createHash('sha256').update(address).digest('hex').slice(0, 43)}`;
}

export function isEmailCustomerId(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(EMAIL_CUSTOMER_PREFIX);
}

/** A username a person can pick: a-z 0-9 . _ - , 2–40 chars, no leading/trailing dot. */
export function isValidMailboxLocalPart(local: string): boolean {
  return (
    /^[a-z0-9][a-z0-9._-]{0,38}[a-z0-9]$/.test(local) && !local.includes('..')
  );
}

/** Names nobody may take on a shared platform domain. */
export const RESERVED_LOCAL_PARTS = new Set([
  'postmaster',
  'abuse',
  'hostmaster',
  'webmaster',
  'mailer-daemon',
  'noreply',
  'no-reply',
  'root',
  'admin',
  'security',
  'dmarc',
]);

/** "Re: Re: FW: Price" → "Price" */
export function normalizeSubject(subject: string | null | undefined): string {
  let s = (subject || '').trim();
  for (;;) {
    const next = s.replace(/^\s*(re|fw|fwd|aw|sv|wg)\s*(\[\d+\])?\s*:\s*/i, '');
    if (next === s) break;
    s = next;
  }
  return s.trim();
}

export function replySubject(subject: string | null | undefined): string {
  const base = normalizeSubject(subject);
  return base ? `Re: ${base}` : 'Re: your message';
}

/** <a@b> ids as written in headers. */
export function wrapMessageId(id: string): string {
  const v = id.trim();
  return v.startsWith('<') ? v : `<${v}>`;
}

export function unwrapMessageId(id: string | null | undefined): string {
  return (id || '').trim().replace(/^<|>$/g, '');
}

/**
 * Only the new part of a reply: drops "On … wrote:" blocks, "-----Original Message-----",
 * Outlook "From: … Sent:" headers and ">" quoted lines. The full mail stays in metadata.
 */
export function stripQuotedReply(text: string | null | undefined): string {
  if (!text) return '';
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (/^-{2,}\s*(original message|forwarded message)\s*-{2,}$/i.test(trimmed))
      break;
    if (/^on\b.{0,200}\bwrote:\s*$/i.test(trimmed)) break;
    // "On Mon, 3 Oct 2026 at 10:00, Rahul <r@x.com>" wrapped onto the next line
    if (
      /^on\b.{0,200}$/i.test(trimmed) &&
      /wrote:\s*$/i.test((lines[i + 1] || '').trim())
    )
      break;
    if (
      /^from:\s.+/i.test(trimmed) &&
      lines.slice(i + 1, i + 4).some((l) => /^(sent|date):\s/i.test(l.trim()))
    )
      break;
    if (trimmed === '-- ' || line === '-- ') break; // signature separator
    if (trimmed.startsWith('>')) continue;
    out.push(line);
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Plain-text fallback from HTML (no DOM on the server). */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Agent/AI text → simple HTML body (paragraphs + line breaks). */
export function textToHtml(text: string, signature?: string | null): string {
  const body = escapeHtml(text).replace(/\n/g, '<br>');
  const sig = signature?.trim()
    ? `<br><br><div style="color:#555">${escapeHtml(signature.trim()).replace(/\n/g, '<br>')}</div>`
    : '';
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${body}${sig}</div>`;
}

/**
 * Mail that no person typed: bounces, auto-replies, newsletters, list mail.
 * Kept in the mailbox but never turned into a lead or answered by the AI.
 */
export function isAutomatedMail(params: {
  mailFrom?: string | null;
  fromAddress?: string | null;
  headers?: Record<string, string | undefined>;
}): boolean {
  const h = params.headers || {};
  const autoSubmitted = (h['auto-submitted'] || '').toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') return true;
  if (h['list-id'] || h['list-unsubscribe']) return true;
  const precedence = (h['precedence'] || '').toLowerCase();
  if (['bulk', 'list', 'junk', 'auto_reply'].includes(precedence)) return true;
  if (h['x-autoreply'] || h['x-autorespond']) return true;
  const mailFrom = (params.mailFrom || '').trim();
  if (mailFrom === '' || mailFrom === '<>') return true; // bounce (null sender)
  const local = (params.fromAddress || '').split('@')[0]?.toLowerCase() || '';
  return /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)$/.test(
    local,
  );
}
