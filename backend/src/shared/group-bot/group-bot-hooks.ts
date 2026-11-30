import type { TaskEngineLanguage } from '../../core/database/schema/task_engine.js';

/**
 * A small meeting point between the WhatsApp group bot (modules/block-bot) and features that need
 * to post one message in a group or read one answer there, without importing the bot's module
 * (and without the bot importing theirs). First user: the sales ledger asking for a sale's amount
 * (package S3, modules/sales/value).
 *
 * - The bot registers a poster: it posts through its own reply path (silent / shadow groups stay
 *   silent, the group's reply language is used).
 * - A feature registers an answer hook: the bot hands it each incoming text first; a hook returns
 *   true when the message was its answer (the bot then does nothing else with it).
 */

export interface GroupHookMessage {
  organizationId: string;
  providerInstanceId: string;
  groupJid: string;
  messageId: string;
  /** Sender's phone key (digits) as the bot uses it. */
  senderKey: string;
  senderName: string | null;
  /** Id of the message this one quotes, if any. */
  quotedId: string | null;
  text: string;
}

export interface GroupPostRequest {
  organizationId: string;
  providerInstanceId: string;
  groupJid: string;
  /** The text in the group's reply language. */
  compose: (lang: TaskEngineLanguage) => string;
  quoted?: { id: string; participant?: string; text?: string };
}

/** Posted message id; null when the group is silent or the send failed. */
export type GroupPoster = (
  req: GroupPostRequest,
) => Promise<{ messageId: string | null; silent: boolean }>;
export type GroupAnswerHook = (m: GroupHookMessage) => Promise<boolean>;

const state: { poster: GroupPoster | null; hooks: GroupAnswerHook[] } = {
  poster: null,
  hooks: [],
};

export function registerGroupPoster(fn: GroupPoster): void {
  state.poster = fn;
}

export function groupPosterReady(): boolean {
  return !!state.poster;
}

/** Post in a group through the bot. Without a bot in this process: not sent. */
export async function postInGroup(
  req: GroupPostRequest,
): Promise<{ messageId: string | null; silent: boolean; sent: boolean }> {
  if (!state.poster) return { messageId: null, silent: false, sent: false };
  const r = await state.poster(req);
  return { ...r, sent: !!r.messageId };
}

export function registerGroupAnswerHook(fn: GroupAnswerHook): void {
  if (!state.hooks.includes(fn)) state.hooks.push(fn);
}

/** True when a hook took the message. A failing hook never stops the bot. */
export async function runGroupAnswerHooks(
  m: GroupHookMessage,
): Promise<boolean> {
  for (const h of state.hooks) {
    try {
      if (await h(m)) return true;
    } catch {
      // A hook's failure leaves the message to the bot.
    }
  }
  return false;
}

/** Tests only. */
export function resetGroupBotHooks(): void {
  state.poster = null;
  state.hooks = [];
}
