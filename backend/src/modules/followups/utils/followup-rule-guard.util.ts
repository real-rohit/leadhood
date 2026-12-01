/**
 * Org rules for automated follow-up text (nurture bridge, Session Keeper, Safety net, playbooks).
 *
 * The live reply path judges every reply against the org's behavior rules; follow-ups did not.
 * On 17 Oct 2026 a nurture bridge message told URBAN STONES about "similar high-quality slabs"
 * ("quality" is on the org's Banned Words rule), and a Safety net follow-up promised Bhupesh
 * "I will update you if I find a suitable connection" — a promise no one keeps, since the message
 * is automated. This file holds the deterministic part: which words an org bans, and whether a
 * text breaks them or promises a later action.
 */

export type RuleLike = { ruleName: string; content: string };

/** A rule that lists words never to use ("Banned Words - Quality, Guarantee, …"). */
const BANNED_RULE_NAME =
  /\b(?:banned|forbidden|prohibited|blocked)\s+(?:words?|terms?|phrases?)\b|\bmana\s+(?:shabd|words?)\b/i;

const stem = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .slice(0, 4);

/**
 * Banned terms from the org's banned-words rules: the list in the rule name after " - "
 * ("Quality, Guarantee, Chemical Free, Chunna, Ongole"), plus quoted forms in the rule text that
 * share a stem with one of them ("guaranteed", "chemical-free", "chunne"). Quoted replacements
 * the rule suggests ("7 step inspection", "select") share no stem and are not banned.
 */
