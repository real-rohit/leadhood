/**
 * Chat brain v3, F5: the setup generator's sections (one model call each), their output checks and the
 * draft in the rule-split seed format (scripts/ai-eval/seed/<business>/*.json). Pure (unit-tested): the
 * model call is passed in.
 *
 * Checks every section's output against the workspace's own sources:
 *  - every fact / handbook topic / limit cites source refs that exist;
 *  - every amount, percent and long number in a fact must appear in a cited source (else the fact is
 *    rejected); in a handbook topic or the briefing such a sentence is removed and listed as a warning;
 *  - phone numbers only from the business's own numbers;
 *  - lengths and counts are capped;
 *  - a support workspace gets a support briefing (no selling headings or sales pushes).
 */
import {
  phoneDigits,
  sourcesBlock,
  type SetupPurpose,
  type SetupSource,
  type SetupSourcesBundle,
  type SetupTeamContact,
} from './setup-sources.util.js';

export type SetupSectionKey = 'rules' | 'facts' | 'handbook' | 'limits' | 'briefing';
export const SETUP_SECTIONS: SetupSectionKey[] = ['rules', 'facts', 'handbook', 'limits', 'briefing'];

export const RULE_DESTINATIONS = ['hard_limit', 'fact', 'handbook', 'style', 'drop'] as const;
export type RuleDestination = (typeof RULE_DESTINATIONS)[number];

export interface RuleMapEntry {
  ref: string;
  title: string;
  destinations: RuleDestination[];
  meaning: string;
  why: string;
}
export interface DraftFact {
  key: string;
  value: string;
  sources: string[];
  needsOwnerCheck: boolean;
}
export interface DraftTopic {
  topic: string;
  title: string;
  body: string;
  sources: string[];
}
export interface DraftLimit {
  key: string;
  rule: string;
  sources: string[];
}
export interface SetupDraft {
  organizationId: string;
  businessName: string;
  purpose: SetupPurpose;
  briefing: { sections: Array<{ title: string; text: string }>; text: string };
  handbook: DraftTopic[];
  facts: DraftFact[];
  rejectedFacts: Array<{ key: string; value: string; reason: string }>;
  limits: DraftLimit[];
  teamContacts: SetupTeamContact[];
  ruleMap: RuleMapEntry[];
  warnings: string[];
  sourceCount: number;
  model: string;
  costUsd: number;
  createdAt: string;
}

/** One model call: system + user text and a JSON schema for the answer. */
export interface SectionCall {
  section: SetupSectionKey;
  system: string;
  user: string;
  schema: Record<string, any>;
}
export type SectionCaller = (call: SectionCall) => Promise<{ data: any; costUsd: number; model: string }>;

export const SETUP_LIMITS = {
  briefingMin: 900,
  briefingMax: 10_000,
  topicBodyMin: 40,
  topicBodyMax: 2_500,
  topicsMax: 20,
  factValueMax: 300,
  factsMax: 60,
  limitsMax: 15,
  limitRuleMax: 300,
};

/** Required briefing headings per purpose (the v3 prompt reads the briefing as one page). */
export const BRIEFING_HEADINGS: Record<SetupPurpose, string[]> = {
  sales: ['Who we are', 'How we talk', 'What a good chat looks like', 'Price', 'Who is not a buyer', 'What we never do'],
  support: ['Who we are', 'How we talk', 'How we help', 'When to hand over', 'What we never do'],
};

/** Words that make a support briefing sound like a sales script (flagged, never auto-removed). */
const SALES_PUSH = /\b(close the (sale|deal)|discount|upsell|cross-sell|buy now|book (an )?order|lock (the|this) (deal|price)|hot lead|qualify (the )?lead)\b/i;

/** Platform-wide limits every workspace gets (code enforces them in hard-limit-checks.util.ts). */
export const BASELINE_LIMITS: DraftLimit[] = [
  { key: 'no_invented_data', rule: 'Never invent a product, price, stock level, delivery date, link or customer review. If the data does not have it, say so and hand over.', sources: ['platform'] },
  { key: 'own_numbers_only', rule: 'Only share the phone numbers listed as team contacts; never a customer\'s or a team member\'s private number.', sources: ['platform'] },
  { key: 'no_firm_dates', rule: 'Never promise a delivery or service date the business texts do not give; give their usual time as an estimate.', sources: ['platform'] },
];

