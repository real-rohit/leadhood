/**
 * A team member's WhatsApp numbers: profile.whatsappNumber is the one messages go to; profile
 * extraWhatsappNumbers are the member's other numbers (an office SIM, a second phone). Every number
 * says who a sender is — group bots, call recordings, "never a customer" — but only the main one
 * receives messages.
 */
import { sql, type SQL } from 'drizzle-orm';

export const MAX_EXTRA_WHATSAPP_NUMBERS = 5;

function tail10(raw: unknown): string {
  return String(raw ?? '').replace(/\D/g, '').slice(-10);
}

/** The main number followed by the extra ones, as stored (trimmed, no blanks). */
export function memberWhatsappNumbers(profile: unknown): string[] {
  const p = (profile && typeof profile === 'object' ? profile : {}) as Record<string, unknown>;
  const main = typeof p.whatsappNumber === 'string' ? p.whatsappNumber.trim() : '';
  const extra = Array.isArray(p.extraWhatsappNumbers) ? p.extraWhatsappNumbers : [];
  return [main, ...extra.map((x) => (typeof x === 'string' ? x.trim() : ''))].filter(Boolean);
}

/**
 * Clean a list of extra numbers: trimmed, at least 10 digits, one per last-10-digits, not the main
 * number, at most MAX_EXTRA_WHATSAPP_NUMBERS.
 */
export function cleanExtraWhatsappNumbers(input: unknown, mainNumber?: string | null): string[] {
  const seen = new Set<string>();
  const main = tail10(mainNumber);
  if (main.length === 10) seen.add(main);
  const out: string[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    const tail = tail10(value);
    if (tail.length !== 10 || seen.has(tail)) continue;
    seen.add(tail);
    out.push(value);
  }
  return out.slice(0, MAX_EXTRA_WHATSAPP_NUMBERS);
}

/** SQL: this users.profile has a WhatsApp number (main or extra) ending in these 10 digits. */
export function profileHasPhoneTail(profile: SQL, tail: string): SQL {
  return sql`(
    right(regexp_replace(coalesce(${profile}->>'whatsappNumber', ''), '[^0-9]', '', 'g'), 10) = ${tail}
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(${profile}->'extraWhatsappNumbers') = 'array' THEN ${profile}->'extraWhatsappNumbers' ELSE '[]'::jsonb END
      ) AS extra_number(n)
      WHERE right(regexp_replace(extra_number.n, '[^0-9]', '', 'g'), 10) = ${tail}
    )
  )`;
}
