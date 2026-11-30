/**
 * Why the AI could not read a group photo / PDF, in words the team can act on (owner 2026-11-21:
 * "say in the group why the photo was not read and that the entry is not saved"). Read from the
 * provider error text: credits / quota, a busy or down service, or a file it could not open.
 */
export type ReadFailureReason = 'credits' | 'busy' | 'file' | 'service';

export function readFailureReason(err: unknown): ReadFailureReason {
  const e = err as { status?: unknown; message?: unknown; response?: { message?: unknown } } | null;
  const text = `${e?.status ?? ''} ${e?.response?.message ?? ''} ${e?.message ?? err ?? ''}`.toLowerCase();
  if (/\b402\b|prepayment|credit|quota|billing|insufficient[_ ]?(funds|balance)|resource[_ ]?exhausted/.test(text)) return 'credits';
  if (/\b(429|500|502|503|504)\b|rate.?limit|overloaded|unavailable|timed? ?out|timeout|econnreset|etimedout|socket hang up/.test(text)) return 'busy';
  if (/unsupported|invalid (image|file|mime|argument)|could not (open|decode|process)|corrupt|mime ?type|unable to process input image/.test(text)) return 'file';
  return 'service';
}

/** The group-bot message key that tells the sender why, and that nothing was saved. */
export function readFailureMessageKey(reason: ReadFailureReason | undefined | null) {
  switch (reason) {
    case 'credits':
      return 'gb.read.photoFailed.credits' as const;
    case 'busy':
      return 'gb.read.photoFailed.busy' as const;
    case 'file':
      return 'gb.read.photoFailed.file' as const;
    default:
      return 'gb.read.photoFailed' as const;
  }
}

/**
 * An answer meant for every entry of a post ("ye jitni bhi photo hai sab old stock hai", "sabhi ka
 * marka SRS", "all of them"): it goes to each open entry split from that post, not just one.
 */
export function appliesToAllEntries(text: string): boolean {
  const t = ` ${String(text || '').toLowerCase()} `;
  return /\b(sab|sabhi|sbhi|sb|sabka|sbka|sabhi ka|sare|saare|sara|saara|jitni bhi|jitne bhi|har ek|harek|all|every|each)\b/.test(t)
    || /सब|सभी|सारे|सारी|जितनी भी|जितने भी|हर एक/.test(t);
}

/**
 * Someone asks the bot how to fill the group's form ("details me kya chahiye?", "aap photo read
 * karo", "what details do you need"): the bot lists the form's questions instead of searching
 * saved entries.
 */
export function isFormHelpAsk(text: string): boolean {
  const t = String(text || '').toLowerCase();
  return /kya\s*(chahiye|chaiye|chahie|caheye|bhej|bhejna|details)|(what|which)\s+details|details?\s+(chahiye|chaiye|caheye)|photo\s*(read|padh)|read\s*(kro|karo|kar\s*do)|fill\s*(kro|karo|kar\s*do)|क्या\s*चाहिए|क्या\s*भेज/.test(t);
}