const SHARED_RULES = `You are setting up the WhatsApp AI assistant of one business, from that business's own data only.
Rules for everything you write:
- Use ONLY the sources given. Every fact, topic and limit cites the [ref] ids it came from in "sources".
- Never invent prices, numbers, names, links, places, timings, guarantees or claims. If a source does not say it, leave it out.
- Copy amounts, percents and numbers exactly as the sources write them.
- Write in plain English (the assistant replies in the customer's language by itself). Short sentences.
- Never put a customer's name, phone number or e-mail in anything you write. Chat samples show style, not facts about one customer.
- Old AI rules often force a question into every message or repeat the same push; keep what they want the assistant to know, drop "in every message".`;

const purposeLine = (b: SetupSourcesBundle) =>
  b.purpose === 'support'
    ? `This workspace uses the AI for SUPPORT, not sales: it helps people, answers questions from the business's data, records problems and hands over to the team. It never sells, never pushes, never talks price unless the data gives one.`
    : `This workspace uses the AI for SALES: it answers buyers, shows what the business has, gives prices only from the data and moves the chat to the next step (an order, a visit, a call) or hands over to the team.`;

const header = (b: SetupSourcesBundle) =>
  `Business: ${b.businessName}${b.agentName ? `. Assistant name: ${b.agentName}` : ''}.\n${purposeLine(b)}`;

const arr = (items: Record<string, any>, required: string[]) => ({
  type: 'array',
  items: { type: 'object', properties: items, required, additionalProperties: false },
});

