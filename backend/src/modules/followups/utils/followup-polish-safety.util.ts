/**
 * Guard Session Keeper / follow-up "context polish" from inventing deals.
 * A generic nudge like "just checking in" must never become
 * "I've booked Agora Beige at ₹265" because the customer said "ok".
 */

const COMMITMENT_PATTERNS: RegExp[] = [
  /\bi(['’]?ve| have)\s+booked\b/i,
  /\bbooked\s+(the|it|this|your|for\s+you)\b/i,
  /\bbooking\s+(is\s+)?(confirmed|done|complete|completed)\b/i,
  /\b(order|deal|payment)\s+(is\s+)?(confirmed|placed|done|complete|received)\b/i,
  /\bi(['’]?ve| have)\s+(confirmed|reserved|allotted|allocated)\b/i,
  /\b(reserved|allotted|allocated)\s+(for\s+you|your)\b/i,
  /\bconfirm(ed|ation)?\s+(your\s+)?(booking|order|deal)\b/i,
  /\b(maine|humne)\s+(book|confirm|reserve)\s*(kar\s*)?(diya|liya|kardiya)\b/i,
  /\bbooking\s+(ho\s+gayi|hogayi|kar\s+di|kardi)\b/i,
  /\b(order|deal)\s+(ho\s+gaya|hogaya|confirm\s+ho\s+gaya)\b/i,
];

export function hasCommitmentClaim(text?: string | null): boolean {
  if (!text || !text.trim()) return false;
  return COMMITMENT_PATTERNS.some((re) => re.test(text));
}

/**
 * True when polish invents a booking/order/confirmation that the planned
 * follow-up did not already claim.
 */
export function introducesUnplannedCommitment(
  plannedMessage?: string | null,
  polishedMessage?: string | null,
): boolean {
  if (!hasCommitmentClaim(polishedMessage)) return false;
  if (hasCommitmentClaim(plannedMessage)) return false;
  return true;
}
