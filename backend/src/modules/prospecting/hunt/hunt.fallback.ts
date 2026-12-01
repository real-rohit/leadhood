import type { AgentEvent, AgentRunResult, HuntBrief } from './hunt.agent.js';
import { describeCall } from './hunt.agent.js';
import type { HuntToolbox } from './hunt.tools.js';

/**
 * The hunt without an AI model (no Claude or Gemini key): a fixed plan over the same Scrapingdog
 * tools, so a hunt still finds, checks and scores companies on a Scrapingdog key alone.
 * Maps → one Google search + AI Mode check for all companies → for the best few: website, jobs,
 * news, company profile, decision makers, reviews when the rating is weak, decision makers for the top 3.
 */

/** Words that are filters rather than the kind of business, dropped to make the Maps query. */
const SIGNAL_WORDS =
  /\b(hiring|recruiting|that|which|who|with|recently|raised|raising|funding|funded|opened|opening|new|weak|low|bad|poor|missing|without|no)\b.*$/i;

/** "D2C skincare brands in Jaipur hiring marketers" → Maps: "D2C skincare brands in Jaipur". */
export function mapsQueryOf(hunt: string): string {
  const cut = hunt.replace(SIGNAL_WORDS, '').trim();
  return cut.length >= 6 ? cut : hunt;
}

/** The words a buyer types: "best D2C skincare brands in Jaipur". */
export function buyerQueryOf(hunt: string): string {
  return `best ${mapsQueryOf(hunt)}`.replace(/\s+/g, ' ').trim();
}

/** Role words the hunt asks about ("hiring marketers" → "marketing"). */
export function roleHintOf(hunt: string): string {
  const m = hunt.match(/hiring\s+([a-z ]+?)(?:\s+(?:in|at|for|and|with)\b|$)/i);
  if (!m) return '';
  return m[1].replace(/\b(marketers?|marketing)\b/i, 'marketing').replace(/\b(sales ?people|salespeople|sellers)\b/i, 'sales').trim();
}

export async function runFixedPlan(args: {
  toolbox: HuntToolbox;
  brief: HuntBrief;
  onEvent: (e: AgentEvent) => Promise<void>;
  shouldStop?: () => Promise<boolean>;
  /** Companies that get the deep checks. */
  deep?: number;
}): Promise<AgentRunResult> {
  const { toolbox, brief, onEvent } = args;
  const deep = args.deep ?? 8;
  let turns = 0;

  const call = async (tool: string, input: Record<string, unknown>) => {
    if (toolbox.credits >= brief.creditBudget) return null;
    if (args.shouldStop && (await args.shouldStop())) throw new Paused();
    turns++;
    await onEvent({ kind: 'tool', tool, text: describeCall(tool, input), data: input });
    const out = await toolbox.run(tool, input);
    await onEvent({ kind: 'tool_result', tool, text: out.summary, isError: !!out.isError });
    return out.isError ? null : (out.result as any);
  };

  try {
    await onEvent({ kind: 'thought', text: 'No AI model is set up, so Leadhood runs its fixed hunt plan on Scrapingdog.' });
    const mapsQuery = mapsQueryOf(brief.query);
    const found = await call('google_maps_search', { query: mapsQuery, page: 0 });
    let companies: Array<{ company_id: string; name: string; website: string | null; rating: number | null }> = found?.companies ?? [];
    if (companies.length < Math.min(10, brief.maxCompanies)) {
      const more = await call('google_maps_search', { query: mapsQuery, page: 20 });
      companies = [...companies, ...(more?.companies ?? [])];
    }
    if (!companies.length) return { summary: `Google Maps found no businesses for "${mapsQuery}".`, turns, stopReason: 'end_turn' };

    const ids = companies.map((c) => c.company_id).slice(0, 20);
    const buyer = buyerQueryOf(brief.query);
    await onEvent({ kind: 'thought', text: `Checking who buyers can find for "${buyer}" on Google and in Google AI Mode.` });
    const serp = await call('google_search', { query: buyer, company_ids: ids });
    if (serp?.ai_overview_available) await call('google_ai_overview', { query: buyer, company_ids: ids });
    await call('google_ai_mode', { query: buyer, company_ids: ids });

    // Deep checks: companies with a website first, then the weaker-rated ones (more pain).
    const ranked = [...companies].sort((a, b) => Number(!!b.website) - Number(!!a.website) || (a.rating ?? 5) - (b.rating ?? 5)).slice(0, deep);
    const role = roleHintOf(brief.query);
    await onEvent({ kind: 'thought', text: `Looking closer at ${ranked.length} companies: website, hiring, news and LinkedIn.` });
    for (const c of ranked) {
      if (c.website) await call('scrape_website', { company_id: c.company_id, render_js: false });
      await call('google_jobs', { company_id: c.company_id, role_hint: role });
      await call('google_news', { company_id: c.company_id });
      await call('company_profile', { company_id: c.company_id });
      if (c.rating != null && c.rating < 4) await call('google_maps_reviews', { company_id: c.company_id });
    }
    for (const c of ranked.slice(0, 3)) await call('find_decision_makers', { company_id: c.company_id, roles: '' });

    const spent = toolbox.credits >= brief.creditBudget ? ' The credit budget was reached.' : '';
    return {
      summary: `Fixed plan: ${companies.length} companies from Google Maps, ${ranked.length} checked in depth.${spent}`,
      turns,
      stopReason: 'finish',
    };
  } catch (err) {
    if (err instanceof Paused) return { summary: 'Hunt paused.', turns, stopReason: 'paused' };
    throw err;
  }
}

class Paused extends Error {}

/** A first line that cites one signal, written from its type and text (no AI). */
export function templateOpener(signal: { type: string; text: string }, company: string, seller: string | null): string {
  const t = signal.text.replace(/\s+/g, ' ').trim();
  const offer = seller ? ` That is exactly where ${seller.split(/[—(]/)[0].trim()} helps.` : '';
  switch (signal.type) {
    case 'hiring':
      return `Saw that ${company} is ${t.replace(/^Hiring:/i, 'hiring for').trim()}; growing teams often want results before the new hire is fully up to speed.${offer}`;
    case 'funding':
      return `Congratulations on the news: ${t.replace(/\s*\([^)]*\)\s*$/, '')}. New funding usually means new growth targets.${offer}`;
    case 'expansion':
      return `Saw the news: ${t.replace(/\s*\([^)]*\)\s*$/, '')}. Expansions like this usually need more people finding you.${offer}`;
    case 'weak_website':
      return `I looked at ${company}'s website and noticed a few quick wins (${t.replace(/^Website audit:\s*/i, '')}).${offer}`;
    case 'no_website':
      return `${company} has a strong Google Maps listing but no website linked to it, which loses buyers who search before they call.${offer}`;
    case 'not_in_ai_answers':
      return `When buyers ask Google's AI for businesses like ${company}, it does not name you yet.${offer}`;
    case 'not_in_search':
      return `${company} does not show up yet when buyers search for businesses like yours on Google.${offer}`;
    case 'reviews_pain':
      return `A few recent Google reviews of ${company} mention the same problem; it is usually quick to fix.${offer}`;
    case 'low_rating':
      return `${company}'s Google rating (${t.replace(/^Google rating\s*/i, '')}) is lower than it deserves to be.${offer}`;
    default:
      return `Came across ${company}: ${t}.${offer}`;
  }
}