/** The five section calls, in order (later sections see the earlier results). */
export function buildSectionCall(
  section: SetupSectionKey,
  b: SetupSourcesBundle,
  prior: Partial<Pick<SetupDraft, 'ruleMap' | 'facts' | 'handbook' | 'limits'>> = {},
): SectionCall {
  const src = (kinds?: SetupSource['kind'][], max?: number) =>
    sourcesBlock(b.sources, { kinds, maxChars: max });
  // Facts that wait for an owner check (seen only in chats, big claims) never shape the handbook or briefing.
  const factsText = (prior.facts ?? [])
    .filter((f) => !f.needsOwnerCheck)
    .map((f) => `- ${f.key}: ${f.value}`)
    .join('\n');
  const map = (prior.ruleMap ?? [])
    .map((r) => `- ${r.ref} → ${r.destinations.join(', ')}: ${r.meaning}`)
    .join('\n');
  if (section === 'rules') {
    return {
      section,
      system: SHARED_RULES,
      user: `${header(b)}

Below are the business's old AI rules and objection playbooks. Place each one (by its ref) in one or more of:
- hard_limit: something that must never happen (a price floor, a discount limit, banned words, never share a number). Code checks these before a message is sent.
- fact: a name, number, address, price, timing or contact the assistant needs.
- handbook: how to handle one kind of situation (looked up only when the chat needs it).
- style: how to talk; goes into the one-page briefing.
- drop: output-format instructions, duplicates, things the system already does (read the whole chat, save data), or rules that only force questions.
Every ref listed must appear exactly once.

Refs to place: ${b.ruleRefs.join(', ') || '(none)'}

SOURCES
${src(['rule', 'playbook'], 70_000)}`,
      schema: {
        type: 'object',
        properties: {
          rules: arr(
            {
              ref: { type: 'string' },
              destinations: { type: 'array', items: { type: 'string', enum: [...RULE_DESTINATIONS] } },
              meaning: { type: 'string', description: 'What the rule says, one sentence' },
              why: { type: 'string', description: 'Why it goes there, one sentence' },
            },
            ['ref', 'destinations', 'meaning', 'why'],
          ),
        },
        required: ['rules'],
        additionalProperties: false,
      },
    };
  }
  if (section === 'facts') {
    return {
      section,
      system: SHARED_RULES,
      user: `${header(b)}

List the business facts the assistant may state: what the business is and sells, where it is, hours, how to order or pay, price ranges per category, delivery or service terms, policies, and the business's own contact numbers. One fact = one short key (lower_snake or dotted, e.g. "payment.methods") and one value of at most ${SETUP_LIMITS.factValueMax} characters. At most ${SETUP_LIMITS.factsMax} facts. Cite the refs. A fact you only saw in a real chat sample gets needs_owner_check = true; so does any claim of being the best, the biggest, or a number of happy customers.
${map ? `\nHow the old rules were placed:\n${map}\n` : ''}
SOURCES
${src(undefined, 70_000)}`,
      schema: {
        type: 'object',
        properties: {
          facts: arr(
            {
              key: { type: 'string' },
              value: { type: 'string' },
              sources: { type: 'array', items: { type: 'string' } },
              needs_owner_check: { type: 'boolean' },
            },
            ['key', 'value', 'sources', 'needs_owner_check'],
          ),
        },
        required: ['facts'],
        additionalProperties: false,
      },
    };
  }
  if (section === 'handbook') {
    return {
      section,
      system: SHARED_RULES,
      user: `${header(b)}

Write the assistant's handbook: short topics it looks up only when a chat needs them (e.g. how to answer price questions, sending photos or the catalogue, delivery, payment, ${b.purpose === 'support' ? 'reporting a problem, follow-up on a complaint, ' : 'visits or calls, '}hand-over to a person, people who are not ${b.purpose === 'support' ? 'members or residents' : 'buyers'}). Only topics the sources support; 3 to ${SETUP_LIMITS.topicsMax}. Something seen only in the real chat samples is not a rule of the business: leave it out of the topics. No [ref] ids inside the body. Each topic: a slug (lowercase-with-dashes), a title, a body of ${SETUP_LIMITS.topicBodyMin}-${SETUP_LIMITS.topicBodyMax} characters (steps or short bullets, numbers copied exactly), and its source refs.

Facts already listed (use them, do not contradict them):
${factsText || '(none)'}
${map ? `\nHow the old rules were placed:\n${map}\n` : ''}
SOURCES
${src(undefined, 60_000)}`,
      schema: {
        type: 'object',
        properties: {
          topics: arr(
            {
              topic: { type: 'string' },
              title: { type: 'string' },
              body: { type: 'string' },
              sources: { type: 'array', items: { type: 'string' } },
            },
            ['topic', 'title', 'body', 'sources'],
          ),
        },
        required: ['topics'],
        additionalProperties: false,
      },
    };
  }
  if (section === 'limits') {
    return {
      section,
      system: SHARED_RULES,
      user: `${header(b)}

List this business's own hard limits: things the assistant must never do, from the sources (old rules marked hard_limit, discount limits, banned words, numbers never to share, people never to name). One short rule each (at most ${SETUP_LIMITS.limitRuleMax} characters), a key (lower_snake), the refs. At most ${SETUP_LIMITS.limitsMax}. Do not repeat these platform limits, they are added anyway:
${BASELINE_LIMITS.map((l) => `- ${l.rule}`).join('\n')}
If the sources have no limit of their own, return an empty list.
${map ? `\nHow the old rules were placed:\n${map}\n` : ''}
SOURCES
${src(['rule', 'playbook', 'negotiation', 'escalation', 'profile', 'brief'], 50_000)}`,
      schema: {
        type: 'object',
        properties: {
          limits: arr(
            {
              key: { type: 'string' },
              rule: { type: 'string' },
              sources: { type: 'array', items: { type: 'string' } },
            },
            ['key', 'rule', 'sources'],
          ),
        },
        required: ['limits'],
        additionalProperties: false,
      },
    };
  }
  const heads = BRIEFING_HEADINGS[b.purpose];
  const topics = (prior.handbook ?? []).map((t) => `- ${t.topic}: ${t.title}`).join('\n');
  return {
    section,
    system: SHARED_RULES,
    user: `${header(b)}

Write the one-page briefing the assistant always reads (${SETUP_LIMITS.briefingMin}-${Math.round(SETUP_LIMITS.briefingMax * 0.7)} characters in all), in the second person ("You are ${b.agentName || 'the assistant'} …"). Use exactly these section titles, in this order: ${heads.join(' / ')}. Plain text only: no [ref] ids, no fact keys inside the text.
${b.purpose === 'support' ? 'This is a SUPPORT assistant: helpful, calm, no selling, no discounts, no pushing for orders. "How we help" says how to understand the problem, answer from the data, record it and what happens next. "When to hand over" says when a person takes over (urgent problems, complaints, anything the data does not answer, someone asks for a person).' : 'Sales: answer first, ask only when it helps (not a question in every message), show real items with exact prices from the data, move to the next small step, hand over at the right moment (order or payment, a person asked for, price pushed past the limit, anything not in the data).'}
Style from the sources (tone, language, persona) goes in "How we talk". Do not list numbers or long tables here; the facts and handbook carry them. Mention the handbook topics where they help.

Facts:
${factsText || '(none)'}
Handbook topics:
${topics || '(none)'}
Hard limits (for "What we never do"):
${[...(prior.limits ?? []), ...BASELINE_LIMITS].map((l) => `- ${l.rule}`).join('\n')}
${map ? `\nHow the old rules were placed:\n${map}\n` : ''}
SOURCES (style and identity)
${src(['profile', 'brief', 'rule', 'playbook', 'chat'], 40_000)}`,
    schema: {
      type: 'object',
      properties: {
        sections: arr({ title: { type: 'string' }, text: { type: 'string' } }, ['title', 'text']),
      },
      required: ['sections'],
      additionalProperties: false,
    },
  };
}

