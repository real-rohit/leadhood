/**
 * Sending helpers for email campaigns: per-org throttle, recipient tokens, List-Unsubscribe
 * headers, public tracking URLs, CSV contacts and skip reasons. Pure.
 */
import { randomBytes } from 'crypto';
import { normalizeEmailAddress } from '../../email/utils/email-address.util.js';

/** Hard ceiling whatever the org setting says (a relay / SES account limit, not a plan). */
export const MAX_SEND_RATE_PER_MINUTE = 600;
export const MIN_SEND_RATE_PER_MINUTE = 1;
/** One worker batch never sends more than this, so pause / cancel take effect quickly. */
export const MAX_BATCH = 50;
export const MAX_CSV_CONTACTS = 20000;
export const MAX_TEST_RECIPIENTS = 5;

export function clampRate(rate: unknown): number {
  const n = Math.round(Number(rate));
  if (!Number.isFinite(n)) return 60;
  return Math.min(MAX_SEND_RATE_PER_MINUTE, Math.max(MIN_SEND_RATE_PER_MINUTE, n));
}

/** How many the next batch may send: the org's rate minus what it sent in the last minute. */
export function batchAllowance(ratePerMinute: number, sentLastMinute: number): number {
  return Math.max(0, Math.min(MAX_BATCH, clampRate(ratePerMinute) - Math.max(0, sentLastMinute)));
}

/** Delay before the next batch: soon when there was room, else after the minute window. */
export function nextBatchDelayMs(allowance: number, sentNow: number): number {
  if (allowance <= 0) return 15_000;
  return sentNow >= allowance ? 5_000 : 1_000;
}

export function newRecipientToken(): string {
  return randomBytes(18).toString('base64url');
}

export function isRecipientToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,48}$/.test(value);
}

/** Base of the public tracking / unsubscribe endpoints (the backend, `/api` included). */
export function publicApiBase(env: NodeJS.ProcessEnv = process.env): string {
  const base = (env.API_PUBLIC_URL || env.BACKEND_URL || 'http://localhost:4000').trim().replace(/\/+$/, '');
  return base.endsWith('/api') ? base : `${base}/api`;
}

export function publicAppBase(env: NodeJS.ProcessEnv = process.env): string {
  return (env.FRONTEND_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
}

export function trackingUrls(token: string, env: NodeJS.ProcessEnv = process.env) {
  const api = publicApiBase(env);
  return {
    openPixelUrl: `${api}/public/email/o/${token}.gif`,
    clickUrl: (index: number) => `${api}/public/email/c/${token}/${index}`,
    /** One-click (RFC 8058) POST target; a GET opens the page below. */
    unsubscribeApiUrl: `${api}/public/email/u/${token}`,
    /** Page the footer link opens: shows the business and a confirm button. */
    unsubscribePageUrl: `${publicAppBase(env)}/unsubscribe/${token}`,
  };
}

/** RFC 2369 + RFC 8058 headers: Gmail / Yahoo bulk-sender rules need both. */
export function listUnsubscribeHeaders(apiUrl: string, mailto?: string | null): Record<string, string> {
  const parts = [`<${apiUrl}>`];
  if (mailto) parts.push(`<mailto:${mailto}?subject=unsubscribe>`);
  return {
    'List-Unsubscribe': parts.join(', '),
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    Precedence: 'bulk',
  };
}

/** Opens by privacy proxies / scanners (Apple MPP, Google image proxy is fine). */
export function isMachineOpen(userAgent: string | undefined | null): boolean {
  const ua = (userAgent || '').toLowerCase();
  return /bot|crawler|spider|preview|scanner|barracuda|mimecast|proofpoint/.test(ua);
}

export type SkipReason =
  | 'no_email'
  | 'invalid_email'
  | 'duplicate'
  | 'unsubscribed'
  | 'suppressed'
  | 'no_consent'
  | 'cancelled';

/**
 * Decide each person of an audience: send, or skip with a reason. `seen` keeps duplicates out
 * across sources. Consent: `opt_in_only` needs an explicit `subscribed` record.
 */
export function classifyRecipient(input: {
  rawEmail: string | null | undefined;
  seen: Set<string>;
  unsubscribed: Set<string>;
  suppressed: Set<string>;
  subscribed: Set<string>;
  consentMode: 'opt_out' | 'opt_in_only';
}): { email: string | null; skip: SkipReason | null } {
  if (!input.rawEmail || !String(input.rawEmail).trim()) return { email: null, skip: 'no_email' };
  const email = normalizeEmailAddress(input.rawEmail);
  if (!email) return { email: null, skip: 'invalid_email' };
  if (input.seen.has(email)) return { email, skip: 'duplicate' };
  input.seen.add(email);
  if (input.unsubscribed.has(email)) return { email, skip: 'unsubscribed' };
  if (input.suppressed.has(email)) return { email, skip: 'suppressed' };
  if (input.consentMode === 'opt_in_only' && !input.subscribed.has(email)) return { email, skip: 'no_consent' };
  return { email, skip: null };
}

/** One CSV line → cells (quotes, doubled quotes, commas or semicolons). */
function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export type CsvContact = { email: string; name: string | null; fields: Record<string, string> };

/**
 * CSV text → contacts. The header row names the columns; `email` (or e-mail / email address) is
 * required, `name` (or first name + last name) optional, every other column becomes a merge field.
 */
export function parseContactsCsv(csv: string): { contacts: CsvContact[]; invalid: number; duplicates: number; error?: string } {
  const lines = (csv || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { contacts: [], invalid: 0, duplicates: 0, error: 'empty' };
  const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
  const header = splitCsvLine(lines[0], sep).map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  const emailCol = header.findIndex((h) => ['email', 'e_mail', 'email_address', 'mail'].includes(h));
  if (emailCol < 0) return { contacts: [], invalid: 0, duplicates: 0, error: 'no_email_column' };
  const nameCol = header.findIndex((h) => ['name', 'full_name', 'contact_name'].includes(h));
  const firstCol = header.indexOf('first_name');
  const lastCol = header.indexOf('last_name');
  const seen = new Set<string>();
  const contacts: CsvContact[] = [];
  let invalid = 0;
  let duplicates = 0;
  for (const line of lines.slice(1)) {
    if (contacts.length >= MAX_CSV_CONTACTS) break;
    const cells = splitCsvLine(line, sep);
    const email = normalizeEmailAddress(cells[emailCol]);
    if (!email) {
      invalid++;
      continue;
    }
    if (seen.has(email)) {
      duplicates++;
      continue;
    }
    seen.add(email);
    const name =
      (nameCol >= 0 ? cells[nameCol] : [firstCol >= 0 ? cells[firstCol] : '', lastCol >= 0 ? cells[lastCol] : ''].join(' ')).trim() || null;
    const fields: Record<string, string> = {};
    header.forEach((h, i) => {
      if (i === emailCol || i === nameCol || !h) return;
      if (cells[i]) fields[h] = cells[i].slice(0, 500);
    });
    contacts.push({ email, name: name ? name.slice(0, 255) : null, fields });
  }
  return { contacts, invalid, duplicates };
}

/** Is the error a hard bounce (no such mailbox / domain)? */
export function isPermanentFailure(result: { permanent?: boolean; error?: string } | undefined): boolean {
  if (!result) return false;
  if (result.permanent) return true;
  return /\b5\.1\.[0-9]\b|user unknown|no such user|does not exist|mailbox unavailable|ENOTFOUND/i.test(result.error || '');
}
