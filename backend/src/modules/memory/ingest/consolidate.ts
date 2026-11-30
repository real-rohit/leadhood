import { CONSOLIDATE_ACTIONS, type ConsolidateAction, type MemoryFact } from '../contracts.js';
import { normalizeFactText } from '../memory-text.util.js';
import { parseJsonObject } from './extract.js';

export type ConsolidateDecision = {
  action: ConsolidateAction;
  /** The existing fact UPDATE / SUPERSEDE acts on. */
  targetId: string | null;
  /** New wording for UPDATE (same meaning, merged detail). */
  text: string | null;
};

/** Above this similarity the same text is treated as a duplicate without asking the model. */
export const DUPLICATE_SIMILARITY = 0.95;
/** Below this nothing is close enough to compare: plain ADD. */
export const COMPARE_SIMILARITY = 0.78;

export function consolidateSystemPrompt(): string {
  return [
    'You keep a memory store tidy. A new fact arrives; compare it with the existing similar facts.',
    'Pick one action:',
    '- add: it is new information.',
    '- update: it says the same thing as one existing fact with more or better detail; give the merged text.',
    '- supersede: it contradicts or replaces one existing fact (the old one was true before, the new one is true now).',
    '- noop: an existing fact already says it.',
    'Reply with JSON only: {"action":"add|update|supersede|noop","target":"F1 or null","text":"merged text for update, else null"}',
  ].join('\n');
}

export function consolidateUserPrompt(candidate: string, similar: MemoryFact[]): { prompt: string; refs: Record<string, string> } {
  const refs: Record<string, string> = {};
  const lines = similar.map((f, i) => {
    const ref = `F${i + 1}`;
    refs[ref] = f.id;
    return `${ref}: ${f.text} (since ${f.validFrom.slice(0, 10)})`;
  });
  return { prompt: `New fact: ${candidate}\nExisting facts:\n${lines.join('\n')}`, refs };
}

export function parseConsolidateReply(raw: string, refs: Record<string, string>): ConsolidateDecision {
  const obj = parseJsonObject(raw);
  const action = (CONSOLIDATE_ACTIONS as readonly string[]).includes(String(obj?.action)) ? (obj!.action as ConsolidateAction) : 'add';
  const targetId = refs[String(obj?.target ?? '').toUpperCase()] ?? null;
  const text = typeof obj?.text === 'string' ? normalizeFactText(obj.text, 240) || null : null;
  // An action that needs a target but names none falls back to add (never touches a random row).
  if ((action === 'update' || action === 'supersede' || action === 'noop') && !targetId) {
    return { action: action === 'noop' ? 'noop' : 'add', targetId: null, text: null };
  }
  if (action === 'update' && !text) return { action: 'noop', targetId, text: null };
  return { action, targetId, text: action === 'update' ? text : null };
}
