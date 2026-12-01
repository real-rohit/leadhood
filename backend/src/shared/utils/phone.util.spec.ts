/**
 * S4 phone utility: the four old variants now delegate here. Each old function is frozen below exactly
 * as it was on `harshit/chat-brain-v3` (commit 9f96cda9c) and compared with the new code on real-shaped
 * samples (the shapes seen in Stone eXpert's leads.phone, conversations.customer_phone and form answers,
 * with made-up digits) plus 20,000 random strings.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import { CALLING_CODES_LONGEST_FIRST } from '../../modules/leads/utils/phone-country.util.js';
import {
  phoneLast10 as socialPhoneLast10,
  phonesMatchLast10,
} from '../../modules/leads/utils/social-wa-merge-match.util.js';
import { phoneLast10 as formPhoneLast10 } from '../../modules/operations/forms/form-lead-link.util.js';
import { normalizeOpsPhone } from '../../modules/operations/utils/ops-phone.util.js';
import {
  coerceRealPhoneString,
  isPlatformSenderId as leadsIsPlatformSenderId,
  normalizePhoneNumber as leadsNormalizePhoneNumber,
} from '../../modules/leads/utils/phone.util.js';
import {
  formatPhoneForDisplay,
  phoneLastN,
  phoneMatchKey,
  phoneMatchKeySql,
  phoneVariantDisagreement,
  phonesMatch,
} from './phone.util.js';

// ---- frozen old code (do not edit) ----
function oldIsPlatformSenderId(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.startsWith('email:')) return true;
  if (trimmed.startsWith('+')) return false;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 14) return false;
  if (digits.length <= 13 && /^[6-9]\d{9}$/.test(digits.slice(-10)))
    return false;
  return /^\d{14,20}$/.test(digits);
}
function oldNormalizePhoneNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  return digits;
}
function oldCoerceRealPhoneString(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || oldIsPlatformSenderId(trimmed)) return null;
  const normalized = oldNormalizePhoneNumber(trimmed);
  return normalized.length >= 10 ? normalized : null;
}
function oldSocialPhoneLast10(raw: string | null | undefined): string | null {
  const coerced = oldCoerceRealPhoneString(raw);
  if (!coerced) return null;
  const digits = oldNormalizePhoneNumber(coerced);
  return digits.length >= 10 ? digits.slice(-10) : null;
}
function oldFormPhoneLast10(value: unknown): string | null {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 8 ? digits.slice(-10) : null;
}
const OLD_CODES = [...new Set(CALLING_CODES_LONGEST_FIRST)];
function oldNormalizeIndiaTenDigit(raw: string): string | null {
  let digits = String(raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (/^\d{10}$/.test(digits)) return digits;
  return null;
}
function oldNormalizeOpsPhone(
  raw: unknown,
  allowCountrySelect: boolean,
): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (!allowCountrySelect) return oldNormalizeIndiaTenDigit(text);
  const digits = text.replace(/\D/g, '').replace(/^00/, '');
  if (!digits) return null;
  if (/^\d{10}$/.test(digits)) return digits;
  for (const code of OLD_CODES) {
    if (!digits.startsWith(code)) continue;
    const national = digits.slice(code.length);
    if (national.length < 4 || national.length > 14) continue;
    if (digits.length > 15) continue;
    if (code === '91' && national.length === 10) return national;
    return `+${code}${national}`;
  }
  return null;
}
/** JS mirror of the old SQL `right(regexp_replace(COALESCE(col, ''), '[^0-9]', '', 'g'), 10)`. */
function oldLast10SqlJs(raw: string | null): string {
  return (raw ?? '').replace(/[^0-9]/g, '').slice(-10);
}
// ---- end frozen code ----

/** Shapes seen on prod (digits made up). */
const SAMPLES: Array<string | null | undefined> = [
  null,
  undefined,
  '',
  '   ',
  '9876543210',
  '919876543210',
  '+919876543210',
  '+91 98765 43210',
  '+91-98765-43210',
  '09876543210',
  '091 98765 43210',
  '0091 9876543210',
  '(+91) 98765 43210',
  '98765 43210',
  '98765-43210',
  '1234567890',
  '911234567890',
  '+911234567890',
  '5123456789',
  '+6596166111',
  '6596166111',
  '+65 9185 3080',
  '6591853080',
  '971501234567',
  '+971 50 123 4567',
  '14155550123',
  '+1 (415) 555-0123',
  '447700900123',
  '+44 7700 900123',
  '79161234567',
  '+7 916 123-45-67',
  '8613800138000',
  '+86 138 0013 8000',
  '84912345678',
  '0141 2345678',
  '01412345678',
  '22345678',
  '022 2345 6789',
  '0222345678',
  '12345678',
  '123456789',
  '1234567',
  '123',
  'abc',
  'call me',
  'n/a',
  '9876543210 / 9123456780',
  'Mob: 9876543210',
  '217158529331237:14',
  '217158529331237',
  '1234567890123456',
  '12345678901234',
  '123456789012345',
  '919876543210123',
  '9198765432101',
  'email:someone@example.com',
  'email:',
  '+00919876543210',
  '00971501234567',
  '٠٩٨٧٦٥٤٣٢١٠',
  '９８７６５４３２１０',
  '9876543210\n',
  '\t+91 9876543210 ',
];

