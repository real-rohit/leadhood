import type { MoveChoiceView, MoveChooserTurn } from './move-chooser.types.js';

/**
 * What brain v3 (P6) calls once per turn, right after it gets the playbook items from P9:
 *
 *   const { items } = await moveChooser.applyToTurn(orgId, {
 *     conversationId, leadId, turnId, agentVersionId, situation, items });
 *
 * Off (own switch or learningV3) → the same array back, no read or write.
 */
export interface MoveChooser {
  applyToTurn<T extends { id: string }>(
    organizationId: string,
    turn: MoveChooserTurn<T>,
  ): Promise<{ items: T[]; choices: MoveChoiceView[] }>;
}

export const MOVE_CHOOSER = Symbol('MOVE_CHOOSER');
