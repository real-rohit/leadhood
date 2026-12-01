/**
 * G12.5: is the business's own website (WordPress, Shopify, any site) ready for AI answers?
 * Pure helpers: what robots.txt lets each AI crawler do, whether a firewall turns AI crawlers
 * away, and the readiness verdict with what to fix.
 */

/** The crawlers that decide whether a site can appear in AI answers (robots.txt tokens). */
export const AI_ANSWER_BOTS = [
  { agent: 'Googlebot', engine: 'Google (AI Overviews, AI Mode, Gemini)' },
  {
    agent: 'Bingbot',
    engine: 'Bing and Copilot (also used by ChatGPT search)',
  },
  { agent: 'OAI-SearchBot', engine: 'ChatGPT search' },
  { agent: 'Claude-SearchBot', engine: 'Claude' },
  { agent: 'PerplexityBot', engine: 'Perplexity' },
  { agent: 'Applebot', engine: 'Siri and Apple' },
] as const;

/** Crawlers that collect pages to train AI models (blocking them is a choice, not a problem). */
export const AI_TRAINING_BOTS = [
  'GPTBot',
  'ClaudeBot',
  'Google-Extended',
] as const;

/** What a crawler's request looks like, to see whether a firewall lets it in. */
export const AI_BOT_USER_AGENTS: Record<string, string> = {
  'OAI-SearchBot':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36; compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot',
  PerplexityBot:
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  'Claude-SearchBot':
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)',
};

interface Group {
  agents: string[];
  rules: { allow: boolean; path: string }[];
}

function groups(text: string | null): Group[] {
  const out: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of (text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [] };
        out.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'disallow') {
      // "Disallow:" with nothing after it allows everything.
      if (value) current.rules.push({ allow: false, path: value });
    } else if (key === 'allow' && value)
      current.rules.push({ allow: true, path: value });
  }
  return out;
}

const pathMatches = (rule: string, path: string) =>
  new RegExp(
    '^' +
      rule
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\\\$$/, '$'),
  ).test(path);

/**
 * Whether robots.txt lets this crawler fetch the path (RFC 9309): the crawler follows the
 * group naming it (all such groups together), else the `*` group; the longest matching rule
 * wins and Allow wins a tie. No robots.txt, or no group for it, allows everything.
 */
export function robotsAllows(
  text: string | null,
  agent: string,
  path = '/',
): boolean {
  const all = groups(text);
  const token = agent.toLowerCase();
  const own = all.filter((g) => g.agents.includes(token));
  const chosen = own.length ? own : all.filter((g) => g.agents.includes('*'));
  let best: { allow: boolean; path: string } | null = null;
  for (const g of chosen)
    for (const r of g.rules) {
      if (!pathMatches(r.path, path)) continue;
      if (
        !best ||
        r.path.length > best.path.length ||
        (r.path.length === best.path.length && r.allow)
      )
        best = r;
    }
  return best ? best.allow : true;
}

/**
 * A firewall turned the crawler away: the page opens normally but not for the AI crawler
 * (403/401/429/503, or a "checking your browser" challenge page instead).
 */
export function firewallBlocked(
  normal: { status: number },
  asBot: { status: number; body: string | null } | null,
): boolean {
  if (!asBot) return false;
  if (normal.status >= 400) return false;
  if ([401, 403, 429, 503].includes(asBot.status)) return true;
  return /cf-chl|challenge-platform|just a moment\.\.\.|attention required|access denied/i.test(
    (asBot.body ?? '').slice(0, 20000),
  );
}

export interface AiReadiness {
  checkedAt: string;
  /** robots.txt for the AI answer crawlers (blocked ones keep the site out of those answers). */
  bots: { agent: string; engine: string; allowed: boolean }[];
  /** robots.txt for training crawlers (information only). */
  training: { agent: string; allowed: boolean }[];
  /** Crawlers a firewall turns away (Cloudflare "Block AI bots", bot protection). */
  firewall: { agent: string; status: number; blocked: boolean }[];
  llmsTxt: boolean;
  schema: { business: boolean; faq: number; article: number };
  /** What to fix, most important first. */
  fixes: AiFix[];
  /** 0–100. */
  score: number;
  /** A ready llms.txt for the site, when it has none. */
  llms: string | null;
}

export type AiFix =
  | 'robots_blocks_search'
  | 'firewall_blocks'
  | 'no_llms_txt'
  | 'no_business_schema'
  | 'no_faq_schema'
  | 'no_article_schema';

const FIX_WEIGHT: Record<AiFix, number> = {
  robots_blocks_search: 40,
  firewall_blocks: 30,
  no_business_schema: 10,
  no_llms_txt: 8,
  no_faq_schema: 7,
  no_article_schema: 5,
};

/** The verdict from what the crawl found. */
export function aiReadiness(input: {
  robotsText: string | null;
  firewall: { agent: string; status: number; blocked: boolean }[];
  llmsTxt: boolean;
  schemaTypes: string[][];
  llms: string | null;
  now?: Date;
}): AiReadiness {
  const bots = AI_ANSWER_BOTS.map((b) => ({
    agent: b.agent,
    engine: b.engine,
    allowed: robotsAllows(input.robotsText, b.agent),
  }));
  const training = AI_TRAINING_BOTS.map((agent) => ({
    agent,
    allowed: robotsAllows(input.robotsText, agent),
  }));
  const types = input.schemaTypes.map((t) => t.map((x) => x.toLowerCase()));
  const has = (pred: (t: string) => boolean) =>
    types.filter((t) => t.some(pred)).length;
  const schema = {
    business:
      has((t) =>
        /organization|localbusiness|store|corporation|homeandconstructionbusiness/.test(
          t,
        ),
      ) > 0,
    faq: has((t) => t === 'faqpage'),
    article: has((t) => /^(article|blogposting|newsarticle)$/.test(t)),
  };
  const fixes: AiFix[] = [];
  if (bots.some((b) => !b.allowed)) fixes.push('robots_blocks_search');
  if (input.firewall.some((f) => f.blocked)) fixes.push('firewall_blocks');
  if (!schema.business) fixes.push('no_business_schema');
  if (!input.llmsTxt) fixes.push('no_llms_txt');
  if (!schema.faq) fixes.push('no_faq_schema');
  if (!schema.article) fixes.push('no_article_schema');
  const score = Math.max(0, 100 - fixes.reduce((n, f) => n + FIX_WEIGHT[f], 0));
  return {
    checkedAt: (input.now ?? new Date()).toISOString(),
    bots,
    training,
    firewall: input.firewall,
    llmsTxt: input.llmsTxt,
    schema,
    fixes,
    score,
    llms: input.llmsTxt ? null : input.llms,
  };
}