// ---------- checks ----------

const CURRENCY = /(₹|rs\.?|inr|usd|\$|€|eur|aed|£|%)/i;
/** Numbers a sentence states: amounts, percents and any number with 3+ digits (years, prices, counts). */
export function claimedNumbers(text: string): string[] {
  const out: string[] = [];
  const re = /(₹|rs\.?\s?|inr\s?|usd\s?|\$|€|£)?\s?(\d[\d,]*(?:\.\d+)?)\s?(%|k\b|lakh|lac|crore|cr\b)?/gi;
  for (const m of String(text ?? '').matchAll(re)) {
    const n = m[2].replace(/,/g, '');
    const marked = Boolean(m[1] || m[3]) || CURRENCY.test(m[0]);
    if (marked || n.replace('.', '').length >= 3) out.push(n.replace(/\.0+$/, ''));
  }
  return out;
}

/** Every claimed number appears (digits only, commas ignored) in at least one of the texts. */
export function numbersGrounded(text: string, sourceTexts: string[]): string[] {
  const hay = sourceTexts.map((t) => String(t ?? '').replace(/,/g, '')).join('\n');
  const phones = (String(text).match(PHONE_LIKE) ?? []).map(phoneDigits);
  return claimedNumbers(text).filter((n) => {
    if (phones.some((p) => p.includes(n.replace('.', '')))) return false; // phones checked separately
    const re = new RegExp(`(^|[^\\d.])${n.replace('.', '\\.')}(?![\\d])`);
    return !re.test(hay);
  });
}

/** A phone-shaped run of digits that is not part of a code like "INZ000166439" or a longer number. */
const PHONE_LIKE = /(?<![A-Za-z0-9])\+?\d[\d\s().-]{7,}\d(?![A-Za-z0-9])/g;

/** Phone numbers in a text that are not the business's own (team contacts / WhatsApp numbers). */
export function foreignPhones(text: string, own: string[]): string[] {
  const ownD = own.map(phoneDigits).filter((d) => d.length >= 8);
  return (String(text ?? '').match(PHONE_LIKE) ?? []).filter((m) => {
    const d = phoneDigits(m);
    if (d.length < 8 || d.length > 15) return false;
    return !ownD.some((o) => o.slice(-10) === d.slice(-10));
  });
}

const sentences = (t: string) =>
  String(t ?? '')
    .split(/(?<=[.!?])\s+|\n/)
    .map((s) => s)
    .filter((s) => s.trim());

/** "[profile.x, rule:…, price.y]" citation groups the model sometimes leaves inside prose. */
export function stripRefGroups(text: string): string {
  return String(text ?? '')
    .replace(/\s*\[(?:[a-z_]+[.:][^\]\n]*)\]/gi, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/** Drops the sentences / lines with an ungrounded number or a foreign phone; returns what was dropped. */
export function stripUngrounded(
  text: string,
  sourceTexts: string[],
  own: string[],
): { text: string; dropped: string[] } {
  const dropped: string[] = [];
  const lines = String(text ?? '').split('\n');
  const kept = lines.map((line) => {
    const parts = sentences(line);
    if (!parts.length) return line;
    const ok = parts.filter((s) => {
      const bad = numbersGrounded(s, sourceTexts).length > 0 || foreignPhones(s, own).length > 0;
      if (bad) dropped.push(s.trim());
      return !bad;
    });
    return ok.length === parts.length ? line : ok.join(' ');
  });
  return { text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(), dropped };
}

const slug = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
const key = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_.]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

