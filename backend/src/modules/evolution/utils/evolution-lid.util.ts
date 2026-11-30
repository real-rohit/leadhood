/**
 * WhatsApp "LID" addressing: newer chats name the customer by an opaque `…@lid` id. Evolution adds
 * the real number as `key.remoteJidAlt` (`…@s.whatsapp.net`) — but not always. When a business
 * turns on "AI from Meta", WhatsApp often sends the LID alone, so we keep our own LID → phone map.
 */

export interface EvolutionMessageKey {
  remoteJid?: string;
  remoteJidAlt?: string;
  fromMe?: boolean;
  id?: string;
  [k: string]: unknown;
}

export function isLidJid(jid: unknown): jid is string {
  return typeof jid === 'string' && jid.trim().toLowerCase().endsWith('@lid');
}

export function isPhoneJid(jid: unknown): jid is string {
  return typeof jid === 'string' && /^\d{6,}@s\.whatsapp\.net$/i.test(jid.trim());
}

/** The LID part of a `…@lid` jid (digits before the @), or null. */
export function lidDigits(jid: unknown): string | null {
  if (!isLidJid(jid)) return null;
  const digits = jid.trim().split('@')[0].split(':')[0];
  return /^\d+$/.test(digits) ? digits : null;
}

/** `{ lid, phoneJid }` when this key names the same chat both ways, else null. */
export function lidPhonePair(
  key: EvolutionMessageKey | undefined | null,
): { lid: string; phoneJid: string } | null {
  const lid = lidDigits(key?.remoteJid);
  const alt = typeof key?.remoteJidAlt === 'string' ? key.remoteJidAlt.trim() : '';
  if (!lid || !isPhoneJid(alt)) return null;
  return { lid, phoneJid: alt };
}

/** A 1:1 chat key that has only a LID and no phone number. */
export function needsLidPhone(key: EvolutionMessageKey | undefined | null): boolean {
  return isLidJid(key?.remoteJid) && !isPhoneJid(key?.remoteJidAlt);
}

/** First phone jid any of these Evolution records gives for the LID chat. */
export function phoneJidFromRecords(records: unknown[] | null | undefined): string | null {
  for (const r of records || []) {
    const key = (r as { key?: EvolutionMessageKey })?.key;
    const pair = lidPhonePair(key);
    if (pair) return pair.phoneJid;
  }
  return null;
}
