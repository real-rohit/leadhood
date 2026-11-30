/**
 * QC protocol, photo match maths, transport RFQ and claim-window rules (spec sections 14 and 16).
 * Message texts are English templates (the send path rewrites them in the chat's language). Pure.
 */

export const QC_CHECKS = ['numberedSlabs', 'tapeOnEdge', 'daylight', 'fullLot', 'referenceCard'] as const;
export type QcCheck = (typeof QC_CHECKS)[number];

export function qcProtocolText(input: { title: string; lotNo?: string | null; thicknessMm?: number | null }): string {
  return [
    `Before dispatch of ${input.title}${input.lotNo ? `, lot ${input.lotNo}` : ''}, please send QC photos:`,
    '1. Number every slab with a marker and show the number in each photo.',
    `2. A tape on the edge showing the thickness${input.thicknessMm ? ` (${input.thicknessMm} mm)` : ''}.`,
    '3. One front photo in daylight and one tilted photo (shows polish and cracks).',
    '4. One photo of the full lot together.',
    '5. Keep a white sheet or card in the frame as a colour reference.',
    'Material will be dispatched only after we approve these photos.',
  ].join('\n');
}

/** Checklist with every protocol item (missing ones false). */
export function normalizeChecklist(raw: Record<string, unknown> | null | undefined): Record<QcCheck, boolean> {
  const out = {} as Record<QcCheck, boolean>;
  for (const k of QC_CHECKS) out[k] = raw?.[k] === true;
  return out;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * QC match % = average over QC photos of the best similarity to any quote photo, as 0–100.
 * null when either side has no vector (the caller then asks for an approval).
 */
export function qcMatchPct(qcVectors: number[][], referenceVectors: number[][]): number | null {
  const qc = qcVectors.filter((v) => v?.length);
  const ref = referenceVectors.filter((v) => v?.length);
  if (!qc.length || !ref.length) return null;
  const best = qc.map((q) => Math.max(...ref.map((r) => cosineSimilarity(q, r))));
  const avg = best.reduce((s, x) => s + x, 0) / best.length;
  return Math.round(Math.max(0, Math.min(1, avg)) * 1000) / 10;
}

export function transportRfqText(input: { title: string; qty?: number | null; unit?: string | null; fromCity?: string | null; toCity?: string | null; readyOn?: string | null }): string {
  const qty = input.qty ? `${input.qty} ${input.unit || 'sqft'} of ` : '';
  const route = [input.fromCity ? `from ${input.fromCity}` : '', input.toCity ? `to ${input.toCity}` : ''].filter(Boolean).join(' ');
  return [
    `Need a truck for ${qty}${input.title}${route ? ` ${route}` : ''}.`,
    input.readyOn ? `Material is ready on ${input.readyOn}.` : 'Material is ready for loading.',
    'Please share your rate, vehicle type and loading date.',
  ].join(' ');
}

/** Hours after delivery a breakage / mismatch claim is accepted. */
export const CLAIM_WINDOW_HOURS = 48;

export function withinClaimWindow(deliveredAt: Date | string | null | undefined, now: Date = new Date(), hours = CLAIM_WINDOW_HOURS): boolean {
  if (!deliveredAt) return true; // not delivered yet: a complaint is always taken
  const t = new Date(deliveredAt).getTime();
  return Number.isFinite(t) && now.getTime() - t <= hours * 3600_000;
}

/** QC customer follow-up: reminder after 24 h, team task 24 h after the reminder. */
export function qcFollowUpStep(
  sentAt: Date | string | null | undefined,
  state: { reminderAt?: string | null; taskAt?: string | null },
  now: Date = new Date(),
  hours = 24,
): 'none' | 'remind' | 'task' {
  if (!sentAt) return 'none';
  const sent = new Date(sentAt).getTime();
  if (!state.reminderAt) return now.getTime() - sent >= hours * 3600_000 ? 'remind' : 'none';
  if (state.taskAt) return 'none';
  return now.getTime() - new Date(state.reminderAt).getTime() >= hours * 3600_000 ? 'task' : 'none';
}