export interface CheckContext {
  bundle: SetupSourcesBundle;
  byRef: Map<string, SetupSource>;
  ownPhones: string[];
  warnings: string[];
}

export function checkContext(bundle: SetupSourcesBundle): CheckContext {
  return {
    bundle,
    byRef: new Map(bundle.sources.map((s) => [s.ref, s])),
    ownPhones: bundle.teamContacts.filter((c) => !c.needsOwnerCheck).map((c) => c.phone),
    warnings: [],
  };
}

const knownRefs = (ctx: CheckContext, refs: unknown): string[] =>
  [...new Set((Array.isArray(refs) ? refs : []).map((r) => String(r ?? '').replace(/^\[|\]$/g, '').trim()))].filter(
    (r) => ctx.byRef.has(r),
  );

export function checkRuleMap(ctx: CheckContext, data: any): RuleMapEntry[] {
  const got = new Map<string, RuleMapEntry>();
  for (const r of Array.isArray(data?.rules) ? data.rules : []) {
    const ref = String(r?.ref ?? '').replace(/^\[|\]$/g, '').trim();
    if (!ctx.bundle.ruleRefs.includes(ref) || got.has(ref)) continue;
    const dest = (Array.isArray(r.destinations) ? r.destinations : []).filter((d: string) =>
      (RULE_DESTINATIONS as readonly string[]).includes(d),
    ) as RuleDestination[];
    got.set(ref, {
      ref,
      title: ctx.byRef.get(ref)?.title ?? ref,
      destinations: dest.length ? [...new Set(dest)] : ['handbook'],
      meaning: String(r.meaning ?? '').slice(0, 400),
      why: String(r.why ?? '').slice(0, 400),
    });
  }
  for (const ref of ctx.bundle.ruleRefs)
    if (!got.has(ref)) {
      ctx.warnings.push(`Old rule ${ref} was not placed by the generator; it went to the handbook. Check it.`);
      got.set(ref, {
        ref,
        title: ctx.byRef.get(ref)?.title ?? ref,
        destinations: ['handbook'],
        meaning: '',
        why: 'not placed by the generator',
      });
    }
  return [...got.values()];
}

export function checkFacts(
  ctx: CheckContext,
  data: any,
): { facts: DraftFact[]; rejected: SetupDraft['rejectedFacts'] } {
  const facts: DraftFact[] = [];
  const rejected: SetupDraft['rejectedFacts'] = [];
  const seen = new Set<string>();
  for (const f of Array.isArray(data?.facts) ? data.facts : []) {
    const k = key(f?.key);
    const value = String(f?.value ?? '').trim();
    if (!k || !value) continue;
    const reject = (reason: string) => rejected.push({ key: k, value: value.slice(0, 400), reason });
    if (seen.has(k)) {
      reject('duplicate key');
      continue;
    }
    if (value.length > SETUP_LIMITS.factValueMax) {
      reject(`longer than ${SETUP_LIMITS.factValueMax} characters`);
      continue;
    }
    const refs = knownRefs(ctx, f?.sources);
    if (!refs.length) {
      reject('cites no existing source');
      continue;
    }
    const texts = refs.map((r) => ctx.byRef.get(r)!.text);
    const ungrounded = numbersGrounded(value, texts);
    if (ungrounded.length) {
      reject(`number ${ungrounded.join(', ')} is not in the cited sources`);
      continue;
    }
    const phones = foreignPhones(value, ctx.ownPhones);
    if (phones.length) {
      reject('phone number that is not one of the business numbers');
      continue;
    }
    if (facts.length >= SETUP_LIMITS.factsMax) {
      reject(`more than ${SETUP_LIMITS.factsMax} facts`);
      continue;
    }
    seen.add(k);
    facts.push({
      key: k,
      value,
      sources: refs,
      needsOwnerCheck: Boolean(f?.needs_owner_check) || refs.every((r) => r.startsWith('chat:')),
    });
  }
  return { facts, rejected };
}

