/**
 * Instagram / Messenger leads without a phone: the reply must ask for their WhatsApp number — the
 * IG/Messenger 24h window closes and without a number the lead is lost. The [PHONE FIRST] prompt
 * line alone was ignored by the model (it asked "what stone?" instead), so this is enforced on the
 * final text: if the reply doesn't already ask, one short line is appended, at most twice per chat.
 */
export const SOCIAL_PHONE_ASK_MAX = 2;

const ASKS_PHONE_RE =
  /(whats\s*app|wa\.me|\bnumber\b|\bnumbr\b|\bno\.?\s*(?:share|bhej|de)|mobile|contact\s*no|phone|नंबर|नम्बर|मोबाइल|व्हाट्सएप)/i;

export function replyAsksForPhone(text: string | null | undefined): boolean {
  return ASKS_PHONE_RE.test(String(text || ''));
}

export function socialPhoneAskLine(language: string | null | undefined): string {
  const lang = String(language || '').toLowerCase();
  if (lang === 'hindi') return 'कृपया अपना WhatsApp नंबर शेयर करें, ताकि हम आपको फ़ोटो और रेट वहाँ भेज सकें।';
  if (lang === 'hinglish') return 'Apna WhatsApp number share kar dijiye, wahan photos aur rates bhej denge.';
  return 'Could you please share your WhatsApp number? We can send you photos and prices there.';
}

/**
 * The reply to send. `previousOutbound` = our earlier messages in this chat (newest first is fine).
 * Returns the reply unchanged when the phone is known, the reply already asks, or we already asked
 * SOCIAL_PHONE_ASK_MAX times.
 */
export function withSocialPhoneAsk(params: {
  reply: string;
  phoneMissing: boolean;
  language?: string | null;
  previousOutbound: Array<string | null | undefined>;
}): string {
  const { reply, phoneMissing, language, previousOutbound } = params;
  if (!phoneMissing || !reply.trim() || replyAsksForPhone(reply)) return reply;
  const asked = previousOutbound.filter((m) => replyAsksForPhone(m)).length;
  if (asked >= SOCIAL_PHONE_ASK_MAX) return reply;
  return `${reply.trimEnd()}\n\n${socialPhoneAskLine(language)}`;
}
