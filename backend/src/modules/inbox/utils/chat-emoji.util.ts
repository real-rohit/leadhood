/** Outbound chat emoji is not supported. */
const CHAT_EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2934}\u{2935}\u{FE0F}\u{200D}]/u;
const CHAT_EMOJI_RE_ALL =
  /[\u{1F300}-\u{1FAFF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2934}\u{2935}\u{FE0F}\u{200D}]/gu;

export function contentContainsChatEmoji(value: unknown): boolean {
  if (typeof value !== 'string' || !value) return false;
  return CHAT_EMOJI_RE.test(value);
}

/** Strip every emoji so auto follow-ups still send instead of cancelling. */
export function stripChatEmojis(value: string): string {
  if (!value) return value;
  CHAT_EMOJI_RE_ALL.lastIndex = 0;
  return value.replace(CHAT_EMOJI_RE_ALL, '');
}

function stripChatEmojisDeep(value: unknown): unknown {
  if (typeof value === 'string') return stripChatEmojis(value);
  if (Array.isArray(value)) return value.map(stripChatEmojisDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = stripChatEmojisDeep(nested);
    }
    return out;
  }
  return value;
}

/** Strip emojis from plain text or `{ message, images }` JSON payloads. */
export function stripChatEmojisFromOutboundContent(content: string): string {
  if (!content) return content;
  const stripped = stripChatEmojis(content);
  const trimmed = stripped.trim();
  if (!trimmed.startsWith('{')) return stripped;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return stripped;
    }
    return JSON.stringify(stripChatEmojisDeep(parsed));
  } catch {
    return stripped;
  }
}

/**
 * Strip emojis from human or automated outbound so the send still goes out
 * (location pin, follow-up smileys, leftover variation selectors).
 */
export function sanitizeOutboundChatContent(content: string): string {
  const stripped = stripChatEmojisFromOutboundContent(content);
  const trimmed = stripped.trim();
  if (!trimmed.startsWith('{')) {
    return stripped.replace(/[ \t]{2,}/g, ' ').trim();
  }
  return stripped;
}
