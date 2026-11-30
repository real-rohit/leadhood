/**
 * Leadhood openers: one first line per contact that cites one real signal the hunt stored
 * (prospect_signals). The model picks the signal by id; a line whose id is not one of the
 * company's signals is dropped. Pure.
 */

export const HUNT_OPENER_MAX = 300;

export const HUNT_OPENER_SCHEMA = {
  type: 'object',
  properties: {
    openers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          contact_id: { type: 'string' },
          signal_id: { type: 'string', description: 'The id of the one signal the line is about' },
          opener: { type: 'string', description: 'The line; empty when no signal gives a good reason to write' },
        },
        required: ['contact_id', 'signal_id', 'opener'],
        additionalProperties: false,
      },
    },
  },
  required: ['openers'],
  additionalProperties: false,
} as const;

export const HUNT_OPENER_SYSTEM = [
  'You write the first line of a short, plain business email from a seller to a company that shows a buying signal.',
  'Rules: one or two sentences, at most 40 words, in English. Name the one signal you picked in concrete words (the role they are hiring for, the funding or launch, the missing site feature, the search where they do not appear, the complaint in their reviews) and link it to why the seller writes.',
  'Use only the facts in the signal; never invent numbers, names, dates or praise. No greeting, no "I hope this finds you well", no flattery, no emoji, no links, no prices.',
  'Be respectful about weaknesses (a review complaint or a weak website is a chance to help, never a criticism).',
  'For a team address, write to the team. Pick a different signal for different contacts at the same company when there are several.',
].join(' ');

export interface OpenerSignal {
  id: string;
  type: string;
  text: string;
}

export interface OpenerContact {
  id: string;
  name: string;
  title: string | null;
  team: boolean;
}

export function huntOpenerPrompt(
  seller: { name?: string | null; description?: string | null; hunt: string },
  company: { name: string; industry: string | null; signals: OpenerSignal[] },
  contacts: OpenerContact[],
): string {
  return [
    `Seller: ${seller.name || 'not named'}${seller.description ? ` — ${seller.description.slice(0, 400)}` : ''}`,
    `What the seller hunts for: ${seller.hunt}`,
    '',
    `Company: ${company.name}${company.industry ? ` (${company.industry})` : ''}`,
    'Signals (pick one per contact by id):',
    ...company.signals.map((s) => `- [${s.id}] ${s.type}: ${s.text}`),
    '',
    'Contacts:',
    ...contacts.map((c) => `- [${c.id}] ${c.team ? `${c.name} (team address)` : `${c.name}${c.title ? `, ${c.title}` : ''}`}`),
  ].join('\n');
}

/** Lines by contact id, each with the signal it cites; drops ids that were not offered. */
export function parseHuntOpeners(
  raw: unknown,
  contactIds: string[],
  signalIds: string[],
): Map<string, { opener: string; signalId: string }> {
  const out = new Map<string, { opener: string; signalId: string }>();
  const contacts = new Set(contactIds);
  const signals = new Set(signalIds);
  const list = Array.isArray((raw as any)?.openers) ? (raw as any).openers : [];
  for (const o of list) {
    const cid = typeof o?.contact_id === 'string' ? o.contact_id : '';
    const sid = typeof o?.signal_id === 'string' ? o.signal_id : '';
    const text = typeof o?.opener === 'string' ? o.opener.replace(/\s+/g, ' ').trim() : '';
    if (!contacts.has(cid) || !signals.has(sid) || !text || out.has(cid)) continue;
    out.set(cid, { opener: text.slice(0, HUNT_OPENER_MAX), signalId: sid });
  }
  return out;
}

/** Signals worth citing first: buying moments before visibility gaps; never competitor insights. */
const CITE_ORDER = ['funding', 'hiring', 'expansion', 'reviews_pain', 'not_in_ai_answers', 'not_in_search', 'weak_website', 'no_website', 'low_rating', 'news', 'company_size'];

export function citeable<T extends { type: string }>(signals: T[]): T[] {
  return signals
    .filter((s) => CITE_ORDER.includes(s.type))
    .sort((a, b) => CITE_ORDER.indexOf(a.type) - CITE_ORDER.indexOf(b.type))
    .slice(0, 8);
}

/**
 * What a new opener's status is under the org's mode: approve → draft (a person approves);
 * auto → approved while today's automatic approvals are under the cap, then draft.
 */
export function initialOutreachStatus(mode: string, approvedToday: number, cap: number): 'draft' | 'approved' {
  return mode === 'auto' && approvedToday < cap ? 'approved' : 'draft';
}
