/**
 * Helpers for call-recording filename ↔ chat phone consistency checks.
 */

/** Hidden per-agent vault thread for recordings that did not match a CRM lead. */
export const UNMATCHED_CALL_VAULT_PREFIX = 'unmatched:';

export function unmatchedCallVaultPhone(userId: string): string {
  return `${UNMATCHED_CALL_VAULT_PREFIX}${userId}`;
}

export function isUnmatchedCallVaultPhone(
  phone: string | null | undefined,
): boolean {
  return String(phone || '').startsWith(UNMATCHED_CALL_VAULT_PREFIX);
}

export function digitsOnly(raw: string | null | undefined): string {
  return String(raw || '').replace(/\D/g, '');
}

export function phoneTail10(raw: string | null | undefined): string {
  const d = digitsOnly(raw);
  if (!d) return '';
  return d.length > 10 ? d.slice(-10) : d;
}

/** Indian mobiles: last 10 digits start with 6–9. Filters OEM timestamps. */
export function looksLikeMobileTail(raw: string | null | undefined): boolean {
  const tail = phoneTail10(raw);
  return /^[6-9]\d{9}$/.test(tail);
}

/**
 * OEM recorders often name files `{phone}-{yyMMddHHmm}.mp3` (or `_` stamp).
 * The trailing stamp is not part of the phone — strip it before digit extraction.
 */
export function stripOemTimestampSuffix(base: string): string {
  return base.replace(
    /[-_]((?:20)?\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?)$/,
    '',
  );
}

/**
 * Extract callee phone from canonical / OEM recording filenames.
 * Prefers `call_<phone>_…`, then phone left after stripping OEM date stamps,
 * then other mobile-looking digit runs.
 */
export function phoneFromRecordingFileName(
  fileName: string | null | undefined,
): string | null {
  if (!fileName) return null;
  const base = stripOemTimestampSuffix(fileName.replace(/\.[^.]+$/, ''));

  const callPref = /^call_(\d{8,15})(?:_|$)/i.exec(base);
  if (callPref?.[1] && looksLikeMobileTail(callPref[1])) {
    return phoneTail10(callPref[1]);
  }

  // Prefer standalone 10-digit Indian mobiles before longer glued runs.
  for (const m of base.matchAll(/(?<!\d)([6-9]\d{9})(?!\d)/g)) {
    if (looksLikeMobileTail(m[1])) return phoneTail10(m[1]);
  }

  // Do not let hyphens glue phone + leftover digits into one run.
  const matches = base.match(/\+?\d[\d\s()]{7,}\d/g) || [];
  for (const m of matches) {
    const d = digitsOnly(m);
    if (d.length >= 18) {
      const head10 = d.slice(0, 10);
      if (looksLikeMobileTail(head10)) return phoneTail10(head10);
      if (d.startsWith('91') && looksLikeMobileTail(d.slice(2, 12))) {
        return phoneTail10(d.slice(2, 12));
      }
    }
    if (looksLikeMobileTail(m)) return phoneTail10(m);
  }
  return null;
}

/** Extract a mobile from a recording fingerprint basename (`sz:…:mt:…:OEMNAME`). */
export function phoneFromRecordingFingerprint(
  fingerprint: string | null | undefined,
): string | null {
  if (!fingerprint) return null;
  const base = fingerprint.includes(':')
    ? fingerprint.slice(fingerprint.lastIndexOf(':') + 1)
    : fingerprint;
  return phoneFromRecordingFileName(base);
}

/**
 * Prefer OEM original filename when it embeds a different mobile than the
 * canonical `call_<chatPhone>_…` name (dial-session forge / mis-attach).
 */
export function truthPhoneFromRecordingMeta(meta: {
  fileName?: string | null;
  originalFileName?: string | null;
  phone?: string | null;
} | null | undefined): string | null {
  if (!meta) return null;
  const fromOriginal = phoneFromRecordingFileName(meta.originalFileName);
  const fromCanonical = phoneFromRecordingFileName(meta.fileName);
  const fromPhoneField =
    meta.phone && looksLikeMobileTail(meta.phone)
      ? phoneTail10(meta.phone)
      : null;

  if (fromOriginal) {
    // Original digits win when they disagree with the forged canonical name.
    if (fromCanonical && fromOriginal !== fromCanonical) {
      return fromOriginal;
    }
    return fromOriginal;
  }

  // Explicit CallLog / match phone that disagrees with chat-stamped filename.
  if (fromPhoneField && fromCanonical && fromPhoneField !== fromCanonical) {
    return fromPhoneField;
  }
  if (fromPhoneField && !fromCanonical) return fromPhoneField;
  return fromCanonical;
}

export function phonesMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const ta = phoneTail10(a);
  const tb = phoneTail10(b);
  if (!ta || !tb) return false;
  return ta === tb;
}
