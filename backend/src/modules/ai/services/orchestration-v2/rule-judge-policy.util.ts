import { looksLikeAutoReply } from '../../utils/auto-reply.util.js';

/**
 * When the LLM rule judge (validate.service.ts) runs, and when its verdict may stop a reply.
 *
 * The reply is already written with the rules in its prompt, and the cheap judge is wrong often
 * enough (17 Oct 2026: replies to "hello" and "granite chahiye" handed to a human over an opener /
 * pricing style rule) that it should not be the last word on every message. So:
 *  - The deterministic guards (structure, ₹ grounding, internal-note and vendor-phone leaks) always
 *    run, in ai-agent.service.ts, before any of this.
 *  - The judge runs only on replies that can do real damage: a figure, a link, a price / discount /
 *    payment / delivery / stock / location / contact word, a long reply, or any reply in collect
 *    (vendor) mode. It also always runs when the customer's message is a short closer ("ok thanks",
 *    👍) or their bot's auto-reply: the judge's verdict is what keeps the AI silent there.
 *    A short conversational reply ("Ji, flooring ke liye ya wall ke liye?") skips it.
 *  - A judge block's reason and "fix" go to one guided rewrite (main model, recent chat, the
 *    stopped draft): if the rewrite lands it is sent. If it does not, the stopped draft is NOT sent
 *    (3 Nov 2026: 25 flagged drafts had reached customers as `sent_despite_rule_flag`): the reply
 *    is held, the AI paused and a person gets a "Flagged reply" task — validate-gate.util.ts.
 *    A judge error / timeout holds the reply the same way.
 */

/** Words that make a reply worth a second look (EN, Hinglish, Hindi). */
const SENSITIVE_WORDS =
  /\b(?:price|prices|pricing|rate|rates|cost|costs|charges?|discount|offer|deal|payment|pay|advance|gst|tax|transport|freight|delivery|deliver|dispatch|shipping|guarantee|warranty|free|sample|samples|address|location|map|maps|showroom|factory|godown|warehouse|visit|phone|contact|number|call|whatsapp|email|mail|website|stock|available|availability|ready|vendor|supplier|dealer|brand|competitor|lakh|lac|hazar|hazaar|rupees?|rupaye|rupay|rs|inr|sasta|sasti|mehenga|mehnga|daam|kimat|keemat|bhav|bhaav|chhoot|chhut|kal|parso|din|hafte|week|weeks|days?|month|mahine|time|date|deadline|loading|unloading|bot|ai|insaan|insan|human|robot|machine|chatbot)\b/i;
const SENSITIVE_HINDI =
  /कीमत|क़ीमत|मूल्य|दाम|रेट|भाव|छूट|डिस्काउंट|पेमेंट|भुगतान|डिलीवरी|पता|लोकेशन|नंबर|फ़ोन|फोन|स्टॉक|उपलब्ध|गारंटी|फ्री|मुफ्त|सैंपल|विज़िट|विजिट|शोरूम|फैक्ट्री|गोदाम|लाख|हज़ार|हजार|रुपये|रुपए|कल|परसों|दिन|हफ्ते|महीने|बॉट|रोबोट|इंसान|मशीन|एआई/;

/** Longer replies say more, so they are always judged. */
export const JUDGE_ALWAYS_ABOVE_CHARS = 280;
/** A customer message this short without a "?" may need no reply at all ("Ok thanks", "👍"). */
export const SHORT_CUSTOMER_MESSAGE_CHARS = 40;

export function shouldRunRuleJudge(params: {
  reply: string;
  customerMessage: string;
  isCollectMode: boolean;
}): boolean {
  if (params.isCollectMode) return true;
  const customer = String(params.customerMessage || '').trim();
  if (looksLikeAutoReply(customer)) return true;
  if (
    !customer.includes('?') &&
    customer.length <= SHORT_CUSTOMER_MESSAGE_CHARS
  )
    return true;
  const reply = String(params.reply || '').trim();
  if (!reply) return false;
  if (reply.length > JUDGE_ALWAYS_ABOVE_CHARS) return true;
  if (/\d|[०-९]/.test(reply)) return true; // any figure: prices, sizes, dates, phone numbers
  if (/https?:\/\/|www\.|\.(?:com|in|co)\b/i.test(reply)) return true;
  if (/[₹@]/.test(reply)) return true;
  return SENSITIVE_WORDS.test(reply) || SENSITIVE_HINDI.test(reply);
}

/** Turns the guided rewrite sees, oldest first: customer and our replies, no internal notes. */
export const CORRECTION_CONVERSATION_TURNS = 12;

/**
 * Recent chat for the guided rewrite, from the stored messages (newest first, as loaded for the
 * turn). Our replies are stored as {"message": …} JSON; only the text is kept.
 */
export function correctionConversation(
  recentNewestFirst: Array<{
    senderType?: string | null;
    content?: string | null;
    isInternal?: boolean | null;
  }>,
): string {
  return [...recentNewestFirst]
    .filter(
      (m) =>
        !m.isInternal &&
        (m.senderType === 'customer' ||
          m.senderType === 'user' ||
          m.senderType === 'ai'),
    )
    .slice(0, CORRECTION_CONVERSATION_TURNS)
    .reverse()
    .map((m) => {
      let text = String(m.content || '');
      if (text.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(text);
          if (typeof parsed?.message === 'string') text = parsed.message;
        } catch {
          // plain text that starts with "{"
        }
      }
      text = text.replace(/\s+/g, ' ').trim().slice(0, 600);
      return text
        ? `${m.senderType === 'customer' ? 'Customer' : 'You'}: ${text}`
        : '';
    })
    .filter(Boolean)
    .join('\n');
}
