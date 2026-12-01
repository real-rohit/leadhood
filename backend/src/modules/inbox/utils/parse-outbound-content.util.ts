/**
 * Parse AI/outbound message content that may be plain text or
 * `{ message, images, documents }` JSON — including invalid `\'` escapes
 * models sometimes emit.
 */
export function parseOutboundMessageContent(content: string): {
  isJsonPayload: boolean;
  parsedPayload: {
    message?: string;
    images?: unknown[];
    documents?: unknown[];
    [key: string]: unknown;
  } | null;
} {
  if (!content || typeof content !== 'string') {
    return { isJsonPayload: false, parsedPayload: null };
  }

  const trimmed = content.trim();
  if (!trimmed.startsWith('{')) {
    return { isJsonPayload: false, parsedPayload: null };
  }

  const candidates = [trimmed, trimmed.replace(/\\'/g, "'")];
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        (typeof (parsed as any).message === 'string' ||
          Array.isArray((parsed as any).images) ||
          Array.isArray((parsed as any).documents))
      ) {
        // Clean nested reply JSON leaked into message
        if (typeof (parsed as any).message === 'string') {
          (parsed as any).message = String((parsed as any).message)
            .replace(/\n?\s*\{\s*"message"\s*:[\s\S]*$/i, '')
            .trim();
        }
        return { isJsonPayload: true, parsedPayload: parsed as any };
      }
    } catch {
      // try next
    }
  }

  return { isJsonPayload: false, parsedPayload: null };
}

const MEDIA_PLACEHOLDER_RE = /^\[(image|video|audio|document|album)\]$/i;
const EMAIL_ONLY_RE = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

/**
 * Staff login emails and media placeholders must never go out as the
 * customer-facing WhatsApp body (e.g. palak@gmail.com or "[Image]").
 */
/**
 * Internal prompt / system text that must never reach a customer, whatever path built the
 * message (AI reply, follow-up, nurture). On 30 Oct three customers got
 * "[SYSTEM_ALERT: Internal CRM Event] … CATALOG GUARD …" and one got an inbox test string.
 * A literal "[Name]" placeholder and a "nullxnull" size are blocked for the same reason.
 */
export const INTERNAL_TEXT_LEAK_RE =
  /\[SYSTEM_ALERT|Internal CRM Event|CATALOG GUARD|CRITICAL (?:CONTEXT|DIRECTION)\s*:|\bnull\s*x\s*null\b|\[\s*Name\s*\]|Test reply from Leadhood/i;

export function isUnsafeOutboundCustomerText(
  text?: string | null,
): boolean {
  const trimmed = String(text || '').trim();
  if (!trimmed) return true;
  if (MEDIA_PLACEHOLDER_RE.test(trimmed)) return true;
  if (EMAIL_ONLY_RE.test(trimmed)) return true;
  if (INTERNAL_TEXT_LEAK_RE.test(trimmed)) return true;
  return false;
}

export function safeOutboundCustomerText(
  text?: string | null,
): string | null {
  const trimmed = String(text || '').trim();
  if (!trimmed || isUnsafeOutboundCustomerText(trimmed)) return null;
  return trimmed;
}
