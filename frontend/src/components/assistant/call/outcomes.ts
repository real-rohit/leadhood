/** The 7 shared call outcomes (CONTRACT §4 `CALL_OUTCOMES`) with their label and colour. */
import type { AppKey } from '@/i18n/app';
import { CALL_OUTCOMES, type CallOutcome } from '@/services/assistant.service';

export const OUTCOME_META: Record<CallOutcome, { label: AppKey; color: string }> = {
  talked: { label: 'webAgent.call.outcome.talked', color: 'success' },
  interested: { label: 'webAgent.call.outcome.interested', color: 'success' },
  call_back: { label: 'webAgent.call.outcome.callBack', color: 'info' },
  no_answer: { label: 'webAgent.call.outcome.noAnswer', color: 'warning' },
  busy: { label: 'webAgent.call.outcome.busy', color: 'warning' },
  not_interested: { label: 'webAgent.call.outcome.notInterested', color: 'neutral' },
  wrong_number: { label: 'webAgent.call.outcome.wrongNumber', color: 'danger' },
};

export const OUTCOME_LIST: { id: CallOutcome; label: AppKey; color: string }[] = CALL_OUTCOMES.map((id) => ({ id, ...OUTCOME_META[id] }));

export function isCallOutcome(v: unknown): v is CallOutcome {
  return typeof v === 'string' && (CALL_OUTCOMES as readonly string[]).includes(v);
}
