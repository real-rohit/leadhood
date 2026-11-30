/**
 * IndiaMART BuyLead buying (Web Capture page, Leadhood Capture extension). IndiaMART has no API to
 * list or buy BuyLeads: the extension reads the cards on seller.indiamart.com, these tools decide and
 * count, and a bought lead reaches the CRM through the normal IndiaMART pull (QUERY_TYPE B).
 * Dispatched by McpBuyLeadExecutor (mcp-buylead.executor.ts) with the same service as the REST routes.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (description: string) => ({
  type: 'array',
  description,
  items: { type: 'string' },
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const CARD = obj(
  {
    key: S(
      'Stable key for the card (the extension builds it from the card text)',
    ),
    title: S('Product the buyer wants'),
    category: S('IndiaMART category'),
    city: S('City'),
    state: S('State'),
    postedAgo: S('"3 hrs ago", "Yesterday"…'),
    details: {
      type: 'object',
      description:
        'Label → value: Quantity, Order Value, Buyer Filled Details…',
      additionalProperties: { type: 'string' },
    },
    memberSince: S('"Member since 9+ years"'),
    gstVerified: B('Buyer is GST verified'),
    buys: S('What the buyer usually buys'),
    engagement: S('"Requirements: 30 | Calls: 22 | Replies: 5"'),
    catalogView: B('IndiaMART says "This might just be a catalog view"'),
    available: A('Mobile / Email / WhatsApp available'),
  },
  ['key', 'title'],
);

export const MCP_BUYLEAD_TOOLS: McpToolDef[] = [
  tool(
    'get_buylead_settings',
    'leads.read',
    'IndiaMART BuyLead buying settings and autopilot state: level (watch = marks only, approve = a person approves each pick, auto = the extension buys picks by itself), enabled, mode (approve = a person presses Buy; auto = the extension buys every AI pick), buying hours (hoursOn / hoursStart / hoursEnd, India time), scheduled sessions (scheduleOn / scheduleEveryMin), pause state (autopilot.paused, pauseReason), dailyLimit, rules (what to buy, in plain words, for the AI), states / excludeStates, includeWords / excludeWords, minOrderValue (₹), gstOnly, skipCatalogViews, maxAgeHours, and usedToday / leftToday.',
    obj({}),
    READ,
  ),
  tool(
    'update_buylead_settings',
    'leads.write',
    'Change IndiaMART BuyLead buying settings; only the fields you send change. Owner or admin only. Each BuyLead bought costs a paid IndiaMART credit: confirm mode=auto and a higher dailyLimit with the user first.',
    obj({
      enabled: B('Allow buying (default off)'),
      mode: S('approve | auto', { enum: ['approve', 'auto'] }),
      level: S(
        'Autopilot level: watch (mark buy/skip only, buys nothing), approve (a person approves picks), auto (buys picks by itself within the limit and hours). Sets enabled and mode together.',
        { enum: ['watch', 'approve', 'auto'] },
      ),
      hoursOn: B('Buy only inside the hours below (India time)'),
      hoursStart: N('First hour of buying, 0-23 (India time, default 9)'),
      hoursEnd: N('Hour buying stops, 1-24 (India time, default 19)'),
      scheduleOn: B(
        'The extension keeps a BuyLeads tab and refreshes it by itself inside the hours',
      ),
      scheduleEveryMin: N('Minutes between refreshes, 5-240 (default 15)'),
      creditPrice: N(
        'What one IndiaMART credit costs in rupees (0 = not set); ROI uses it',
      ),
      weeklyCreditBudget: N(
        'Credits to spend per India week (0 = off); spread over the days left, never above dailyLimit',
      ),
      afterBuyCallTask: B(
        'After a BuyLead is bought and matched to its lead, make a "Call buyer now" task for the lead owner',
      ),
      afterBuyCallMinutes: N(
        'Minutes until that task is due, 1-240 (default 5)',
      ),
      afterBuyFillLead: B(
        'Fill the lead from the BuyLead card (requirement, quantity, order value) and add a note with the details',
      ),
      afterBuySuggestOpener: B(
        'Write a suggested first message on the lead and the task. Leadhood never sends it; the agent does.',
      ),
      selfTune: B(
        'Level 3: Leadhood applies small, well-supported rule changes itself (with Undo). Only runs at level auto.',
      ),
      dailyLimit: N('BuyLeads bought per day, whole team (0-500, default 25)'),
      rules: S(
        'What to buy, in plain words, for the AI (e.g. "only Italian marble and granite slabs, order above ₹50,000, no tiles")',
      ),
      states: A('Only these states (empty = any)'),
      excludeStates: A('Never these states'),
      includeWords: A(
        'The product must contain one of these words (empty = any)',
      ),
      excludeWords: A('Skip products with these words'),
      minOrderValue: N(
        'Skip when the order value is known and below this (₹, 0 = off)',
      ),
      gstOnly: B('Only GST-verified buyers'),
      skipCatalogViews: B(
        'Skip cards IndiaMART marks "might just be a catalog view" (default true)',
      ),
      maxAgeHours: N(
        'Skip leads posted longer ago (hours, 0 = off, default 48)',
      ),
    }),
    WRITE,
  ),
  tool(
    'evaluate_buyleads',
    'leads.write',
    "Buy or skip, with a one-line reason, for IndiaMART BuyLead cards (max 30): the owner's filters first, then the AI with the business's products and the owner's rules. A card checked before keeps its saved verdict. Does not buy anything. Also returns enabled, mode, leftToday and aiError.",
    obj(
      {
        cards: {
          type: 'array',
          description: 'BuyLead cards as read from seller.indiamart.com/bltxn',
          items: CARD,
        },
      },
      ['cards'],
    ),
    WRITE,
  ),
  tool(
    'reserve_buylead_purchase',
    'leads.write',
    "Used by the Leadhood Capture extension right before it clicks \"Contact Buyer Now\": checks buying is on, the mode, the verdict and today's limit, and holds one of today's credits. Without approvalToken only picks a person approved in Leadhood (approve_buylead_picks / the web page) or, at the Automatic level inside the hours, the AI's own picks can be bought. approvalToken is issued only to the extension when a person presses Buy in its confirm window; an AI cannot get one. Then call record_buylead_purchase.",
    obj(
      {
        key: S('Card key from evaluate_buyleads'),
        approvalToken: S(
          'Buy press token from the Leadhood Capture confirm window (extension only)',
        ),
      },
      ['key'],
    ),
    WRITE,
  ),
  tool(
    'record_buylead_purchase',
    'leads.write',
    'Used by the Leadhood Capture extension after the click: bought=true, or bought=false with what IndiaMART showed (frees the held credit). The bought lead reaches Leadhood through the IndiaMART pull and is then tagged "BuyLead: AI bought" with the reason as a note.',
    obj(
      {
        key: S('Card key'),
        bought: B('The BuyLead was bought'),
        message: S('What IndiaMART showed when it did not work'),
      },
      ['key', 'bought'],
    ),
    WRITE,
  ),
  tool(
    'list_buylead_decisions',
    'leads.read',
    'Log of IndiaMART BuyLead cards checked: verdict, reason, who decided (filter / ai), status (decided / buying / bought / failed), who bought, and the Leadhood lead once the pull brings it in. summary has checked / picked / bought / failed / inCrm for the same filters.',
    obj({
      period: S('today | 7d | 30d | all (default 7d)', {
        enum: ['today', '7d', '30d', 'all'],
      }),
      verdict: S('buy | skip', { enum: ['buy', 'skip'] }),
      status: S('decided | buying | bought | failed', {
        enum: ['decided', 'buying', 'bought', 'failed'],
      }),
      search: S('Product, city or state'),
      page: N('Page'),
      limit: N('Page size (max 100)'),
    }),
    READ,
  ),
  tool(
    'list_buylead_queue',
    'leads.read',
    'BuyLead picks the AI chose that wait for a person to approve (waiting) and approved picks the extension has not bought yet (approved), with title, place, order value, quantity and the AI reason. Picks older than 48 hours drop out.',
    obj({}),
    READ,
  ),
  tool(
    'approve_buylead_picks',
    'leads.write',
    'Approve BuyLead picks (keys from list_buylead_queue, or all=true for every waiting pick), or decline them with decline=true. An approved pick is bought by the Leadhood Capture extension the next time it is on the IndiaMART BuyLeads page; each one costs a paid credit, so show the picks to the user first and approve only what they confirm.',
    obj({
      keys: A('Card keys to approve or decline'),
      all: B('Every pick waiting for approval'),
      decline: B('Decline instead of approve (the pick becomes a skip)'),
    }),
    WRITE,
  ),
  tool(
    'propose_buylead_autopilot',
    'leads.read',
    "Suggest the BuyLead buying setup from the business: plain-words rules, structured filters (states, product words, minimum order value, age), daily limit and buying hours. Pass rules to compile the owner's own words into filters. Nothing is saved: show the proposal, then save what the user accepts with update_buylead_settings. Owner or admin only.",
    obj({
      rules: S(
        "The owner's own words about what to buy (optional; leave out to start from the business)",
      ),
    }),
    READ,
  ),
  tool(
    'pause_buylead_autopilot',
    'leads.write',
    'Pause BuyLead buying now (kill switch). Give minutes to pause for a while, or leave it out to pause until someone resumes. Leadhood also pauses by itself when IndiaMART has no credits left or three purchases fail in a row.',
    obj({
      minutes: N(
        'Pause for this many minutes (5 to 10080); leave out to pause until resumed',
      ),
    }),
    WRITE,
  ),
  tool(
    'resume_buylead_autopilot',
    'leads.write',
    'Resume BuyLead buying after a pause. Owner or admin only. Check that IndiaMART credits are available first.',
    obj({}),
    WRITE,
  ),
  tool(
    'get_buylead_roi',
    'leads.read',
    'What bought BuyLeads turned into over the last days (default 30): bought, in Leadhood, customer replied, won, lost, revenue, and with creditPrice set the spend, cost per lead / reply / win and rupees back per rupee. Broken down by state, product group, order value band and time of day, so it shows where buying works and where it does not.',
    obj({ days: N('Look back this many days (1-365, default 30)') }),
    READ,
  ),
  tool(
    'get_buylead_rule_suggestions',
    'leads.read',
    'Rule changes the outcomes support, not applied yet: skip a state or product that was bought 5+ times with no replies, a higher minimum order value when small orders rarely reply, or remove a skip word the owner keeps overriding. Each has an id, the numbers behind it and whether it is small enough for self-tuning to apply by itself. Also returns the log of past changes (with ids for undo_buylead_tuning).',
    obj({}),
    READ,
  ),
  tool(
    'apply_buylead_rule_suggestions',
    'leads.write',
    'Apply rule suggestions by id (from get_buylead_rule_suggestions). Changes the skip lists or the minimum order value, so BuyLeads not yet bought are checked again. Owner or admin only. Show the suggestions to the user and apply only what they confirm.',
    obj({ ids: A('Suggestion ids to apply') }, ['ids']),
    WRITE,
  ),
  tool(
    'undo_buylead_tuning',
    'leads.write',
    'Undo one rule change made by the coach or self-tuning, restoring the values it replaced. id is from the tuneLog in get_buylead_rule_suggestions. Owner or admin only.',
    obj({ id: S('Change id from the tuneLog') }, ['id']),
    WRITE,
  ),
];
