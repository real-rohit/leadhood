/**
 * Episodes and background thinking over MCP (chat brain v3 P7): the morning next-best-action list, a
 * lead's past conversations (episodes), what was prepared while the customer was away, "customers like
 * you", the settings and the episode builder (estimate first, then build). Same rules as the REST API
 * (modules/episodes). Dispatched by McpEpisodesExecutor. Nothing here sends a message to a customer.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const N = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'integer', description, ...extra });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const LEAD = { leadId: S('Lead id', { format: 'uuid' }) };
const BUILD_ARGS = {
  since: S('Only chats with a message on or after this ISO date (default: 30 days back)'),
  until: S('Only chats whose last message is on or before this ISO date (optional)'),
  maxEpisodes: N('Most episodes to build, 1 to 500 (default 50)', { minimum: 1, maximum: 500 }),
};

export const MCP_EPISODES_TOOLS: McpToolDef[] = [
  {
    name: 'get_morning_list',
    scope: 'leads.read',
    description:
      "Today's next-best-action list: open leads to nudge, each with real reasons and the record behind each (follow-up due, promise due, proforma validity ending, a newly listed product matching what they wanted, the follow-up time prepared while they were quiet) and the prepared next move. Shows only leads the caller may see (agent: own leads, manager: team). It never sends anything.",
    inputSchema: obj({
      date: S('Day as YYYY-MM-DD (default: today in the business time zone)'),
      status: S('open (default) or all', { enum: ['open', 'all'] }),
      assignedTo: S('Only leads of this member (user id, optional)', { format: 'uuid' }),
    }),
    annotations: READ,
  },
  {
    name: 'mark_morning_action',
    scope: 'leads.write',
    description: 'Mark one entry of the morning list done or dismissed (or open again). Show the user which lead first.',
    inputSchema: obj({ id: S('Morning list entry id', { format: 'uuid' }), status: S('New status', { enum: ['open', 'done', 'dismissed'] }) }, ['id', 'status']),
    annotations: WRITE,
  },
  {
    name: 'rebuild_morning_list',
    scope: 'ai.write',
    description: "Owner / admin: build today's morning list again now from the current follow-ups, promises, proformas, products and prepared follow-up times (no AI cost). Entries already marked done keep their status.",
    inputSchema: obj({}),
    annotations: WRITE,
  },
  {
    name: 'get_lead_episodes',
    scope: 'leads.read',
    description:
      "A lead's past conversation stretches (episodes), newest first: when, how it ended (won, lost, visit, no response, went quiet), situation (customer type, product family, city, use, budget band, job size; with where each came from), objections, what the seller did in order, who handled it (AI / team / both), what the buyer chose, a quality grade and a short summary.",
    inputSchema: obj({ ...LEAD, limit: N('How many, 1 to 100 (default 20)', { minimum: 1, maximum: 100 }) }, ['leadId']),
    annotations: READ,
  },
  {
    name: 'get_quiet_prep',
    scope: 'leads.read',
    description:
      'What was prepared for a lead while the customer was away: the three questions they will most likely ask next with answers that cite real records (or marked for the team when no record answers), the best next move, the best follow-up time, "customers like you", and whether it is stale (a newer message arrived) or expired.',
    inputSchema: obj(LEAD, ['leadId']),
    annotations: READ,
  },
  {
    name: 'refresh_quiet_prep',
    scope: 'leads.write',
    description: 'Prepare again now for one lead (one small AI call, about $0.003). It prepares only; it never sends anything. Tell the user it costs a little first.',
    inputSchema: obj(LEAD, ['leadId']),
    annotations: WRITE,
  },
  {
    name: 'find_customers_like_you',
    scope: 'leads.read',
    description:
      'Won buyers like this lead (same city, use, budget band, customer type) and what they chose. Says nothing (enough = false) below the minimum sample; lists any match field it had to drop. Use only the returned wording with customers, never round it up.',
    inputSchema: obj(LEAD, ['leadId']),
    annotations: READ,
  },
  {
    name: 'get_episode_settings',
    scope: 'ai.read',
    description:
      'Episodes and background thinking settings and totals: module on / off, nightly builder (on, hour, nightly cap), quiet-chat preparation (on, quiet minutes, expiry hours), morning list (on, hour), minimum sample for "customers like you", episodes by outcome, last 30 days built and cost.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_episode_settings',
    scope: 'ai.write',
    description: 'Owner / admin: change episode settings. Only the keys given change. Show the user the old and new values first and wait for yes.',
    inputSchema: obj({
      builderEnabled: B('Nightly episode builder on'),
      builderHour: N('Hour the builder runs, 0 to 23 (business time)', { minimum: 0, maximum: 23 }),
      maxEpisodesPerNight: N('Most episodes per night, 1 to 2000', { minimum: 1, maximum: 2000 }),
      quietPrepEnabled: B('Prepare while the customer is away'),
      quietMinutes: N('Minutes without a message before a chat counts as quiet, 10 to 720', { minimum: 10, maximum: 720 }),
      prepExpiryHours: N('Hours a preparation stays usable, 2 to 168', { minimum: 2, maximum: 168 }),
      morningListEnabled: B('Morning next-best-action list on'),
      morningHour: N('Hour the morning list is built, 0 to 23 (business time)', { minimum: 0, maximum: 23 }),
      minSample: N('Least won buyers before "customers like you" says anything, 3 to 100', { minimum: 3, maximum: 100 }),
    }),
    annotations: WRITE,
  },
  {
    name: 'estimate_episode_build',
    scope: 'ai.read',
    description: 'Owner / admin dry run: how many finished chat stretches would be written up as episodes for a date range, and the estimated AI cost. No AI call, nothing written.',
    inputSchema: obj(BUILD_ARGS),
    annotations: READ,
  },
  {
    name: 'run_episode_build',
    scope: 'ai.write',
    description:
      'Owner / admin: write up finished chats as episodes now (one AI call each, limited by date and count; runs in the background, see get_episode_settings for the result). Run estimate_episode_build first, show the user the cost, and start only after they say yes.',
    inputSchema: obj(BUILD_ARGS),
    annotations: WRITE,
  },
];
