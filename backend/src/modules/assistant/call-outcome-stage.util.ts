import type { CallOutcome } from './dto/assistant.dto.js';

export interface OutcomeStage {
  id: string;
  name: string;
  slug: string | null;
  kind: string;
  order: number;
}

type StageRole = 'not_connected' | 'not_interested' | 'wrong_number' | 'interested' | 'contacted';

const norm = (s: string | null | undefined) =>
  (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Which call-outcome role a stage plays, from its slug or name (orgs name stages their own way). */
export function stageRole(s: Pick<OutcomeStage, 'name' | 'slug'>): StageRole | null {
  const slug = norm(s.slug);
  const name = norm(s.name);
  const any = (re: RegExp) => re.test(slug) || re.test(name);
  if (any(/^(not connected|no answer|not answered|not reachable|unreachable|not picked|did not pick|no response|ringing|switched off|rnr)\b/)) {
    return 'not_connected';
  }
  if (any(/^not interested\b/)) return 'not_interested';
  if (any(/^(wrong number|invalid number|wrong no)\b/)) return 'wrong_number';
  if (any(/^interested\b/)) return 'interested';
  if (any(/^(contacted|connected|call connected|first call done)\b/)) return 'contacted';
  return null;
}

const OUTCOME_ROLE: Record<CallOutcome, StageRole> = {
  no_answer: 'not_connected',
  busy: 'not_connected',
  not_interested: 'not_interested',
  wrong_number: 'wrong_number',
  interested: 'interested',
  talked: 'contacted',
  call_back: 'contacted',
};

/**
 * The stage a logged call outcome moves the lead to, or null to leave it.
 * - "Not interested" / "Wrong number": the member's own decision, moves from any stage but Won.
 * - "No answer" / "Busy": only a lead not yet worked (no stage or the first open stage) moves to
 *   "Not Connected"; one missed call never drags a lead that is further along back.
 * - "Interested": moves forward only (or out of Not Connected / lost / later).
 * - "Talked" / "Call back": a new or not-connected lead becomes "Contacted".
 * An org without a matching stage keeps today's behaviour (nothing moves).
 */
export function stageForCallOutcome(
  outcome: CallOutcome,
  stages: OutcomeStage[],
  currentStageId: string | null | undefined,
): OutcomeStage | null {
  const role = OUTCOME_ROLE[outcome];
  const sorted = [...stages].sort((a, b) => a.order - b.order);
  const target = sorted.find((s) => stageRole(s) === role && (role !== 'interested' || s.kind !== 'lost'));
  if (!target) return null;
  const current = currentStageId ? sorted.find((s) => s.id === currentStageId) ?? null : null;
  if (current?.id === target.id) return null;
  if (current?.kind === 'won') return null;
  const firstOpen = sorted.find((s) => s.kind === 'open');
  const isNew = !current || current.id === firstOpen?.id;
  const currentRole = current ? stageRole(current) : null;
  switch (role) {
    case 'not_interested':
    case 'wrong_number':
      return target;
    case 'not_connected':
      return isNew ? target : null;
    case 'contacted':
      return isNew || currentRole === 'not_connected' ? target : null;
    case 'interested':
      if (!current || isNew || currentRole === 'not_connected' || currentRole === 'contacted') return target;
      if (current.kind === 'open') return current.order < target.order ? target : null;
      // Lost / future / other kinds: the customer is interested again.
      return target;
  }
}
