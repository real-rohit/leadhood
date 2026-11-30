import type { TradeStage } from '../../core/database/schema/trading.js';

/**
 * Deal state machine (spec section 5). The happy path runs top to bottom; NEGOTIATING and the relay
 * loop share the OFFERED/NEGOTIATING stages (a relay never changes the stage). LOST, ESCALATED and
 * ON_HOLD can be entered from any open stage; ESCALATED / ON_HOLD resume to the stored stage.
 */
export const OPEN_TRANSITIONS: Record<TradeStage, TradeStage[]> = {
  NEW: ['MATCHING', 'SOURCING'],
  MATCHING: ['IN_STOCK', 'SOURCING'],
  IN_STOCK: [],
  SOURCING: ['QUOTES_IN'],
  QUOTES_IN: ['OFFERED', 'SOURCING'],
  OFFERED: ['NEGOTIATING', 'AGREED', 'SOURCING'],
  NEGOTIATING: ['AGREED', 'OFFERED', 'SOURCING'],
  AGREED: ['VENDOR_RECONFIRMED', 'NEGOTIATING', 'SOURCING'],
  VENDOR_RECONFIRMED: ['PI_SENT'],
  PI_SENT: ['ADVANCE_PAID', 'NEGOTIATING'],
  ADVANCE_PAID: ['PO_SENT'],
  PO_SENT: ['QC_PENDING'],
  QC_PENDING: ['QC_APPROVED'],
  QC_APPROVED: ['DISPATCHED'],
  DISPATCHED: ['DELIVERED'],
  DELIVERED: ['CLOSED'],
  CLOSED: [],
  LOST: [],
  ESCALATED: [],
  ON_HOLD: [],
};

export const TERMINAL_STAGES: TradeStage[] = ['IN_STOCK', 'CLOSED', 'LOST'];
export const PAUSE_STAGES: TradeStage[] = ['ESCALATED', 'ON_HOLD'];

/** Stages where money has moved: LOST from here needs a human (refund / vendor handling). */
export const MONEY_STAGES: TradeStage[] = ['ADVANCE_PAID', 'PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED', 'DELIVERED'];

export function isTerminal(stage: TradeStage): boolean {
  return TERMINAL_STAGES.includes(stage);
}

export interface TransitionCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Can a deal move from `from` to `to`? `resumeStage` is where a paused deal returns to.
 * `byHuman` is required for LOST after money moved.
 */
export function canTransition(
  from: TradeStage,
  to: TradeStage,
  opts: { resumeStage?: TradeStage | null; byHuman?: boolean } = {},
): TransitionCheck {
  if (from === to) return { ok: false, reason: 'Deal is already in this stage.' };
  if (isTerminal(from)) return { ok: false, reason: 'Deal is closed.' };
  if (PAUSE_STAGES.includes(from)) {
    if (to === 'LOST') return { ok: true };
    if (PAUSE_STAGES.includes(to)) return { ok: true };
    if (opts.resumeStage && to === opts.resumeStage) return { ok: true };
    if (opts.byHuman && opts.resumeStage && OPEN_TRANSITIONS[opts.resumeStage]?.includes(to)) return { ok: true };
    return { ok: false, reason: 'A paused deal resumes to the stage it was paused in.' };
  }
  if (to === 'LOST') {
    if (MONEY_STAGES.includes(from) && !opts.byHuman) return { ok: false, reason: 'Only a person can mark a paid deal as lost.' };
    return { ok: true };
  }
  if (PAUSE_STAGES.includes(to)) return { ok: true };
  if (OPEN_TRANSITIONS[from].includes(to)) return { ok: true };
  return { ok: false, reason: 'This stage change is not allowed.' };
}

/** Stage after the deal leaves a pause (or the current stage when it is not paused). */
export function resumeTarget(stage: TradeStage, resumeStage: TradeStage | null | undefined): TradeStage {
  return PAUSE_STAGES.includes(stage) && resumeStage ? resumeStage : stage;
}
