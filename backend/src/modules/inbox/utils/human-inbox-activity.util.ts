/** Conversation timestamp patch that floats the default (human) inbox sort. */
export function withHumanInboxActivity(at: Date): {
  lastMessageAt: Date;
  lastHumanMessageAt: Date;
} {
  return { lastMessageAt: at, lastHumanMessageAt: at };
}
