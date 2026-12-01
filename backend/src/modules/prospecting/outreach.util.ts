/**
 * AI prospect research R4 (docs/ai-prospect-research-plan.md): a personal first line per contact
 * for a cold email, built only from what research found about their company. Pure.
 */

/** Longest opening line kept. */
export const OPENER_MAX = 300;

export const OPENER_SCHEMA = {
  type: 'object',
  properties: {
    openers: {
      type: 'array',
      description: 'One opening line per contact, in the order given',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The contact id as given' },
          opener: { type: 'string', description: 'The opening line (empty when nothing true and specific can be said)' },
        },
        required: ['id', 'opener'],
      },
    },
  },
  required: ['openers'],
};

export const OPENER_SYSTEM = [
  'You write the first line of a short, plain business email from a seller to a person at a company that may buy from them.',
  'Rules: one or two sentences, at most 35 words, in English. Name one specific fact about their company from the facts given (a plant, a product, a project, news) and link it to why the seller writes.',
  'Use only the facts given; never invent numbers, names, events or praise. No greeting (the email already says hello), no "I hope this finds you well", no flattery, no emoji, no links, no prices.',
  'Fit the line to the person\'s role (a purchase head hears about supply and cost, a plant head about running the plant, an owner about the business). For a team address, write to the team.',
  'When the facts give nothing specific, return an empty opener rather than a generic one.',
].join(' ');

export interface OpenerCompany {
  name: string;
  industry: string | null;
  city: string | null;
  country: string | null;
  fitReason: string | null;
  evidence: Array<{ title: string; url: string }>;
}

export interface OpenerContact {
  id: string;
  name: string;
  title: string | null;
  team: boolean;
}

export function openerPrompt(
  seller: { name?: string | null; description?: string | null; goal: string },
  company: OpenerCompany,
  contacts: OpenerContact[],
): string {
  const facts = [
    company.fitReason ? `Why they fit: ${company.fitReason}` : '',
    ...company.evidence.slice(0, 5).map((e) => `Page: ${e.title}`.slice(0, 300)),
  ].filter(Boolean);
  return [
    `Seller: ${seller.name || 'the seller'}${seller.description ? ` (${seller.description.slice(0, 300)})` : ''}`,
    `What the seller wants: ${seller.goal.slice(0, 500)}`,
    '',
    `Company: ${company.name}${company.industry ? `, ${company.industry}` : ''}${[company.city, company.country].filter(Boolean).length ? `, ${[company.city, company.country].filter(Boolean).join(', ')}` : ''}`,
    'Facts found about the company:',
    ...(facts.length ? facts.map((f) => `- ${f}`) : ['- (none)']),
    '',
    'Contacts:',
    ...contacts.map((c) => `- id ${c.id}: ${c.team ? 'the purchase team (a shared address)' : `${c.name}${c.title ? `, ${c.title}` : ''}`}`),
  ].join('\n');
}

/** One line, no links or merge braces, at most OPENER_MAX characters; '' when unusable. */
export function cleanOpener(v: unknown): string {
  let s = (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim();
  if (/https?:\/\/|www\.|\{\{|\}\}/i.test(s)) return '';
  s = s.replace(/^(hi|hello|dear)\b[^,]*,\s*/i, '');
  if (s.length < 15) return '';
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (s.length > OPENER_MAX) {
    const cut = s.slice(0, OPENER_MAX);
    const end = cut.lastIndexOf('. ');
    s = end > 40 ? cut.slice(0, end + 1) : cut.trim();
  }
  return s;
}

/** The AI's answer → id → opener, only for the ids asked. */
export function openersById(raw: unknown, ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const list = raw && typeof raw === 'object' ? (raw as { openers?: unknown }).openers : null;
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = String((item as { id?: unknown }).id ?? '').trim();
    if (ids.includes(id) && !out.has(id)) out.set(id, cleanOpener((item as { opener?: unknown }).opener));
  }
  return out;
}

/** Notes for the LinkedIn queue (the AI writing the connection note reads them). */
export function linkedinNotes(p: { companyDomain: string | null; opener: string | null }, fitReason: string | null): string | undefined {
  const parts = [
    p.companyDomain ? `Website: ${p.companyDomain}` : '',
    fitReason ? `Why them: ${fitReason}` : '',
    p.opener ? `Opening line: ${p.opener}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join('\n').slice(0, 1000) : undefined;
}
