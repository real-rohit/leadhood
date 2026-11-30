/**
 * F7 "Old AI fallback when the new AI fails" (organizations.settings.chatBrainV3OldAiFallback).
 * On (default, for safety): a live v3 turn that fails (an error, no briefing) is answered by the
 * old reply path, so the customer is not left in silence. Off: the old path never answers; the chat
 * goes to a person with a task instead.
 */
export const OLD_AI_FALLBACK_KEY = 'chatBrainV3OldAiFallback';

export function oldAiFallbackOn(settings: unknown): boolean {
  const v = (settings as Record<string, unknown> | null | undefined)?.[
    OLD_AI_FALLBACK_KEY
  ];
  return v !== false;
}
