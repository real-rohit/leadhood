/**
 * LinkedIn outreach rules without database or model calls: profile links, settings, list rows,
 * the AI prompts and the clean-up of its drafts. A person always presses LinkedIn's Send button;
 * Leadhood only writes the note and the first message.
 */
import type { LinkedinTargetSource } from '../../../core/database/schema/linkedin.js';

export interface LinkedinOutreachSettings {
  /** Connection requests one person may send in a day (India time). */
  dailyLimit: number;
  /** Connection requests one person may send in 7 days (LinkedIn restricts accounts above ~100). */
  weeklyLimit: number;
  /** Seconds to wait after a request before the next profile opens (a bit is added at random). */
  pauseSeconds: number;
  /** An accepted connection becomes a lead tagged "Source: LinkedIn". */
  createLeads: boolean;
  /** The owner's notes for the AI ("we supply Makrana marble for lobbies", "never mention price"). */
  guidance: string;
}

export const LINKEDIN_DEFAULTS: LinkedinOutreachSettings = {
  dailyLimit: 20,
  weeklyLimit: 100,
  pauseSeconds: 60,
  createLeads: true,
  guidance: '',
};

export const DAILY_MIN = 5;
export const DAILY_MAX = 30;
export const WEEKLY_MIN = 10;
export const WEEKLY_MAX = 100;
export const PAUSE_MIN = 20;
export const PAUSE_MAX = 600;
const GUIDANCE_MAX = 800;
/** LinkedIn's limit for a connection note. */
export const NOTE_MAX = 300;
export const MESSAGE_MAX = 700;
export const IMPORT_MAX = 500;

export const LINKEDIN_SOURCES: LinkedinTargetSource[] = [
  'rera',
  'credai',
  'import',
  'apollo',
  'research',
  'manual',
  'extension',
];

export const argText = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

const clamp = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== ''
    ? Math.max(min, Math.min(max, Math.round(n)))
    : dflt;
};

/** Saved settings over the defaults; bad values fall back, limits stay inside LinkedIn-safe ranges. */
export function readLinkedinSettings(raw: unknown): LinkedinOutreachSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const dailyLimit = clamp(r.dailyLimit, DAILY_MIN, DAILY_MAX, LINKEDIN_DEFAULTS.dailyLimit);
  return {
    dailyLimit,
    weeklyLimit: Math.max(
      dailyLimit,
      clamp(r.weeklyLimit, WEEKLY_MIN, WEEKLY_MAX, LINKEDIN_DEFAULTS.weeklyLimit),
    ),
    pauseSeconds: clamp(r.pauseSeconds, PAUSE_MIN, PAUSE_MAX, LINKEDIN_DEFAULTS.pauseSeconds),
    createLeads: r.createLeads !== false,
    guidance:
      typeof r.guidance === 'string' ? r.guidance.trim().slice(0, GUIDANCE_MAX) : '',
  };
}

/** Only the keys that were given change (a partial update never wipes the others). */
export function mergeLinkedinSettings(
  saved: unknown,
  patch: Record<string, unknown>,
): LinkedinOutreachSettings {
  const next: Record<string, unknown> = { ...readLinkedinSettings(saved) };
  for (const key of [
    'dailyLimit',
    'weeklyLimit',
    'pauseSeconds',
    'createLeads',
    'guidance',
  ] as const) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  return readLinkedinSettings(next);
}

/**
 * One clean link per profile: linkedin.com/in/Ravi-Shah-12ab/?trk=… (any subdomain, with or
 * without https) → https://www.linkedin.com/in/ravi-shah-12ab/ and the slug "ravi-shah-12ab".
 * Company pages, posts and Sales Navigator links are not profiles → null.
 */
