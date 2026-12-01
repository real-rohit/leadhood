/**
 * Social AI content engine, offline campaigns and offers — Social Media → AI planner, Campaigns,
 * Offers. Dispatched by McpSocialAiExecutor (mcp-social-ai.executor.ts); manage_marketing like the
 * web pages, and settings / voice examples / offers are owner or admin only (checked in the services).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: true, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const CONTENT_FORMAT_IDS =
  'product_spotlight, customer_story, project_showcase, before_after, behind_the_scenes, how_to_tip, myth_vs_fact, faq_answer, offer, team_intro';

const CAMPAIGN_KIND_LIST = [
  'newspaper',
  'hoarding',
  'exhibition',
  'vehicle',
  'visiting_card',
  'flyer',
  'product_tag',
  'shop_board',
  'radio_tv',
  'other',
];

const strategySchema = {
  type: 'object',
  description:
    'Content strategy fields to change (others keep their saved value): postsPerWeek (0-14), formats (format ids), formatWeights ({formatId: weight}), postingTimes ([{weekday 0-6 optional, time "HH:MM"}], max 21), defaultTargets ([{channel facebook|instagram|linkedin|youtube, instanceId}] or null), language, voiceNotes, currentOffers, hashtags (max 30), maxHashtags (0-30), maxEmoji (0-10)',
  properties: {
    postsPerWeek: N('Posts per week, 0-14'),
    formats: { type: 'array', items: { type: 'string' }, description: `Allowed post formats: ${CONTENT_FORMAT_IDS}` },
    formatWeights: { type: 'object', description: 'Weight per format id, e.g. {"product_spotlight": 2}' },
    postingTimes: {
      type: 'array',
      description: 'When posts go out, max 21',
      items: obj({ weekday: N('0 = Sunday … 6 = Saturday; leave out for every day'), time: S('24h time HH:MM') }, ['time']),
    },
    defaultTargets: {
      type: ['array', 'null'],
      description: 'Where planned drafts are posted; null = all connected accounts',
      items: obj({ channel: S('facebook | instagram | linkedin | youtube'), instanceId: S('Connected account id') }, ['channel', 'instanceId']),
    },
    language: S('Language the captions are written in, max 120 chars'),
    voiceNotes: S('How the brand sounds, max 2000 chars'),
    currentOffers: S('Old free-text offers note, max 2000 chars (prefer create_marketing_offer)'),
    hashtags: { type: 'array', items: { type: 'string' }, description: 'Brand hashtags, max 30' },
    maxHashtags: N('Most hashtags per caption, 0-30'),
    maxEmoji: N('Most emoji per caption, 0-10'),
  },
};

export const MCP_SOCIAL_AI_TOOLS: McpToolDef[] = [
  tool(
    'get_social_ai_profile',
    'products.read',
    'Read the AI content engine settings (Social Media → AI planner): strategy (posts per week, formats, posting times, targets, language, hashtags), banned phrases, voice examples (with their index), monthly AI budget in credits and this month\'s spend, auto-plan switch, the last planner run and which post formats have enough business data.',
    obj({}),
    READ,
  ),
  tool(
    'update_social_ai_profile',
    'settings.write',
    'Owner or admin only: change the AI content settings. Only the fields given change; strategy fields merge into the saved strategy. monthlyBudgetCredits caps marketing AI spend and autoPlan lets the planner run on its own (spends budget): confirm both with the owner first.',
    obj({
      strategy: strategySchema,
      bannedPhrases: { type: 'array', items: { type: 'string' }, description: 'Phrases the AI must never write, max 100 (replaces the list)' },
      monthlyBudgetCredits: N('Monthly marketing AI budget in credits, 0 or more'),
      autoPlan: B('Let the planner write drafts on its own each week'),
    }),
    WRITE,
  ),
  tool(
    'add_social_voice_example',
    'products.write',
    'Owner or admin only: add one example caption (20-2200 chars) the AI copies the brand voice from. Duplicates and very short texts are skipped. Returns the updated profile.',
    obj({ text: S('Example caption in the brand\'s voice, max 2200 chars') }, ['text']),
    WRITE,
  ),
  tool(
    'remove_social_voice_example',
    'products.write',
    'Owner or admin only: delete one voice example by its index in get_social_ai_profile voiceExamples (0 = first). Confirm with the owner first and pass confirm=true.',
    obj({ index: N('Index in voiceExamples, starting at 0'), confirm: B('Must be true') }, ['index', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'import_social_voice_examples',
    'products.write',
    'Owner or admin only: learn the brand voice from the workspace\'s own recent posts on its connected Facebook Pages and Instagram accounts and save them as voice examples.',
    obj({}),
    WRITE,
  ),
  tool(
    'run_social_ai_planner',
    'products.write',
    'Start an AI planner run that writes a batch of social post drafts for the next days; it spends marketing AI budget, so confirm with the owner first. Drafts land in "Needs approval" (nothing is published) about a minute later; get_social_ai_profile lastRun shows progress. Needs a connected Facebook Page or Instagram account.',
    obj({
      days: N('How many days ahead to plan, 1-28 (default 7)'),
      count: N('How many drafts, 1-14 (default from posts per week)'),
    }),
    WRITE,
  ),
  tool(
    'draft_social_post_ai',
    'products.write',
    'Have the AI write one social post draft now (spends marketing AI budget; confirm with the owner first). Returns the caption, suggested mediaIds, format and any rule issues; nothing is saved or published. To keep it, save it with social_create_post (it then waits in Needs approval). Give an optional brief and format.',
    obj({
      brief: S('What the post should be about, max 1000 chars'),
      format: S(`Post format id: ${CONTENT_FORMAT_IDS}; left out or unknown = AI picks`),
    }),
    WRITE,
  ),
  tool(
    'rewrite_social_caption',
    'products.write',
    'Have the AI rewrite a caption following an instruction (spends a little marketing AI budget). Returns the new caption and any rule issues (banned phrases, too many hashtags or emoji); nothing is saved or published.',
    obj({
      caption: S('Current caption, max 5000 chars'),
      instruction: S('How to change it, e.g. "shorter, add a call to action", max 300 chars'),
    }, ['caption', 'instruction']),
    WRITE,
  ),
  tool(
    'list_marketing_campaigns',
    'products.read',
    'List offline marketing campaigns (newspaper, hoarding, exhibition…) with their tracked QR code / WhatsApp link, cost in rupees, scans, enquiries, won deals and revenue, plus totals.',
    obj({ archived: B('Also include archived campaigns') }),
    READ,
  ),
  tool(
    'create_marketing_campaign',
    'products.write',
    'Create an offline campaign with its own tracked QR code that opens a WhatsApp chat with the business number (needs a connected WhatsApp number). Chats from the code are counted against the campaign cost.',
    obj({
      name: S('Campaign name, max 120 chars'),
      kind: S(`One of: ${CAMPAIGN_KIND_LIST.join(', ')}`),
      costInr: N('What it cost in rupees, whole number'),
      startsOn: S('Start date YYYY-MM-DD'),
      endsOn: S('End date YYYY-MM-DD'),
      notes: S('Notes, max 1000 chars'),
    }, ['name', 'kind']),
    WRITE,
  ),
  tool(
    'update_marketing_campaign',
    'products.write',
    'Change an offline campaign: only the fields given change. Pass null for startsOn / endsOn / notes to clear them, archived=true to hide it from the list.',
    obj({
      campaignId: S('Campaign id from list_marketing_campaigns'),
      name: S('Campaign name, max 120 chars'),
      kind: S(`One of: ${CAMPAIGN_KIND_LIST.join(', ')}`),
      costInr: N('What it cost in rupees, whole number'),
      startsOn: { type: ['string', 'null'], description: 'Start date YYYY-MM-DD, null to clear' },
      endsOn: { type: ['string', 'null'], description: 'End date YYYY-MM-DD, null to clear' },
      notes: { type: ['string', 'null'], description: 'Notes, max 1000 chars, null to clear' },
      archived: B('Archive (true) or restore (false)'),
    }, ['campaignId']),
    WRITE,
  ),
  tool(
    'list_marketing_offers',
    'products.read',
    'List the dated offers (up to 100, newest first) with their state: upcoming, live, ended or archived. Live offers are what the AI may announce in posts and replies, exactly as written.',
    obj({}),
    READ,
  ),
  tool(
    'get_offer_ideas',
    'products.read',
    'AI ideas for 4 offers this business could run in the next 6 weeks (from what it sells and festivals/seasons coming up): title, details, occasion, days. Nothing is saved; counts toward the marketing AI budget. Save one with create_marketing_offer after the owner picks and fills in the numbers.',
    obj({}),
    READ,
  ),
  tool(
    'create_marketing_offer',
    'products.write',
    'Owner or admin only: add a dated offer. The AI announces live offers to customers exactly as written, so confirm the title, details and dates with the owner first.',
    obj({
      title: S('Offer title, max 160 chars'),
      details: S('Exact terms, max 1000 chars'),
      occasion: S('Occasion, e.g. Diwali, max 80 chars'),
      startsAt: S('ISO date/time it starts (default now)'),
      endsAt: S('ISO date/time it ends (leave out for no end)'),
      productIds: { type: 'array', items: { type: 'string' }, description: 'Product ids the offer covers' },
    }, ['title']),
    WRITE,
  ),
  tool(
    'update_marketing_offer',
    'products.write',
    'Owner or admin only: change an offer; only the fields given change (null clears occasion or endsAt). The AI announces it exactly as written, so confirm changes with the owner first.',
    obj({
      offerId: S('Offer id from list_marketing_offers'),
      title: S('Offer title, max 160 chars'),
      details: S('Exact terms, max 1000 chars'),
      occasion: { type: ['string', 'null'], description: 'Occasion, max 80 chars, null to clear' },
      startsAt: S('ISO date/time it starts'),
      endsAt: { type: ['string', 'null'], description: 'ISO date/time it ends, null for no end' },
      productIds: { type: 'array', items: { type: 'string' }, description: 'Product ids the offer covers (replaces the list)' },
    }, ['offerId']),
    WRITE,
  ),
  tool(
    'archive_marketing_offer',
    'products.write',
    'Owner or admin only: stop an offer now (kept for history). Scheduled posts that announce it will not go out. Confirm with the owner first and pass confirm=true.',
    obj({ offerId: S('Offer id from list_marketing_offers'), confirm: B('Must be true') }, ['offerId', 'confirm']),
    DESTRUCTIVE,
  ),
];