describe('S4 phone utility: old variants unchanged', () => {
  it('isPlatformSenderId and normalizePhoneNumber are the same code', () => {
    for (const s of SAMPLES) {
      if (typeof s !== 'string') continue;
      expect(leadsIsPlatformSenderId(s)).toBe(oldIsPlatformSenderId(s));
      expect(leadsNormalizePhoneNumber(s)).toBe(oldNormalizePhoneNumber(s));
      expect(coerceRealPhoneString(s)).toBe(oldCoerceRealPhoneString(s));
    }
  });

  it('lead / chat phoneLast10 (real mode) matches the old one', () => {
    for (const s of SAMPLES)
      expect([s, socialPhoneLast10(s as string)]).toEqual([
        s,
        oldSocialPhoneLast10(s as string),
      ]);
  });

  it('form phoneLast10 (answer mode) matches the old one', () => {
    for (const s of [...SAMPLES, 9876543210, 0, {}, []])
      expect([s, formPhoneLast10(s)]).toEqual([s, oldFormPhoneLast10(s)]);
  });

  it('normalizeOpsPhone matches the old one, with and without a country picker', () => {
    for (const s of SAMPLES)
      for (const allow of [true, false])
        expect([s, allow, normalizeOpsPhone(s, allow)]).toEqual([
          s,
          allow,
          oldNormalizeOpsPhone(s, allow),
        ]);
  });

  it('SQL match key is the same SQL text', () => {
    const { sql: text } = new PgDialect().sqlToQuery(phoneMatchKeySql('x'));
    expect(text).toBe(
      "right(regexp_replace(COALESCE($1, ''), '[^0-9]', '', 'g'), 10)",
    );
  });

  it('20,000 random strings give the same answers', () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const alphabet = '0123456789+ -()0912:abe@.';
    for (let i = 0; i < 20000; i++) {
      const len = Math.floor(rnd() * 20);
      let s = '';
      for (let j = 0; j < len; j++)
        s += alphabet[Math.floor(rnd() * alphabet.length)];
      if (rnd() < 0.05) s = `email:${s}`;
      expect(socialPhoneLast10(s)).toBe(oldSocialPhoneLast10(s));
      expect(formPhoneLast10(s)).toBe(oldFormPhoneLast10(s));
      expect(normalizeOpsPhone(s, true)).toBe(oldNormalizeOpsPhone(s, true));
      expect(normalizeOpsPhone(s, false)).toBe(oldNormalizeOpsPhone(s, false));
      expect(leadsIsPlatformSenderId(s)).toBe(oldIsPlatformSenderId(s));
    }
  });

  it('the SQL key equals the answer key whenever the answer key exists', () => {
    for (const s of SAMPLES) {
      const answer = oldFormPhoneLast10(s);
      if (answer) expect(oldLast10SqlJs(s ?? null)).toBe(answer);
    }
  });
});

describe('S4 phone utility: new helpers', () => {
  it('phonesMatch compares on the last 10 digits', () => {
    expect(phonesMatch('+91 98765 43210', '09876543210')).toBe(true);
    expect(phonesMatch('9876543210', '9876543211')).toBe(false);
    expect(phonesMatch('217158529331237', '217158529331237')).toBe(false); // PSIDs never match
    expect(phonesMatch('22345678', '022 2345678', 'answer')).toBe(false);
    expect(phonesMatchLast10('+919876543210', '9876543210')).toBe(true);
  });

  it('phoneMatchKey real vs answer', () => {
    expect(phoneMatchKey('22345678')).toBeNull();
    expect(phoneMatchKey('22345678', 'answer')).toBe('22345678');
  });

  it('phoneLastN', () => {
    expect(phoneLastN('+91 98765 43210', 7)).toBe('6543210');
    expect(phoneLastN('123', 7)).toBeNull();
    expect(phoneLastN('+919876543210', 12)).toBe('919876543210');
  });

  it('display keeps foreign numbers as they are', () => {
    expect(formatPhoneForDisplay('9876543210')).toBe('+91 98765 43210');
    expect(formatPhoneForDisplay('919876543210')).toBe('+91 98765 43210');
    expect(formatPhoneForDisplay('+6596166111')).toBe('+6596166111');
    expect(formatPhoneForDisplay('971501234567')).toBe('+971501234567');
    expect(formatPhoneForDisplay('5123456789')).toBe('5123456789'); // a bare US local stays bare
    expect(formatPhoneForDisplay('217158529331237')).toBe('217158529331237');
    expect(formatPhoneForDisplay('email:a@b.c')).toBe('email:a@b.c');
    expect(formatPhoneForDisplay('abc')).toBe('abc');
  });

  it('disagreement categories', () => {
    expect(phoneVariantDisagreement('9876543210')).toBe('none');
    expect(phoneVariantDisagreement('22345678')).toBe('short_number');
    expect(phoneVariantDisagreement('217158529331237')).toBe('platform_id');
    expect(phoneVariantDisagreement('1234')).toBe('too_short');
    expect(phoneVariantDisagreement(null)).toBe('none');
  });
});
