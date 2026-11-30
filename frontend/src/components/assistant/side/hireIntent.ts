import type { EmployeeRole } from '@/services/ai-employees-v2.service';

/**
 * "Hire an employee who follows up on cold leads" → open the hire wizard prefilled.
 *
 * The chat never creates an AI employee itself: when a message asks to hire one, the AI Agent page
 * opens the v2 hire wizard with the role (and name, when given) picked, and the owner confirms
 * there. Pure and rule-made (no model call) so it is instant and testable. English, Hinglish and
 * Hindi wording.
 */
export type HireIntent = { role: EmployeeRole; name: string | null };

const NOUN = String.raw`(?:ai\s+)?(?:employee|staff(?:\s+member)?|worker|supervisor|desk|auditor|assistant|helper|someone|somebody|person)`;
const EN_HIRE = new RegExp(
  String.raw`\b(?:hire|recruit|onboard)\b[^.?!]{0,60}?\b${NOUN}\b|\b${NOUN}\b[^.?!]{0,20}?\bhire\b`,
  'i',
);
const EN_AI_EMPLOYEE =
  /\b(?:add|create|set\s*up|need|want|get|make)\b[^.?!]{0,30}?\bai\s+(?:employee|staff|worker)\b/i;
const HINGLISH =
  /\b(?:hire|bhart[iy])\s+(?:karo|kar\s*do|karna|karni|kardo|kijiye|karein)\b|\b(?:employee|staff|worker)\s+(?:rakho|rakh\s*do|rakhna|rakhni|chahiye|laao|lao)\b/i;
const HINDI_VERB = /(?:भर्ती|हायर|रखो|रखें|रख\s*दो|रखना|चाहिए)/;
const HINDI_NOUN = /(?:कर्मचारी|एम्प्लॉई|एम्प्लोई|स्टाफ|employee)/i;
/** "don't hire", "mat rakho", "मत रखो": never open the wizard on a no. */
const NEGATION =
  /\b(?:don'?t|do\s+not|never|stop|fire|remove|delete)\b[^.?!]{0,12}?\b(?:hire|recruit|employee)|\bmat\s+(?:rakho|karo)\b|मत\s+(?:रखो|रखें|करो)|हटाओ/i;

const ROLE_RULES: Array<{ role: EmployeeRole; re: RegExp }> = [
  {
    role: 'collections_desk',
    re: /payments?\b|\bdues?\b|\bcollect(?:ion|s)?\b|outstanding|receivables?|udhaa?r|vasool|baaki\s+paisa|भुगतान|बकाया|वसूली|उधार/i,
  },
  {
    role: 'lead_intake',
    re: /india\s*mart|buy\s*leads?|tradeindia|lead\s+forms?|new\s+(?:leads|enquir)|इंडियामार्ट|नई\s+लीड/i,
  },
  {
    role: 'purchase_desk',
    re: /\bstock\b|inventory|purchase|re-?order|raw\s+material|suppliers?|\bkharid|स्टॉक|ख़रीद|खरीद/i,
  },
  {
    role: 'reputation_desk',
    re: /\breviews?\b|reputation|testimonials?|\bcomments?\b|रिव्यू|समीक्षा|टिप्पणी/i,
  },
  {
    role: 'followup_desk',
    re: /follow[\s-]?ups?|cold\s+leads?|chase|nurture|thand[ae]|फ़ॉलो|फॉलो|ठंड/i,
  },
  {
    role: 'quality_auditor',
    re: /quality|audit|check(?:s|ing)?\s+(?:the\s+)?(?:chats?|calls?|replies)|ऑडिट|गुणवत्ता|जाँच|जांच/i,
  },
  {
    role: 'order_desk',
    re: /\border|dispatch|deliver(?:y|ies)|ऑर्डर|डिलीवरी/i,
  },
  {
    role: 'sales_supervisor',
    re: /supervis|manag|watch(?:es)?\s+(?:my\s+|the\s+)?(?:team|sales)|सुपरवाइज़र|निगरानी/i,
  },
];

const NAME =
  /\b(?:named|called|name\s+(?:it|him|her)|naam)\s+["“]?([A-Za-z][\w-]{1,30})/i;

export function parseHireIntent(raw: string): HireIntent | null {
  const text = raw.trim();
  if (!text || text.length > 400) return null;
  if (NEGATION.test(text)) return null;
  const asks =
    EN_HIRE.test(text) ||
    EN_AI_EMPLOYEE.test(text) ||
    HINGLISH.test(text) ||
    (HINDI_VERB.test(text) && HINDI_NOUN.test(text));
  if (!asks) return null;
  const role =
    ROLE_RULES.find((r) => r.re.test(text))?.role ?? 'sales_supervisor';
  const name = text.match(NAME)?.[1] ?? null;
  return { role, name };
}
