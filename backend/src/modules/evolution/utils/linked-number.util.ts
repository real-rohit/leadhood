/**
 * Which WhatsApp account a QR scan really linked, compared with the number saved for it.
 *
 * 2026-11-21 (Stone eXpert): "Chotu Ji 2" was saved as 7339722033, but its QR was scanned with
 * the phone of 7339822033. For three days every message sent "via Chotu Ji 2" went out from
 * 7339822033, and nothing in Leadhood noticed. Every "open" now checks the linked account.
 */

/** Digits of a phone or a WhatsApp JID ("917339822033@s.whatsapp.net", "917339822033:12@…"). */
export function phoneDigits(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).split('@')[0].split(':')[0];
  return s.replace(/\D/g, '');
}

/**
 * Same phone, ignoring format: "+91 73397 22033", "917339722033" and "7339722033" match.
 * With 10+ digits on both sides the last 10 digits decide (country code may be missing on one).
 */
export function samePhone(a: unknown, b: unknown): boolean {
  const x = phoneDigits(a);
  const y = phoneDigits(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length >= 10 && y.length >= 10) return x.slice(-10) === y.slice(-10);
  return false;
}

/** The linked account from a CONNECTION_UPDATE webhook (Evolution sends data.wuid on "open"). */
export function linkedNumberFromWebhook(payload: Record<string, any>): string {
  return phoneDigits(payload?.data?.wuid ?? payload?.data?.ownerJid ?? payload?.wuid);
}

/** The linked account from an Evolution fetchInstances row. */
export function linkedNumberFromEvolutionRow(row: Record<string, any> | null | undefined): string {
  if (!row) return '';
  return phoneDigits(row.ownerJid ?? row.instance?.ownerJid ?? row.instance?.owner ?? row.number);
}

export type LinkedNumberCheck =
  | { kind: 'unknown' } // no linked account known yet
  | { kind: 'no_saved_number'; linked: string } // nothing saved: the linked one may be filled in
  | { kind: 'match'; linked: string }
  | { kind: 'mismatch'; expected: string; linked: string };

export function checkLinkedNumber(saved: unknown, linked: unknown): LinkedNumberCheck {
  const l = phoneDigits(linked);
  if (!l) return { kind: 'unknown' };
  const s = phoneDigits(saved);
  if (!s) return { kind: 'no_saved_number', linked: l };
  return samePhone(s, l) ? { kind: 'match', linked: l } : { kind: 'mismatch', expected: s, linked: l };
}

/** Saved in whatsapp_instances.metadata.wrongNumber while a wrong phone is linked. */
export interface WrongNumberMeta {
  expected: string;
  linked: string;
  at: string;
}