export function checkHandbook(ctx: CheckContext, data: any): DraftTopic[] {
  const out: DraftTopic[] = [];
  const seen = new Set<string>();
  for (const t of Array.isArray(data?.topics) ? data.topics : []) {
    const topic = slug(t?.topic || t?.title);
    if (!topic || topic.length < 2 || seen.has(topic)) continue;
    const refs = knownRefs(ctx, t?.sources);
    if (!refs.length) {
      ctx.warnings.push(`Handbook topic "${topic}" cited no existing source and was left out.`);
      continue;
    }
    if (refs.every((r) => r.startsWith('chat:'))) {
      ctx.warnings.push(`Handbook topic "${topic}" came only from chat samples and was left out (the owner can add it).`);
      continue;
    }
    // Topics are prose that combines sources: numbers must come from the workspace's data (any source),
    // facts stay strict (their own cited sources).
    const { text, dropped } = stripUngrounded(
      stripRefGroups(String(t?.body ?? '')).slice(0, SETUP_LIMITS.topicBodyMax),
      ctx.bundle.sources.map((x) => x.text),
      ctx.ownPhones,
    );
    for (const d of dropped)
      ctx.warnings.push(`Handbook "${topic}": removed "${d.slice(0, 160)}" (a number or phone not in the business data).`);
    if (text.length < SETUP_LIMITS.topicBodyMin) {
      ctx.warnings.push(`Handbook topic "${topic}" was too short after the checks and was left out.`);
      continue;
    }
    if (out.length >= SETUP_LIMITS.topicsMax) break;
    seen.add(topic);
    out.push({ topic, title: String(t?.title ?? topic).slice(0, 120).trim() || topic, body: text, sources: refs });
  }
  return out;
}

export function checkLimits(ctx: CheckContext, data: any): DraftLimit[] {
  const out: DraftLimit[] = [];
  const seen = new Set(BASELINE_LIMITS.map((l) => l.key));
  for (const l of Array.isArray(data?.limits) ? data.limits : []) {
    const k = key(l?.key);
    const rule = String(l?.rule ?? '').trim();
    if (!k || !rule || seen.has(k) || rule.length > SETUP_LIMITS.limitRuleMax) continue;
    const refs = knownRefs(ctx, l?.sources);
    if (!refs.length) {
      ctx.warnings.push(`Limit "${k}" cited no existing source and was left out.`);
      continue;
    }
    if (numbersGrounded(rule, refs.map((r) => ctx.byRef.get(r)!.text)).length) {
      ctx.warnings.push(`Limit "${k}" has a number its sources do not give and was left out: "${rule.slice(0, 160)}"`);
      continue;
    }
    if (out.length >= SETUP_LIMITS.limitsMax) break;
    seen.add(k);
    out.push({ key: k, rule, sources: refs });
  }
  return [...out, ...BASELINE_LIMITS];
}

