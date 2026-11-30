/**
 * G12.1: the AI crawlers a site names in robots.txt, by job (robots.txt tokens the operators
 * publish, checked November 2026).
 * - Search bots build the index an AI engine cites from: blocking them drops the site from those
 *   answers, so they are always let in.
 * - User fetchers open one page because a person asked an assistant about it (always let in).
 * - Training bots collect pages that may train future models: the owner's choice.
 * Google's AI Overviews and AI Mode come from Googlebot, and Copilot from Bingbot: both stay in
 * under `User-agent: *`.
 */
export const AI_SEARCH_BOTS = [
  'OAI-SearchBot', // ChatGPT search
  'Claude-SearchBot', // Claude
  'PerplexityBot', // Perplexity
  'Applebot', // Siri, Spotlight, Safari
  'Amzn-SearchBot', // Alexa
  'DuckAssistBot', // DuckDuckGo AI answers
  'MistralAI-Index', // Mistral
  'meta-webindexer', // Meta AI
  'YouBot', // You.com
] as const;

export const AI_USER_FETCHERS = ['ChatGPT-User', 'Claude-User', 'Perplexity-User', 'MistralAI-User', 'meta-externalfetcher', 'Amzn-User'] as const;

export const AI_TRAINING_BOTS = [
  'GPTBot',
  'ClaudeBot',
  'Google-Extended', // Gemini training and grounding (not Google Search)
  'Applebot-Extended',
  'meta-externalagent',
  'CCBot',
  'MistralAI-Training',
  'Amazonbot',
] as const;

export type AiTraining = 'allow' | 'block';

/** robots.txt with the AI crawlers named: answer engines in, training by the owner's choice. */
export function aiRobots(opts: { sitemap: string; training: AiTraining; llms?: string | null; disallow?: string[] }): string {
  const disallow = (opts.disallow ?? []).map((p) => `Disallow: ${p}`);
  const group = (note: string, agents: readonly string[], rules: string[]) => [`# ${note}`, ...agents.map((a) => `User-agent: ${a}`), ...rules, ''].join('\n');
  return [
    ['User-agent: *', 'Allow: /', ...disallow, ''].join('\n'),
    group('AI answer engines: may read and cite this site.', [...AI_SEARCH_BOTS, ...AI_USER_FETCHERS], ['Allow: /', ...disallow]),
    opts.training === 'block'
      ? group('AI model training: not allowed.', AI_TRAINING_BOTS, ['Disallow: /'])
      : group('AI model training: allowed.', AI_TRAINING_BOTS, ['Allow: /', ...disallow]),
    `Sitemap: ${opts.sitemap}`,
    ...(opts.llms ? [`# A guide for AI engines: ${opts.llms}`] : []),
    '',
  ].join('\n');
}
