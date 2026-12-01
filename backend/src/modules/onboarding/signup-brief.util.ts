/**
 * The step-by-step "Your Business" questionnaire a new sign-up answers (SignupBriefModal on the web).
 * Pure helpers: clean the answers, turn them into text for the sign-up lead, the setup agent and the
 * AI salesperson's instructions.
 */
export type SignupAnswer = { key: string; question: string; answer: string };

const MAX_ANSWERS = 60;

/** Keeps only well-formed answers (strings, trimmed, capped); drops empty ones and repeated keys. */
export function cleanSignupAnswers(raw: unknown): SignupAnswer[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SignupAnswer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { key, question, answer } = item as Record<string, unknown>;
    if (
      typeof key !== 'string' ||
      typeof question !== 'string' ||
      typeof answer !== 'string'
    )
      continue;
    const k = key.trim().slice(0, 80);
    const q = question.trim().slice(0, 300);
    const a = answer.trim().slice(0, 4000);
    if (!k || !q || !a || seen.has(k)) continue;
    seen.add(k);
    out.push({ key: k, question: q, answer: a });
    if (out.length >= MAX_ANSWERS) break;
  }
  return out;
}

/** "- Question: answer" lines, cut to `max` characters (whole lines only). */
export function signupAnswersText(answers: SignupAnswer[], max = 6000): string {
  const lines: string[] = [];
  let size = 0;
  for (const a of answers) {
    const line = `- ${a.question}: ${a.answer.replace(/\s*\n\s*/g, ' / ')}`;
    if (size + line.length + 1 > max) break;
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join('\n');
}

/**
 * Instructions for the AI salesperson (business_profiles.advanced_prompt) made from the answers, so the
 * bot replies the owner's way from the first chat of the trial. Only written while the org has none.
 */
export function signupAiInstructions(input: {
  companyName: string;
  industry?: string;
  answers: SignupAnswer[];
}): string {
  const facts = signupAnswersText(input.answers, 5000);
  if (!facts) return '';
  return [
    `What the owner of ${input.companyName}${input.industry ? ` (${input.industry})` : ''} told us at sign-up. Use these facts and follow these rules when you reply to customers:`,
    facts,
    "Use the owner's answers to repeated questions and to objections where they fit, in the customer's language.",
    'Ask the basic and qualifying details listed above one or two at a time, never as a long form.',
    'Hand the chat to the team in the situations listed above. Never promise a price, discount or date that is not written above.',
  ].join('\n');
}

/** Sign-up questions left for later ("Finish later"): {key, question}, trimmed, unique, capped. */
export function cleanSkipped(
  raw: unknown,
): { key: string; question: string }[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: { key: string; question: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { key, question } = item as Record<string, unknown>;
    if (typeof key !== 'string' || typeof question !== 'string') continue;
    const k = key.trim().slice(0, 80);
    const q = question.trim().slice(0, 300);
    if (!k || !q || seen.has(k)) continue;
    seen.add(k);
    out.push({ key: k, question: q });
    if (out.length >= MAX_ANSWERS) break;
  }
  return out;
}

/** True for a time zone name the runtime knows (Asia/Kolkata, Europe/London …). */
export function isIanaZone(tz: string): boolean {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