export function cleanProfileLink(
  raw: unknown,
): { url: string; slug: string } | null {
  let s = argText(raw).trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null;
  const m = u.pathname.match(/^\/in\/([^/?#]{2,100})/i);
  if (!m) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[1]).trim().toLowerCase();
  } catch {
    return null;
  }
  if (!/^[\p{L}\p{N}_-]{2,100}$/u.test(slug)) return null;
  return {
    url: `https://www.linkedin.com/in/${encodeURIComponent(slug)}/`,
    slug,
  };
}

/** LinkedIn people search for someone with no profile link yet (from a RERA / CREDAI list). */
export function linkedinSearchUrl(p: {
  name: string;
  company?: string | null;
}): string {
  const q = [p.name, p.company].filter(Boolean).join(' ').slice(0, 200);
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(q)}`;
}

const text = (v: unknown, max: number): string | null => {
  const s = argText(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

export interface LinkedinPersonInput {
  name: string;
  title: string | null;
  company: string | null;
  city: string | null;
  project: string | null;
  notes: string | null;
  profile: { url: string; slug: string } | null;
  source: LinkedinTargetSource;
}

const pick = (r: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of Object.keys(r)) {
    const norm = k.toLowerCase().replace(/[^a-z]/g, '');
    if (keys.includes(norm)) {
      const v = r[k];
      if (v !== undefined && v !== null && argText(v).trim()) return v;
    }
  }
  return undefined;
};

/**
 * One row from a CSV / Apollo export / MCP call made into a queue person. Column names are
 * matched loosely ("First Name" + "Last Name", "Person Linkedin Url", "Company Name"…).
 * null = no name (a row needs at least a name and a company or a profile link).
 */
export function cleanPersonRow(
  raw: unknown,
  fallbackSource: LinkedinTargetSource = 'import',
): LinkedinPersonInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const first = text(pick(r, ['firstname', 'first']), 100);
  const last = text(pick(r, ['lastname', 'last', 'surname']), 100);
  const name =
    text(pick(r, ['name', 'fullname', 'person', 'personname', 'contactname', 'contact']), 200) ??
    text([first, last].filter(Boolean).join(' '), 200);
  if (!name) return null;
  const profile = cleanProfileLink(
    pick(r, ['profileurl', 'linkedinurl', 'personlinkedinurl', 'linkedin', 'url', 'profile', 'linkedinprofile']),
  );
  const company = text(
    pick(r, ['company', 'companyname', 'organization', 'organisation', 'builder', 'developer', 'promoter', 'firm']),
    300,
  );
  if (!company && !profile) return null;
  const src = argText(r.source).trim().toLowerCase();
  return {
    name,
    title: text(pick(r, ['title', 'designation', 'jobtitle', 'position', 'role']), 300),
    company,
    city: text(pick(r, ['city', 'location', 'district', 'town']), 120),
    project: text(pick(r, ['project', 'projectname', 'projects']), 300),
    notes: text(pick(r, ['notes', 'note', 'remarks', 'website', 'reranumber', 'rera']), 1000),
    profile,
    source: (LINKEDIN_SOURCES as string[]).includes(src)
      ? (src as LinkedinTargetSource)
      : fallbackSource,
  };
}

export interface LinkedinBusiness {
  companyName: string;
  industry?: string | null;
  description?: string | null;
  toneOfVoice?: string | null;
}

export interface LinkedinPerson {
  name: string;
  title: string | null;
  company: string | null;
  city: string | null;
  project: string | null;
  notes: string | null;
}

export interface LinkedinNoteRaw {
  fit: boolean;
  notes: string[];
  reason: string;
}

export const LINKEDIN_NOTE_SCHEMA = {
  type: 'object',
  properties: {
    fit: {
      type: 'boolean',
      description:
        'true when this person could buy or choose stone for building projects (builder, developer, owner, director, purchase / procurement head, project head, architect at a builder). false for students, job seekers, recruiters, people at our competitors, or nothing to go on.',
    },
    notes: {
      type: 'array',
      items: { type: 'string' },
      description: `Two different connection notes, each under ${NOTE_MAX} characters. Empty when fit is false.`,
    },
    reason: { type: 'string', description: 'One short sentence why.' },
  },
  required: ['fit', 'notes', 'reason'],
};

export interface LinkedinMessageRaw {
  messages: string[];
}

export const LINKEDIN_MESSAGE_SCHEMA = {
  type: 'object',
  properties: {
    messages: {
      type: 'array',
      items: { type: 'string' },
      description: `Two different first messages, each under ${MESSAGE_MAX} characters.`,
    },
  },
  required: ['messages'],
};

const businessBlock = (b: LinkedinBusiness, guidance: string) =>
  `[OUR BUSINESS]
${b.companyName}${b.industry ? ` | ${b.industry}` : ''}
${(b.description || '').slice(0, 700)}
${b.toneOfVoice ? `Tone: ${b.toneOfVoice.slice(0, 200)}` : ''}
${guidance ? `\n[OWNER NOTES]\n${guidance}` : ''}`;

export function linkedinNoteSystemPrompt(
  b: LinkedinBusiness,
  guidance: string,
): string {
  return `You write LinkedIn connection notes that a person from ${b.companyName} sends to owners, directors and purchase heads of real-estate builders and developers in India.

${businessBlock(b, guidance)}

[RULES]
- Personal and specific: use their first name and name their company, a project of theirs or their city. Never a template that could go to anyone.
- Say in a few words who we are and why connecting helps them (stone for their projects, direct supply, a quarry or factory near them…). No hard selling.
- Under ${NOTE_MAX} characters (LinkedIn cuts longer notes). Two or three short sentences.
- Never: prices, discounts, phone numbers, email addresses, links, hashtags, emojis, "Dear Sir/Madam", flattery, false claims ("we supplied your project" unless the owner notes say so).
- English. Warm, respectful, like one business owner writing to another.
- The two notes must differ from each other and from the recent notes the user lists.`;
}

export function linkedinMessageSystemPrompt(
  b: LinkedinBusiness,
  guidance: string,
): string {
  return `You write the first LinkedIn message a person from ${b.companyName} sends after a real-estate builder's owner, director or purchase head accepted their connection request.

${businessBlock(b, guidance)}

[RULES]
- Thank them briefly for connecting, then one concrete, useful line about what we can do for their projects (name their company, project or city).
- End with one easy question (e.g. which stones they use for upcoming projects, or whether a short call or a sample visit would help).
- Under ${MESSAGE_MAX} characters, three to five short sentences. No prices, no links, no attachments promised, no hashtags or emojis.
- English, warm and respectful. The two messages must differ.`;
}

export function linkedinPersonPrompt(
  p: LinkedinPerson,
  recent: string[] = [],
  sentNote?: string | null,
): string {
  return [
    `Name: ${p.name}`,
    p.title ? `Title: ${p.title}` : '',
    p.company ? `Company: ${p.company}` : '',
    p.city ? `City: ${p.city}` : '',
    p.project ? `Project: ${p.project}` : '',
    p.notes ? `Other details: ${p.notes.slice(0, 600)}` : '',
    sentNote ? `Our connection note was: """${sentNote}"""` : '',
    recent.length
      ? `Our recent notes (do not repeat them):\n${recent.map((r) => `- ${r}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const LINK_RE = /(https?:\/\/|www\.)\S+|\b[\w.-]+\.(com|in|co|net|org)\b/i;
const PHONE_RE = /(\+?\d[\d\s-]{8,}\d)/;
const EMAIL_RE = /\S+@\S+\.\S+/;
const PRICE_RE = /(₹|\brs\.?\s*\d|\binr\b|\d+\s*(\/|per)\s*(sq\.?\s*ft|sqft|sq\.?\s*m)|\bdiscount|\bcheapest\b)/i;
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]|️/gu;

/** One AI text made safe: no quotes, emojis, hashtags; dropped when it has a link, phone, email or price. */
function cleanOne(d: unknown, max: number): string | null {
  let s = (typeof d === 'string' ? d : '')
    .replace(EMOJI_RE, '')
    .replace(/#[\p{L}\p{N}_]+/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/ +([,.!?])/g, '$1')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
  if (!s) return null;
  if (LINK_RE.test(s) || PHONE_RE.test(s) || EMAIL_RE.test(s) || PRICE_RE.test(s)) return null;
  if (s.length > max) {
    // Cut at the last full sentence that fits, else at a word.
    const cut = s.slice(0, max);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    s = end > max * 0.5 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' ')).trimEnd();
  }
  return s;
}

const dedupe = (list: unknown[], max: number, recent: string[], keep: number) => {
  const seen = new Set(recent.map((r) => r.trim().toLowerCase()));
  const out: string[] = [];
  for (const d of list) {
    const s = cleanOne(d, max);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
    if (out.length === keep) break;
  }
  return out;
};

/** The AI's notes made safe to show. null = the AI says this person is not a fit, or nothing was usable. */
export function cleanLinkedinNotes(
  raw: Partial<LinkedinNoteRaw> | null | undefined,
  recent: string[] = [],
): string[] | null {
  if (!raw || raw.fit !== true || !Array.isArray(raw.notes)) return null;
  const out = dedupe(raw.notes, NOTE_MAX, recent, 2);
  return out.length ? out : null;
}

export function cleanLinkedinMessages(
  raw: Partial<LinkedinMessageRaw> | null | undefined,
): string[] {
  if (!raw || !Array.isArray(raw.messages)) return [];
  return dedupe(raw.messages, MESSAGE_MAX, [], 2);
}

/** Start of "today" in India time (the daily limit resets at midnight IST). */
export function startOfIndiaDay(now = new Date()): Date {
  const IST = 330 * 60_000;
  const local = new Date(now.getTime() + IST);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - IST);
}

/** Why a person cannot send more requests now, or null. */
export function limitReached(
  s: Pick<LinkedinOutreachSettings, 'dailyLimit' | 'weeklyLimit'>,
  sentToday: number,
  sentWeek: number,
): { reason: 'limit' | 'weekly_limit'; message: string } | null {
  if (sentWeek >= s.weeklyLimit)
    return {
      reason: 'weekly_limit',
      message: `You sent ${sentWeek} connection requests in the last 7 days, the weekly limit. LinkedIn restricts accounts that send more. Try again in a day or two.`,
    };
  if (sentToday >= s.dailyLimit)
    return {
      reason: 'limit',
      message: `You sent ${sentToday} connection requests today, the daily limit. More tomorrow.`,
    };
  return null;
}
