/**
 * G12: being found in AI answers (AEO / GEO / LLMO). Pure helpers: the site's llms.txt (a short
 * Markdown guide for AI engines) and which AI answer engine a visit came from. The AI crawler
 * lists and robots.txt rules are in the web app (frontend/src/lib/ai-crawlers.ts).
 */

export type AiTraining = 'allow' | 'block';

export interface LlmsInput {
  name: string;
  summary: string | null;
  origin: string;
  facts: { label: string; value: string }[];
  pages: { title: string; url: string; description?: string | null }[];
  products: {
    name: string;
    price?: string | null;
    description?: string | null;
  }[];
  posts: { title: string; url: string; excerpt?: string | null }[];
  areas: { title: string; url: string }[];
}

/** One line of Markdown text: no line breaks, no stray brackets, at most `max` characters. */
export function mdLine(value: string | null | undefined, max = 200): string {
  const s = (value ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : s;
}

/** The site's llms.txt (llmstxt.org): what the business is, its key facts, and its main pages. */
export function llmsTxt(input: LlmsInput): string {
  const link = (title: string, url: string, note?: string | null) =>
    `- [${mdLine(title, 120)}](${url})${note && mdLine(note) ? `: ${mdLine(note)}` : ''}`;
  const out: string[] = [`# ${mdLine(input.name, 120)}`, ''];
  if (input.summary && mdLine(input.summary))
    out.push(`> ${mdLine(input.summary, 400)}`, '');
  const facts = input.facts.filter((f) => mdLine(f.value));
  if (facts.length) {
    out.push(...facts.map((f) => `- ${f.label}: ${mdLine(f.value, 300)}`), '');
  }
  if (input.pages.length)
    out.push(
      '## Pages',
      '',
      ...input.pages.map((p) => link(p.title, p.url, p.description)),
      '',
    );
  if (input.products.length)
    out.push(
      '## Products',
      '',
      ...input.products.map(
        (p) =>
          `- ${mdLine(p.name, 120)}${p.price ? ` (${mdLine(p.price, 60)})` : ''}${
            p.description && mdLine(p.description)
              ? `: ${mdLine(p.description)}`
              : ''
          }`,
      ),
      '',
    );
  if (input.posts.length)
    out.push(
      '## Articles',
      '',
      ...input.posts.map((p) => link(p.title, p.url, p.excerpt)),
      '',
    );
  if (input.areas.length)
    out.push(
      '## Optional',
      '',
      ...input.areas.map((a) => link(a.title, a.url)),
      '',
    );
  return out.join('\n');
}

// ---------------------------------------------------------------- visits from AI answers (G12.3)

export const AI_ENGINES = [
  'chatgpt',
  'perplexity',
  'gemini',
  'copilot',
  'claude',
  'meta_ai',
  'grok',
  'deepseek',
  'other_ai',
] as const;
export type AiEngine = (typeof AI_ENGINES)[number];

const ENGINE_HOSTS: [RegExp, AiEngine][] = [
  [/(^|\.)(chatgpt\.com|chat\.openai\.com|openai\.com)$/, 'chatgpt'],
  [/(^|\.)perplexity\.ai$/, 'perplexity'],
  [
    /(^|\.)(gemini\.google\.com|bard\.google\.com|aistudio\.google\.com)$/,
    'gemini',
  ],
  [/(^|\.)(copilot\.microsoft\.com|copilot\.cloud\.microsoft)$/, 'copilot'],
  [/(^|\.)claude\.ai$/, 'claude'],
  [/(^|\.)meta\.ai$/, 'meta_ai'],
  [/(^|\.)(grok\.com|x\.ai)$/, 'grok'],
  [/(^|\.)chat\.deepseek\.com$/, 'deepseek'],
  [
    /(^|\.)(you\.com|phind\.com|mistral\.ai|chat\.mistral\.ai|poe\.com|kagi\.com)$/,
    'other_ai',
  ],
];

const UTM_ENGINES: [RegExp, AiEngine][] = [
  [/chatgpt|openai/, 'chatgpt'],
  [/perplexity/, 'perplexity'],
  [/gemini|bard/, 'gemini'],
  [/copilot/, 'copilot'],
  [/claude|anthropic/, 'claude'],
  [/meta\.?ai/, 'meta_ai'],
  [/grok/, 'grok'],
  [/deepseek/, 'deepseek'],
];

/**
 * The AI answer engine a visit came from: the page that linked here (referrer) or the
 * utm_source the engine adds (ChatGPT adds utm_source=chatgpt.com). Null for anything else.
 */
export function aiEngineOf(
  referrer: string | null | undefined,
  utmSource?: string | null,
): AiEngine | null {
  const utm = (utmSource ?? '').toLowerCase().trim();
  if (utm)
    for (const [re, engine] of UTM_ENGINES) if (re.test(utm)) return engine;
  if (!referrer) return null;
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [re, engine] of ENGINE_HOSTS) if (re.test(host)) return engine;
  return null;
}
