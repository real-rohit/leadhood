/**
 * Customer asks for OUR phone / contact number ("Ph no send me", "aapka number do", "contact no?").
 *
 * Before this the reply model often had no number in its prompt: the org's number-routing rule is a
 * per-turn rule (tags "contacts" / "routing"), the turn's intent came back as PHONE_ORDER_CALL and
 * no tag matched, so the rule never loaded and the model stalled the customer instead ("number
 * bhejne ke liye pehle ye batayiye, kaunsa din call karein?", prod 2026-11-03).
 */

/** Rule tags that mark a rule about which phone number to share. */
export const CONTACT_RULE_TAGS: ReadonlySet<string> = new Set([
  'contact',
  'contacts',
  'phone',
  'phone-number',
  'phone_number',
]);

const PHONE_THEN_NUMBER_RE =
  /\b(ph|phn|phone|mob|mobile|contact|cont|whats\s*app|whatsapp|calling)\s*\.?\s*(no|num|number|nmbr|nbr|nu)\b\.?/i;
const YOUR_NUMBER_RE =
  /\b(your|ur|aapka|apka|aap\s*ka|aapke|apke|tumhara|company\s*ka|office\s*ka|shop\s*ka)\s+(no|num|number|nmbr)\b/i;
const NUMBER_PLEASE_RE =
  /\b(number|nmbr)\s+(send|share|bhej\w*|de|do|dijiye|dijie|dena|chahiye|batao|bataiye|please|pls|plz)\b/i;
const DEVANAGARI_NUMBER_ASK_RE = /(नंबर|नम्बर).{0,20}(दो|दें|दीजिए|दीजिये|भेज|चाहिए|बताओ|बताइए)/;
/** The customer giving HIS number is not an ask. */
const OWN_NUMBER_RE = /\b(my|mera|meri|mere|ye\s+mera|is\s+number|isi\s+number)\b|\d{10,}|मेरा/i;
/**
 * "Send it on this number" is not an ask either: "Isi whatsapp number pe photos bhejo",
 * "whatsapp number pe bhej do", "same number par call karo" — the customer means the chat he is in.
 */
const THIS_NUMBER_RE = /\b(isi|iss|issi|this|same|yahi|isme)\b[^.?!\n]{0,25}\b(no|num|number|nmbr)\b/i;
const ON_NUMBER_RE = /\b(no|num|number|nmbr|nbr)\.?\s+(pe|par|per|pr|on|mein|me|main)\b/i;

export function isContactNumberAsk(text?: string | null): boolean {
  const t = String(text || '').trim();
  if (!t || OWN_NUMBER_RE.test(t) || THIS_NUMBER_RE.test(t) || ON_NUMBER_RE.test(t)) return false;
  return (
    PHONE_THEN_NUMBER_RE.test(t) ||
    YOUR_NUMBER_RE.test(t) ||
    NUMBER_PLEASE_RE.test(t) ||
    DEVANAGARI_NUMBER_ASK_RE.test(t)
  );
}

/** Digits only, with the leading + kept off; null when it is not a phone number. */
function cleanPhone(raw?: string | null): string | null {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 13 ? digits : null;
}

/**
 * Per-turn prompt block for a contact-number ask. The org's own number rule wins; the assigned
 * team member's WhatsApp is the fallback; with neither, the team calls and the chat is handed off.
 */
export function buildContactNumberPromptBlock(p: {
  agentName?: string | null;
  agentWhatsapp?: string | null;
}): string {
  const phone = cleanPhone(p.agentWhatsapp);
  const who = (p.agentName || '').trim() || 'our team member';
  const fallback = phone
    ? `If no rule names one, give ${who}'s WhatsApp number: +${phone}.`
    : 'If no rule names one, there is no number on file: say our team will call him, and call escalate_to_human so a person does.';
  return [
    '[CONTACT NUMBER ASKED]',
    'The customer asked for our phone / contact number. Give the number in THIS reply — do not make it wait for an answer first. After it you may ask ONE question, such as what time suits a call.',
    `Use the number a rule above names for this kind of customer. ${fallback}`,
    'Only hold the number back when a rule above says so for this exact case (for example price bargaining). Never invent a number.',
  ].join('\n');
}