export function bannedTermsFromRules(rules: RuleLike[]): string[] {
  const out = new Map<string, string>();
  const add = (t: string) => {
    const term = t.trim().replace(/\s+/g, ' ');
    if (term.length >= 3 && !out.has(term.toLowerCase()))
      out.set(term.toLowerCase(), term);
  };
  for (const rule of rules) {
    if (!BANNED_RULE_NAME.test(rule.ruleName || '')) continue;
    const dash = (rule.ruleName || '').split(/\s+[-–—:]\s+/);
    const listed =
      dash.length > 1
        ? dash
            .slice(1)
            .join(' ')
            .split(/,|\/|\band\b|\baur\b/i)
            .map((t) => t.trim())
            .filter(Boolean)
        : [];
    listed.forEach(add);
    const stems = new Set(listed.map(stem).filter((s) => s.length >= 4));
    for (const m of (rule.content || '').matchAll(/["“]([^"”]{2,40})["”]/g)) {
      const quoted = m[1].trim();
      if (
        stems.size === 0 ||
        quoted.split(/[\s-]+/).some((w) => stems.has(stem(w)))
      ) {
        // No list in the name: every quoted term is the list.
        if (stems.size === 0 || /^[\p{L}\s-]+$/u.test(quoted)) add(quoted);
      }
    }
  }
  return [...out.values()];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Banned terms present in the text, whole words only ("high-quality" hits "quality"). */
export function findBannedTerms(text: string, terms: string[]): string[] {
  const hits: string[] = [];
  for (const term of terms) {
    const body = term
      .split(/[\s-]+/)
      .filter(Boolean)
      .map(escape)
      .join('[\\s-]*');
    if (!body) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'iu');
    if (re.test(text || '')) hits.push(term);
  }
  return hits;
}

/**
 * A promise of a later action by "me / us" — the follow-up is automated, nobody will do it.
 * Questions ("Kya main photos bhej doon?") are not promises, and "I'll send / share" is left alone:
 * when the customer replies, the live AI does send it.
 */
const PROMISE_PATTERNS: RegExp[] = [
  /\b(?:i|we)\s*(?:'ll|’ll|\s+will|\s+shall)\s+(?:surely\s+|definitely\s+|also\s+)?(?:update|inform|notify|let\s+you\s+know|get\s+back|call|contact|reach\s+out|keep\s+you|find|look\s+for|search|check|confirm|arrange|connect|revert|follow\s+up)\b/i,
  /\b(?:i|we)\s*(?:'m|’m|\s+am|\s+are)\s+(?:going\s+to|gonna)\s+(?:update|inform|let\s+you\s+know|get\s+back|call|find|check|arrange)\b/i,
  /\bwill\s+keep\s+you\s+(?:posted|updated|informed)\b/i,
  /\bas\s+soon\s+as\s+(?:i|we)\s+(?:find|get|hear|have|receive)\b/i,
  /\b(?:if|when)\s+(?:i|we)\s+find\b[^.?!]{0,60}\b(?:i|we)\s*(?:'ll|’ll|\s+will)\b/i,
  // Hinglish: "bata dunga", "update kar denge", "call karenge", "milte hi bhej denge"
  /\b(?:bata|update\s+kar|inform\s+kar|call\s+kar|connect\s+kar|dhoondh\s+kar|dhund\s+kar|check\s+kar)\s*(?:dunga|dungi|doonga|doongi|denge|dege|deta|degi)\b(?![^.!]*\?)/i,
  /\b(?:call|phone|baat)\s+kar(?:enge|unga|ungi|ega|egi)\b(?![^.!]*\?)/i,
  /\b(?:milte|aate|hote)\s+hi\s+(?:bata|update|call|inform)/i,
];

export function findUnkeepablePromise(text: string): string | null {
  for (const re of PROMISE_PATTERNS) {
    const m = (text || '').match(re);
    if (m) return m[0].trim();
  }
  return null;
}

export type FollowupRuleIssues = {
  bannedTerms: string[];
  promise: string | null;
};

export function followupRuleIssues(
  text: string,
  bannedTerms: string[],
): FollowupRuleIssues {
  return {
    bannedTerms: findBannedTerms(text, bannedTerms),
    promise: findUnkeepablePromise(text),
  };
}

export function hasIssues(i: FollowupRuleIssues): boolean {
  return i.bannedTerms.length > 0 || !!i.promise;
}

/** Prompt lines for generators: the org's banned words and the no-promise rule. */
export function followupRulesPromptBlock(bannedTerms: string[]): string {
  return [
    bannedTerms.length
      ? `NEVER use these words in any form or language: ${bannedTerms.join(', ')}. Drop the word or say it differently.`
      : '',
    'This message is sent automatically: never promise a later action by you or the team ("I will update you", "we will call you", "bata denge", "if I find … I will …"). Ask a question or share what you have instead.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Instruction for the one rewrite when a text breaks the rules. */
export function followupRewritePrompt(
  text: string,
  issues: FollowupRuleIssues,
): string {
  const problems = [
    issues.bannedTerms.length
      ? `it uses banned words: ${issues.bannedTerms.join(', ')}`
      : '',
    issues.promise
      ? `it promises a later action nobody will do: "${issues.promise}"`
      : '',
  ].filter(Boolean);
  return [
    'Rewrite this WhatsApp follow-up message for a customer. Keep the same language, tone, length, names, products and figures; only fix the problems below.',
    `Problems: ${problems.join('; ')}.`,
    'Remove the banned words (drop them or say it differently, never in any form) and turn any promise into a short question or plain statement.',
    `Message:\n${text}`,
    'Reply with the rewritten message text only — no quotes, no JSON, no explanation.',
  ].join('\n\n');
}

/** Longest FAQ / facts text a follow-up prompt carries (rules beyond it are dropped, newest kept last). */
export const MAX_FOLLOWUP_FACTS_CHARS = 4000;

/**
 * The org's verified facts (active behavior rules with category "FAQ") for a follow-up prompt.
 * Follow-ups only saw banned words, so a follow-up to a customer with open questions said "our
 * team will answer in writing" even when an FAQ rule had the answer (prod 2026-11-20).
 */
export function followupFactsPromptBlock(
  rules: Array<{ ruleName?: string | null; content?: string | null; category?: string | null }>,
): string {
  const lines: string[] = [];
  let used = 0;
  for (const r of rules) {
    if (String(r.category || '').trim().toLowerCase() !== 'faq') continue;
    const body = String(r.content || '').trim();
    if (!body) continue;
    const line = `- ${String(r.ruleName || 'Fact').trim()}: ${body}`;
    if (used + line.length > MAX_FOLLOWUP_FACTS_CHARS) break;
    lines.push(line);
    used += line.length;
  }
  if (!lines.length) return '';
  return [
    'VERIFIED FACTS (from the business; true, safe to tell the customer):',
    ...lines,
    'If the customer asked something these facts answer and it is still unanswered in the chat, answer it in this message, briefly and directly, instead of offering to collect the questions or saying the team will reply later.',
  ].join('\n');
}
