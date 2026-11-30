import Anthropic from '@anthropic-ai/sdk';
import type { HuntToolbox } from './hunt.tools.js';
import { HUNT_TOOLS } from './hunt.tools.js';

/**
 * The hunt agent: Claude plans the Scrapingdog calls with tool calling (one tool per endpoint),
 * Leadhood runs each call and stores what it finds. A manual loop on the Messages API, because
 * the tools run inside this backend (they hold the Scrapingdog key, the cache and the database)
 * and every step is written to the hunt's log for the screen.
 */

export const DEFAULT_AGENT_MODEL = 'claude-opus-5-5';

export function agentModel(): string {
  return (process.env.LEADHOOD_AGENT_MODEL || '').trim() || DEFAULT_AGENT_MODEL;
}

/** The part of the SDK the loop uses, so tests can fake it. */
export interface HuntLlm {
  create(params: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.Messages.BetaMessage>;
}

/** Claude through the official SDK. The key comes only from ANTHROPIC_API_KEY. */
export function anthropicLlm(): HuntLlm {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const client = new Anthropic({
    apiKey,
    // Explicit, so an ANTHROPIC_BASE_URL meant for another tool on the machine is never used.
    baseURL: (process.env.LEADHOOD_ANTHROPIC_BASE_URL || '').trim() || 'https://api.anthropic.com',
    maxRetries: 3,
  });
  return { create: (params) => client.beta.messages.create(params) };
}

export interface HuntBrief {
  /** The plain-English hunt: "D2C skincare brands in Jaipur hiring marketers". */
  query: string;
  /** Two-letter country for Google (in, us, uk…). */
  country: string;
  maxCompanies: number;
  /** Scrapingdog credits this run may spend. */
  creditBudget: number;
  /** Who is selling what (business profile), so the agent judges fit. */
  seller: string | null;
}

export type AgentEvent =
  | { kind: 'thought'; text: string }
  | { kind: 'tool'; tool: string; text: string; data: Record<string, unknown> }
  | { kind: 'tool_result'; tool: string; text: string; isError: boolean }
  | { kind: 'done'; text: string }
  | { kind: 'error'; text: string };

export const HUNT_SYSTEM = [
  'You are Leadhood, an agent that finds businesses ready to grow for a seller: companies with gaps the seller can fix and signs they are ready to act now.',
  'You have one tool per Scrapingdog API. Each call costs Scrapingdog credits (shown in each tool description); spend them where they change the answer.',
  'Plan: 1) google_maps_search to collect companies that match the hunt (a second page or a second phrasing only if the first gave few). 2) Batch checks: one google_search and, when Google shows one, google_ai_overview right after it, or one google_ai_mode, each covering up to 20 companies, using the words a buyer of these companies would type. 3) For the 6 to 10 most promising companies: scrape_website, google_jobs, google_news, and company_profile or find_decision_makers where it helps. Use google_maps_reviews on companies whose rating looks weak. 4) If the seller has obvious competitors, competitor_reviews once or twice. 5) finish.',
  'Match the hunt literally: if it says "hiring marketers", check google_jobs for marketing roles first; if it names a city, keep to that city.',
  'Queries for google_search, google_ai_overview and google_ai_mode must be what a customer of these companies would type: 3 to 8 words, e.g. "best skincare brand in Jaipur" or "dentist near Baner Pune". Never write "these companies" or list company names in them, and never ask the AI about hiring or growth: those checks are for whether buyers can find the companies.',
  'If the signal the hunt names turns up nothing for a company (no open roles, no news), keep going: check its website, its reviews and its LinkedIn size, because those are buying signals too.',
  'Signals and scores are computed from the tool results by Leadhood; you never invent facts. Before a group of tool calls, say in one short sentence what you are checking and why. Call independent tools together in one turn.',
  'Stop and call finish when the budget is nearly spent, when you have checked the most promising companies, or when tools keep failing.',
].join('\n');

function userPrompt(b: HuntBrief): string {
  return [
    `Hunt: ${b.query}`,
    `Google country: ${b.country}`,
    `Most companies to collect: ${b.maxCompanies}`,
    `Scrapingdog credit budget for this run: ${b.creditBudget}`,
    b.seller ? `Seller: ${b.seller}` : 'Seller: not described; judge buying signals in general (growth, hiring, funding, weak online presence).',
  ].join('\n');
}

/** Tool definitions with a cache breakpoint on the last one (tools → system render first). */
function cachedTools(): Anthropic.Beta.Messages.BetaToolUnion[] {
  return HUNT_TOOLS.map((t, i) => (i === HUNT_TOOLS.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t)) as Anthropic.Beta.Messages.BetaToolUnion[];
}

export interface AgentRunResult {
  summary: string;
  turns: number;
  stopReason: string;
}

/**
 * Runs the loop until the agent calls finish, ends its turn, or hits a limit. Tool calls in one
 * turn run together; all their results go back in one user message.
 */
export async function runHuntAgent(args: {
  llm: HuntLlm;
  toolbox: HuntToolbox;
  brief: HuntBrief;
  onEvent: (e: AgentEvent) => Promise<void>;
  shouldStop?: () => Promise<boolean>;
  maxTurns?: number;
  model?: string;
}): Promise<AgentRunResult> {
  const { llm, toolbox, brief, onEvent } = args;
  const maxTurns = args.maxTurns ?? 24;
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: userPrompt(brief) }];
  const tools = cachedTools();

  for (let turn = 1; turn <= maxTurns; turn++) {
    if (args.shouldStop && (await args.shouldStop())) return { summary: 'Hunt paused.', turns: turn - 1, stopReason: 'paused' };
    const response = await llm.create({
      model: args.model ?? agentModel(),
      max_tokens: 16000,
      system: [{ type: 'text', text: HUNT_SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools,
      tool_choice: { type: 'auto' },
      output_config: { effort: 'medium' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages,
    });

    if (response.stop_reason === 'refusal') {
      await onEvent({ kind: 'error', text: 'The AI declined this hunt. Rephrase it and try again.' });
      return { summary: 'The AI declined this hunt.', turns: turn, stopReason: 'refusal' };
    }
    // Keep the whole assistant turn (thinking blocks included) for the next request.
    messages.push({ role: 'assistant', content: response.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });

    for (const b of response.content) {
      if (b.type === 'text' && b.text.trim()) await onEvent({ kind: 'thought', text: b.text.trim().slice(0, 1000) });
    }
    const uses = response.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use');
    if (response.stop_reason === 'pause_turn') continue;
    if (!uses.length) {
      const last = response.content.filter((b) => b.type === 'text').map((b: any) => b.text).join(' ').trim();
      return { summary: last.slice(0, 1000) || 'Hunt finished.', turns: turn, stopReason: response.stop_reason ?? 'end_turn' };
    }

    const finish = uses.find((u) => u.name === 'finish');
    const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = await Promise.all(
      uses.map(async (u) => {
        if (u.name === 'finish') return { type: 'tool_result' as const, tool_use_id: u.id, content: 'ok' };
        const input = (u.input ?? {}) as Record<string, unknown>;
        await onEvent({ kind: 'tool', tool: u.name, text: describeCall(u.name, input), data: input });
        if (toolbox.credits >= brief.creditBudget) {
          const text = 'Credit budget reached: call finish now.';
          await onEvent({ kind: 'tool_result', tool: u.name, text, isError: true });
          return { type: 'tool_result' as const, tool_use_id: u.id, content: JSON.stringify({ error: text }), is_error: true };
        }
        const out = await toolbox.run(u.name, input);
        await onEvent({ kind: 'tool_result', tool: u.name, text: out.summary, isError: !!out.isError });
        return {
          type: 'tool_result' as const,
          tool_use_id: u.id,
          // No live credit counter here: a replay from the cache must send the same request bytes.
          content: JSON.stringify(out.result ?? {}).slice(0, 6000),
          ...(out.isError ? { is_error: true } : {}),
        };
      }),
    );
    if (finish) {
      const summary = String((finish.input as any)?.summary || '').slice(0, 1000) || 'Hunt finished.';
      return { summary, turns: turn, stopReason: 'finish' };
    }
    if (response.stop_reason === 'max_tokens') {
      await onEvent({ kind: 'error', text: 'The AI ran out of room in one step; finishing with what was found.' });
      return { summary: 'Finished early.', turns: turn, stopReason: 'max_tokens' };
    }
    messages.push({ role: 'user', content: results });
  }
  return { summary: 'Reached the step limit; finishing with what was found.', turns: maxTurns, stopReason: 'max_turns' };
}

/** One line for the step log: what the agent asked Scrapingdog for. */
export function describeCall(tool: string, input: Record<string, unknown>): string {
  const q = typeof input.query === 'string' ? `"${input.query}"` : '';
  const n = Array.isArray(input.company_ids) ? `${input.company_ids.length} companies` : '';
  switch (tool) {
    case 'google_maps_search':
      return `Searching Google Maps for ${q}`;
    case 'google_search':
      return `Checking Google results for ${q} (${n})`;
    case 'google_ai_overview':
      return `Reading Google's AI Overview for ${q} (${n})`;
    case 'google_ai_mode':
      return `Asking Google AI Mode ${q} (${n})`;
    case 'scrape_website':
      return 'Auditing a website';
    case 'google_jobs':
      return 'Looking for open roles on Google Jobs';
    case 'google_news':
      return 'Looking for recent news';
    case 'company_profile':
      return 'Reading the LinkedIn company profile';
    case 'find_decision_makers':
      return 'Finding decision makers';
    case 'google_maps_reviews':
      return 'Reading Google reviews';
    case 'competitor_reviews':
      return `Reading a competitor's reviews: "${String(input.competitor_query || '')}"`;
    default:
      return tool;
  }
}