export function checkBriefing(ctx: CheckContext, data: any): SetupDraft['briefing'] {
  const heads = BRIEFING_HEADINGS[ctx.bundle.purpose];
  const all = ctx.bundle.sources.map((s) => s.text);
  const given = (Array.isArray(data?.sections) ? data.sections : [])
    .map((s: any) => ({ title: String(s?.title ?? '').replace(/^#+\s*/, '').trim(), text: String(s?.text ?? '').trim() }))
    .filter((s: { title: string; text: string }) => s.title && s.text);
  const sections: Array<{ title: string; text: string }> = [];
  for (const h of heads) {
    const s = given.find((g: { title: string }) => g.title.toLowerCase() === h.toLowerCase());
    if (!s) {
      ctx.warnings.push(`Briefing has no "${h}" section. Write it before going live.`);
      continue;
    }
    const { text, dropped } = stripUngrounded(stripRefGroups(s.text), all, ctx.ownPhones);
    for (const d of dropped)
      ctx.warnings.push(`Briefing "${h}": removed "${d.slice(0, 160)}" (a number or phone not in the business data).`);
    sections.push({ title: h, text });
  }
  let text = sections.map((s) => `## ${s.title}\n\n${s.text}`).join('\n\n');
  if (text.length > SETUP_LIMITS.briefingMax) {
    ctx.warnings.push(`Briefing was longer than ${SETUP_LIMITS.briefingMax} characters and was cut. Shorten it.`);
    text = text.slice(0, SETUP_LIMITS.briefingMax);
  }
  if (text.length < SETUP_LIMITS.briefingMin)
    ctx.warnings.push(`Briefing is short (${text.length} characters). Add who the business is and how it talks.`);
  if (ctx.bundle.purpose === 'support' && SALES_PUSH.test(text))
    ctx.warnings.push('Briefing talks about selling, but this workspace uses the AI for support. Remove the sales push.');
  return { sections, text };
}

/** Runs the five sections in order; any section that fails becomes a warning (the draft still saves). */
export async function generateSetupDraft(
  bundle: SetupSourcesBundle,
  call: SectionCaller,
  opts: { now?: Date; onSection?: (s: SetupSectionKey) => void } = {},
): Promise<SetupDraft> {
  const ctx = checkContext(bundle);
  let cost = 0;
  let model = '';
  const run = async (section: SetupSectionKey, prior: Parameters<typeof buildSectionCall>[2]) => {
    opts.onSection?.(section);
    try {
      const r = await call(buildSectionCall(section, bundle, prior));
      cost += r.costUsd || 0;
      model = r.model || model;
      return r.data;
    } catch (e: any) {
      ctx.warnings.push(`The ${section} section could not be drafted (${String(e?.message || e).slice(0, 160)}).`);
      return null;
    }
  };
  const ruleMap = bundle.ruleRefs.length ? checkRuleMap(ctx, await run('rules', {})) : [];
  const { facts, rejected } = checkFacts(ctx, await run('facts', { ruleMap }));
  const handbook = checkHandbook(ctx, await run('handbook', { ruleMap, facts }));
  const limits = checkLimits(ctx, await run('limits', { ruleMap }));
  const briefing = checkBriefing(ctx, await run('briefing', { ruleMap, facts, handbook, limits }));
  if (!bundle.sources.some((s) => s.kind === 'profile' || s.kind === 'brief'))
    ctx.warnings.push('The workspace has no business profile or sign-up answers; the draft is thin. Fill in Business identity first.');
  return {
    organizationId: bundle.organizationId,
    businessName: bundle.businessName,
    purpose: bundle.purpose,
    briefing,
    handbook,
    facts,
    rejectedFacts: rejected,
    limits,
    teamContacts: bundle.teamContacts,
    ruleMap,
    warnings: ctx.warnings,
    sourceCount: bundle.sources.length,
    model,
    costUsd: Math.round(cost * 1e6) / 1e6,
    createdAt: (opts.now ?? new Date()).toISOString(),
  };
}

/** Rough cost before drafting: five calls, each reading the sources once (Sonnet 5.5 prices). */
export function estimateSetupCostUsd(bundle: SetupSourcesBundle, inPerM = 2, outPerM = 10): number {
  const srcTokens = Math.min(18_000, Math.ceil(sourcesBlock(bundle.sources).length / 3.5));
  const calls = bundle.ruleRefs.length ? 5 : 4;
  const input = calls * (srcTokens + 1_500);
  const output = calls * 2_500;
  return Math.round(((input * inPerM + output * outPerM) / 1e6) * 1000) / 1000;
}

// ---------- seed files + diff ----------

const approxTokens = (t: string) => Math.ceil(String(t).length / 4);

/** The draft in the Stone eXpert rule-split seed format (business data only; chat text never). */
export function toSeedFiles(draft: SetupDraft, meta: { slug?: string | null; exportedAt?: string }) {
  const base = {
    organization_id: draft.organizationId,
    organization: draft.businessName,
    package: 'F5',
    status: 'draft for owner review (generated by the new AI setup)',
    exported_at: meta.exportedAt ?? draft.createdAt.slice(0, 10),
    source: 'workspace data (business profile, sign-up answers, old AI rules, playbooks, catalogue, numbers, chat samples), read-only',
    version: 1,
  };
  return {
    'briefing.json': {
      ...base,
      purpose: draft.purpose,
      approx_tokens: approxTokens(draft.briefing.text),
      sections: draft.briefing.sections,
      text: draft.briefing.text,
    },
    'handbook.json': {
      ...base,
      topics: draft.handbook.map((t) => ({ topic: t.topic, title: t.title, body: t.body, source_refs: t.sources })),
    },
    'business-facts.json': {
      ...base,
      facts: draft.facts.map((f) => ({
        key: f.key,
        value: f.value,
        source_refs: f.sources,
        needs_owner_check: f.needsOwnerCheck,
      })),
      rejected_by_checks: draft.rejectedFacts,
      claims_to_check: draft.facts
        .filter((f) => f.needsOwnerCheck)
        .map((f) => ({ claim: `${f.key}: ${f.value}`, status: 'needs owner check; not used until confirmed' })),
    },
    'hard-limits.json': {
      ...base,
      limits: draft.limits.map((l) => ({
        key: l.key,
        rule: l.rule,
        source_refs: l.sources,
        enforced_by: l.sources.includes('platform')
          ? 'hard-limit-checks.util.ts (code, every workspace)'
          : 'briefing summary; set the number in the policy store (P3) to make it a code check',
      })),
    },
    'team-contacts.json': {
      ...base,
      contacts: draft.teamContacts
        .filter((c) => !c.needsOwnerCheck)
        .map((c) => ({ name: c.name, phone: c.phone, role: c.role })),
      members_to_check: draft.teamContacts
        .filter((c) => c.needsOwnerCheck)
        .map((c) => ({ name: c.name, role: c.role, note: 'a member number; add it to contacts only if customers may get it' })),
    },
    'rule-map.json': {
      ...base,
      counts: { rules: draft.ruleMap.length },
      rules: draft.ruleMap,
      warnings: draft.warnings,
    },
  };
}

export interface SetupDiff {
  briefing: { beforeChars: number; afterChars: number; addedLines: number; removedLines: number };
  handbook: { added: string[]; removed: string[]; changed: string[] };
  facts: { added: string[]; removed: string[]; changed: string[] };
}

/** What the draft changes against what the workspace runs today (empty current = everything is new). */
export function diffSetup(
  current: { briefing?: string; handbook?: Array<{ topic: string; body: string }>; businessFacts?: Array<{ key: string; value: string }> } | null,
  draft: { briefing: string; handbook: Array<{ topic: string; body: string }>; businessFacts: Array<{ key: string; value: string }> },
): SetupDiff {
  const lines = (t?: string) => new Set(String(t ?? '').split('\n').map((l) => l.trim()).filter(Boolean));
  const a = lines(current?.briefing);
  const b = lines(draft.briefing);
  const cmp = <T extends Record<string, any>>(x: T[] = [], y: T[] = [], k: string, v: string) => {
    const xm = new Map(x.map((i) => [i[k], i[v]]));
    const ym = new Map(y.map((i) => [i[k], i[v]]));
    return {
      added: [...ym.keys()].filter((i) => !xm.has(i)),
      removed: [...xm.keys()].filter((i) => !ym.has(i)),
      changed: [...ym.keys()].filter((i) => xm.has(i) && xm.get(i) !== ym.get(i)),
    };
  };
  return {
    briefing: {
      beforeChars: String(current?.briefing ?? '').length,
      afterChars: draft.briefing.length,
      addedLines: [...b].filter((l) => !a.has(l)).length,
      removedLines: [...a].filter((l) => !b.has(l)).length,
    },
    handbook: cmp(current?.handbook, draft.handbook, 'topic', 'body'),
    facts: cmp(current?.businessFacts, draft.businessFacts, 'key', 'value'),
  };
}

/** What settings.chatBrainV3Brain holds for an approved draft (same shape as the P2 seed loader). */
export function brainSettingsFromDraft(
  d: {
    briefing: string;
    handbook: Array<{ topic: string; title: string; body: string }>;
    limits: Array<{ rule: string }>;
    teamContacts: Array<{ name: string; phone: string; role?: string; needsOwnerCheck?: boolean }>;
  },
  versionId: string,
  source = 'f5-setup',
) {
  return {
    briefing: d.briefing,
    hardPolicySummary: d.limits.map((l) => `- ${String(l.rule).trim()}`).join('\n'),
    handbook: d.handbook.map((t) => ({ topic: t.topic, title: t.title, body: t.body })),
    examples: [],
    teamContacts: d.teamContacts
      .filter((c) => !c.needsOwnerCheck && c.phone)
      .map((c) => ({ name: c.name, phone: c.phone, ...(c.role ? { role: c.role } : {}) })),
    source,
    versionId,
  };
}
