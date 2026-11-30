/**
 * Meta ads manager tools (Meta 360 WS4): campaign drafts, publish, live campaigns, optimiser
 * recommendations and the change log with undo. Dispatched by McpMetaAdsManagerExecutor
 * (mcp-meta-ads-manager.executor.ts); same services and checks as Ads → Ads manager on the web.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const OBJECTIVE = { type: 'string', enum: ['whatsapp', 'instant_form', 'messenger', 'instagram_dm', 'catalog'] };

const SPEC = {
  type: 'object',
  description:
    'The campaign. Only the fields given change. objective: whatsapp (click-to-WhatsApp, opens a chat with whatsappNumber), instant_form (lead form on the ad, needs formId), messenger, instagram_dm (needs instagramUserId), catalog (Advantage+ catalog ad, needs catalogId and creative.link).',
  properties: {
    objective: OBJECTIVE,
    pageId: S('Facebook Page id (get_meta_campaign_options → pages)'),
    instagramUserId: S('Instagram account id (options → instagram)'),
    whatsappNumber: S('The org WhatsApp number the chat opens with, digits with country code (options → whatsappNumbers)'),
    formId: S('Instant form id (list_meta_lead_forms or create_meta_lead_form)'),
    leadGoal: {
      type: 'string',
      enum: ['quality', 'volume'],
      description:
        'instant_form only. quality = Meta "Conversion leads": finds people who become qualified leads and customers, learning from the lead stages Leadhood sends with the Conversions API (needs the readiness check to pass: get_meta_goal_readiness). volume = most form fills at the lowest cost (often poor leads). Default: quality when a stage is ready.',
    },
    conversionStage: {
      type: 'string',
      enum: ['qualified', 'visit', 'purchase'],
      description:
        'instant_form + quality only: the funnel stage Meta should optimise for (default: the recommended stage from get_meta_goal_readiness, else qualified). The owner selects the same stage in Events Manager.',
    },
    catalogId: S('Product catalog id (options → catalog.id)'),
    dailyBudget: N('Per day in the ad account currency, 100–500000'),
    startAt: S('ISO date-time to start; empty = when published'),
    endAt: S('ISO date-time to stop; empty = runs until paused'),
    audience: {
      type: 'object',
      properties: {
        countries: { type: 'array', items: { type: 'string' }, description: 'ISO country codes, e.g. ["IN"]; used when no region or city is given' },
        regions: { type: 'array', items: { type: 'object' }, description: '[{ key, name }] from search_meta_ad_locations (type region)' },
        cities: { type: 'array', items: { type: 'object' }, description: '[{ key, name, radiusKm 17–80 }] from search_meta_ad_locations (type city)' },
        ageMin: N('18–65'),
        ageMax: N('18–65'),
        gender: { type: 'string', enum: ['all', 'male', 'female'] },
        include: { type: 'array', items: { type: 'string', enum: ['seed', 'lookalike'] }, description: 'Leadhood audiences to show the ad to: seed = customers + hot leads, lookalike = people like them. Empty = everyone in the location.' },
        excludeCrm: B('Skip customers, lost leads, vendors and people already chatting (default true)'),
        advantageAudience: B('Let Meta go beyond the age range and audiences (default false)'),
        audienceNetwork: B('Also show the ad on Audience Network, ads inside other apps and games (default false: it brings many accidental and fake form fills). Off = Facebook + Instagram only.'),
      },
    },
    creative: {
      type: 'object',
      properties: {
        sourceType: { type: 'string', enum: ['product', 'material', 'video', 'url'] },
        sourceId: S('Product or library item id from list_meta_ad_creative_sources'),
        mediaType: { type: 'string', enum: ['image', 'video'] },
        mediaUrl: S('https link of the photo or video (mediaUrl from list_meta_ad_creative_sources)'),
        primaryText: S('Main text of the ad (English or Hindi)'),
        headline: S('Headline, under 80 characters'),
        description: S('Short line under the headline'),
        link: S('Catalog ads: the link people open'),
      },
    },
  },
};

export const MCP_META_ADS_MANAGER_TOOLS: McpToolDef[] = [
  tool(
    'get_meta_campaign_options',
    'meta.read',
    'What a new Meta campaign can use: the ad account (name, currency), Facebook Pages, Instagram accounts, the org WhatsApp numbers, instant forms of the first Page, Leadhood audiences (seed, lookalike, exclusion: ready or not), the product catalog and the default campaign settings. connected=false with the reason when Meta is not connected.',
    obj({}),
    READ,
  ),
  tool(
    'list_meta_lead_forms',
    'meta.read',
    'The active instant (lead) forms of one Facebook Page, to use as formId in an instant_form campaign.',
    obj({ pageId: S('Facebook Page id from get_meta_campaign_options') }, ['pageId']),
    READ,
  ),
  tool(
    'create_meta_lead_form',
    'meta.write',
    'Owner/admin: make a new instant form on a Facebook Page, built for quality leads. Always asks full name and phone; fields adds email / city; questions adds up to 5 own questions (short answer, or multiple choice with 2–6 options, e.g. "When do you need it?" → This month / In 3 months / Just looking). By default it is a Higher intent form (people review their answers before sending) and never shows to people outside the ad audience. introText says who the offer is for (price, minimum order, area) so people who do not fit stop. The thank-you button opens a WhatsApp chat with whatsappNumber. Meta requires a privacy policy link. Show the owner the form first.',
    obj(
      {
        pageId: S('Facebook Page id'),
        name: S('Form name'),
        privacyPolicyUrl: S('https link of the privacy policy'),
        fields: { type: 'array', items: { type: 'string', enum: ['email', 'city'] }, description: 'Extra contact fields' },
        questions: {
          type: 'array',
          items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { label: S('Question, under 80 characters'), options: { type: 'array', items: { type: 'string' }, description: '2–6 answers to choose from' } }, required: ['label'] }] },
          description: 'Own questions, max 5: a string (short answer) or { label, options } (multiple choice)',
        },
        introTitle: S('Intro screen title (default: the form name)'),
        introText: S('Intro screen text: what the offer is and who it is for, e.g. "From INR 450 per sq ft. Minimum order 500 sq ft. Jaipur and nearby only."'),
        whatsappNumber: S('Org WhatsApp number, digits with country code: the thank-you button opens a chat with it (get_meta_campaign_options → whatsappNumbers)'),
        thankYouUrl: S('Thank-you button link when there is no WhatsApp number'),
        higherIntent: B('Higher intent form: review screen before sending (default true)'),
        verifyPhone: B('Meta checks the phone with an SMS code before sending (default false)'),
        language: { type: 'string', enum: ['english', 'hindi'], description: 'Language of Meta\'s own field labels (default english)' },
      },
      ['pageId', 'name', 'privacyPolicyUrl'],
    ),
    WRITE,
  ),
  tool(
    'search_meta_ad_locations',
    'meta.read',
    'Find cities, states and countries for a campaign audience by name. Returns key, name, type (city | region | country), region and country.',
    obj({ query: S('Place name, at least 2 letters') }, ['query']),
    READ,
  ),
  tool(
    'list_meta_ad_creative_sources',
    'meta.read',
    'Photos and videos an ad can use from Leadhood: type product (products with photos), material (marketing library photos) or video (library videos, including videos made in Leadhood). Returns id, name, description, mediaType and mediaUrl.',
    obj({ type: { type: 'string', enum: ['product', 'material', 'video'] }, search: S('Filter by name'), limit: N('1–60, default 24') }),
    READ,
  ),
  tool(
    'write_meta_ad_copy',
    'meta.write',
    'Three ad texts (primaryText, headline, description) written by the org\'s own AI model from one product or library item (facts only, no invented prices or offers). The text says who the offer is for (price, minimum order, area served when known) so people who do not fit skip the ad. English by default, Hindi with language=hindi. Uses AI budget. Show them to the owner and put the chosen one into the draft.',
    obj({
      objective: OBJECTIVE,
      sourceType: { type: 'string', enum: ['product', 'material', 'video'] },
      sourceId: S('Product or library item id'),
      notes: S('What the owner wants to stress and who it is for, e.g. "export quality, min order 500 sq ft, Jaipur only"'),
      language: { type: 'string', enum: ['english', 'hindi'], description: 'Language of the ad text (default english)' },
    }),
    WRITE,
  ),
  tool(
    'list_meta_campaign_drafts',
    'meta.read',
    'Campaigns made in Leadhood: status (draft = only in Leadhood, created = on Meta and paused, published = running, failed), what is still missing (issues), budget and the Meta ids.',
    obj({}),
    READ,
  ),
  tool(
    'get_meta_campaign_draft',
    'meta.read',
    'One campaign draft with its full settings, what is missing, the plan (objective, optimisation, destination, targeting) and, with preview=true, Meta\'s own preview of the ad (HTML iframe). Show this to the owner before publish_meta_campaign.',
    obj({ draftId: S('Draft id'), preview: B('Also build the plan and Meta preview') }, ['draftId']),
    READ,
  ),
  tool(
    'create_meta_campaign_draft',
    'meta.write',
    'Owner/admin: save a new Meta campaign draft in Leadhood. Nothing is made on Meta and nothing is spent. Fields not given take the defaults from get_meta_campaign_options. Returns the draft with issues (what is still missing).',
    obj({ name: S('Campaign name'), spec: SPEC }, ['name']),
    WRITE,
  ),
  tool(
    'update_meta_campaign_draft',
    'meta.write',
    'Owner/admin: change a draft that is not on Meta yet. Only the fields given change.',
    obj({ draftId: S('Draft id'), name: S('New name'), spec: SPEC }, ['draftId']),
    WRITE,
  ),
  tool(
    'delete_meta_campaign_draft',
    'meta.write',
    'Owner/admin: remove a draft. A paused campaign it made on Meta that never ran is deleted there too; a running campaign cannot be deleted (pause it). Confirm with the owner first.',
    obj({ draftId: S('Draft id'), confirm: B('Must be true') }, ['draftId', 'confirm']),
    { openWorldHint: true, readOnlyHint: false, destructiveHint: true },
  ),
  tool(
    'publish_meta_campaign',
    'meta.write',
    'Owner/admin: send a draft to Meta. The campaign, ad set and ad are always created PAUSED. activate=false (default) leaves it paused in Ads Manager; activate=true switches it on, and it SPENDS MONEY once Meta approves the ad. Show the owner get_meta_campaign_draft (preview=true) with the daily budget first and call with activate=true only after the owner says yes.',
    obj({ draftId: S('Draft id'), activate: B('true = start running; false = create paused'), confirm: B('Must be true') }, ['draftId', 'confirm']),
    WRITE,
  ),
  tool(
    'list_meta_campaigns',
    'meta.read',
    'The ad account\'s campaigns and their ad sets: status, daily budget, and Leadhood results over the last N days (spend, leads, cost per lead, qualified leads, cost per qualified, orders, cost per order, order value, ROAS). draftId is set on campaigns made in Leadhood.',
    obj({ days: N('7, 14, 30 or 90 (default 30)') }),
    READ,
  ),
  tool(
    'set_meta_campaign_status',
    'meta.write',
    'Owner/admin: pause or resume one campaign, ad set or ad. Logged in the change log (undo_meta_ad_change). Resuming spends money. Confirm with the owner first.',
    obj(
      {
        level: { type: 'string', enum: ['campaign', 'adset', 'ad'] },
        objectId: S('Campaign, ad set or ad id'),
        status: { type: 'string', enum: ['PAUSED', 'ACTIVE'] },
        confirm: B('Must be true'),
      },
      ['level', 'objectId', 'status', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'update_meta_campaign_budget',
    'meta.write',
    'Owner/admin: set the daily budget of a campaign or ad set (whichever holds the budget), in the ad account currency. Logged in the change log (undo_meta_ad_change). Confirm the new amount with the owner first.',
    obj(
      {
        level: { type: 'string', enum: ['campaign', 'adset'] },
        objectId: S('Campaign or ad set id'),
        dailyBudget: N('New daily budget, 100–500000'),
        confirm: B('Must be true'),
      },
      ['level', 'objectId', 'dailyBudget', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'get_meta_ad_recommendations',
    'meta.read',
    'Optimiser recommendations for the Meta ads: pause (an ad that costs too much per lead / qualified lead / order or brings nothing), raise_budget (an ad set that earns or brings qualified leads cheaply) and refresh_creative (people saw the ad too often and click less). Each has the reason, the numbers and what applying it changes. Also the optimiser settings and the last run. refresh=true recomputes now from live Meta data.',
    obj({ refresh: B('Recompute now (default false: the saved list)') }),
    READ,
  ),
  tool(
    'apply_meta_ad_recommendation',
    'meta.write',
    'Owner/admin: apply one pause or raise_budget recommendation on Meta. Logged in the change log; undo with undo_meta_ad_change. Show the owner the recommendation first.',
    obj({ recommendationId: S('Recommendation id'), confirm: B('Must be true') }, ['recommendationId', 'confirm']),
    WRITE,
  ),
  tool(
    'dismiss_meta_ad_recommendation',
    'meta.write',
    'Owner/admin: close a recommendation without applying it.',
    obj({ recommendationId: S('Recommendation id') }, ['recommendationId']),
    WRITE,
  ),
  tool(
    'update_meta_ad_optimizer_settings',
    'meta.write',
    'Owner/admin: change the ads optimiser. Only the fields given change. enabled = daily check with a notification; autoApply = apply pause / budget recommendations without asking (off by default: turn on only when the owner asks). Limits are in the ad account currency; null clears a limit (then the account average is used).',
    obj({
      enabled: B('Daily recommendations on/off'),
      autoApply: B('Apply pause and budget recommendations automatically'),
      windowDays: N('3, 7, 14 or 30'),
      minSpend: N('Ads that spent less are not judged'),
      maxCostPerLead: N('Limit per lead'),
      maxCostPerQualified: N('Limit per qualified lead'),
      maxCostPerOrder: N('Limit per order'),
      minRoas: N('Order value / spend a winner needs (default 2)'),
      budgetRaisePct: N('Budget raise for a winner in percent, 5–100'),
      maxDailyBudget: N('A raise never goes above this daily budget'),
      fatigueFrequency: N('Views per person before an ad counts as tired, 1.5–10'),
      accountDailyBudgetCeiling: N('Owner cap: the total daily budget of everything running never goes above this; no budget can go up while it is unset. null clears it'),
      maxChangePct: N('Owner cap: a proposed, automatic or AI-made budget change moves a budget by at most this percent (default 20)'),
      maxBudgetChangesPerDay: N('Owner cap: proposed, automatic or AI-made budget changes per campaign / ad set per day (default 1)'),
    }),
    WRITE,
  ),
  tool(
    'get_meta_goal_readiness',
    'meta.read',
    "Which optimisation goal each Meta ad type can use and whether the business's data supports Meta's Conversion leads goal for instant-form ads: per funnel stage (Qualified, Visit, Purchase) the share of form leads from ads that reach it within 28 days, the median days, events in the last 28 days and sent to Meta, the checks (dataset linked, events flowing, at least 200 form leads a month, share inside Meta's 1% to 40%) with plain reasons, and the recommended (deepest fitting) stage. Click-to-WhatsApp, Messenger and Instagram chat ads have no documented quality goal: they keep Conversations (see catalog notes).",
    obj({}),
    READ,
  ),
  tool(
    'get_meta_goal_migration',
    'meta.read',
    'Migration guide for running Meta ads: every active ad set with its goal now, the goal it should move to and why (move, not_ready, already, keep, not_available), plus the saved goal proposals. refresh=true re-reads the ad account and saves the "move" rows as proposals (nothing changes on Meta). Proposals are never applied automatically.',
    obj({ refresh: B('Re-read the ad account and save proposals (default false)') }),
    READ,
  ),
  tool(
    'apply_meta_goal_proposal',
    'meta.write',
    'Owner/admin: apply one goal proposal from get_meta_goal_migration. Makes a PAUSED copy of the ad set with Conversion leads and the same ads; the old ad set keeps running. Logged in the change log (undo_meta_ad_change deletes the copy). Show the owner the proposal first; afterwards the owner picks the stage in Events Manager and starts the copy.',
    obj({ proposalId: S('Proposal id'), confirm: B('Must be true') }, ['proposalId', 'confirm']),
    WRITE,
  ),
  tool(
    'dismiss_meta_goal_proposal',
    'meta.write',
    'Owner/admin: close a goal proposal without applying it.',
    obj({ proposalId: S('Proposal id') }, ['proposalId']),
    WRITE,
  ),
  tool(
    'list_meta_ad_changes',
    'meta.read',
    'Change log of the Meta ads: every pause, resume, budget change and publish made from Leadhood (who, when, before and after, by a person, an AI client or auto-apply) and whether it can still be undone.',
    obj({ limit: N('1–200, default 50') }),
    READ,
  ),
  tool(
    'undo_meta_ad_change',
    'meta.write',
    'Owner/admin: undo one change from list_meta_ad_changes: puts back the status or daily budget from before. Undoing a pause makes the ad spend again. Confirm with the owner first.',
    obj({ changeId: S('Change id'), confirm: B('Must be true') }, ['changeId', 'confirm']),
    WRITE,
  ),
];
