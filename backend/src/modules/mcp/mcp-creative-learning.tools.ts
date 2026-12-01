/**
 * Creative learning over MCP (package M3, modules/meta-ads/creative-learning). Same service and
 * roles as REST (meta-ads/creative-learning/*): reads for owner / admin / manager, changes for owner
 * / admin. Accepting a proposal and setting a tag are a person's decision (an AI caller is refused).
 * Dispatched by McpCreativeLearningExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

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

export const MCP_CREATIVE_LEARNING_TOOLS: McpToolDef[] = [
  {
    name: 'get_meta_creative_learning',
    scope: 'meta.read',
    description:
      'What the Meta ads teach: one row per ad with its creative tags (format, destination, product, family, hook, hookType, offer, offerType, language, cta; each with standing source / ai / person), spend, Leadhood leads, qualified, visits, sales, sale value, junk, rates with 95% intervals, cost per qualified / visit / sale with a range, and verdicts against the other ads (not_enough_data, leaning_better, clearly_better, about_the_same, leaning_worse, clearly_worse). Also outcomes per attribute value (family shown, format, hook type, offer, language, destination, product) with correlation sentences, tired-creative checks, near-duplicate ads per ad set with what kind of creative is missing, and what sold (sales ledger). Correlations only, never causes: say so when you report it. Owner, admin or manager.',
    inputSchema: {
      type: 'object',
      properties: {
        days: {
          type: 'number',
          description: 'Look-back in days, 7 to 365 (default: the setting, 90)',
        },
      },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'get_meta_creative',
    scope: 'meta.read',
    description:
      "One ad's creative: stored text, media, tags with standings, outcomes, breakdown by customer type and lead source, junk reasons and the tired check. Owner, admin or manager.",
    inputSchema: {
      type: 'object',
      properties: { adId: { type: 'string', description: 'Meta ad id' } },
      required: ['adId'],
    },
    annotations: READ,
  },
  {
    name: 'get_meta_creative_report',
    scope: 'meta.read',
    description:
      'The latest weekly creative report: creatives and attributes that went with qualified leads and with sales, tired creatives, junk by creative, ad sets short on variety, caveats. Owner, admin or manager.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'run_meta_creative_report',
    scope: 'meta.write',
    description:
      "Re-reads the creatives (Meta ads when connected, chat referrals, lead forms, Leadhood drafts), writes this week's report and proposals (new creative briefs, refresh, pause, variety). Proposals stay open: nothing is drafted, paused or published. May spend a little AI budget only when the org switched on AI tagging or AI copy (cost is returned). Owner or admin.",
    inputSchema: {
      type: 'object',
      properties: {
        sync: {
          type: 'boolean',
          description: 'Re-read the creatives first (default true)',
        },
      },
      required: [],
    },
    annotations: WRITE,
  },
  {
    name: 'sync_meta_creatives',
    scope: 'meta.write',
    description:
      "Re-reads every ad's creative and weekly numbers (read-only on Meta). Person-set tags are never overwritten. Owner or admin.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: WRITE,
  },
  {
    name: 'set_meta_creative_tag',
    scope: 'meta.write',
    description:
      'A person sets or confirms one tag of an ad (standing becomes person; syncs never overwrite it). key: format (image, video, carousel, catalog), destination (whatsapp, form, site, messenger, instagram), product (pass productId), family, hook, hookType (price, stock, factory_direct, problem, quality, question, other), offer, offerType (price_from, price, free_sample, free_delivery, discount, visit, none), language (english, hindi, hinglish, mixed), cta. Show the change first and set it only after the owner agrees. Owner or admin.',
    inputSchema: {
      type: 'object',
      properties: {
        adId: { type: 'string' },
        key: { type: 'string' },
        value: { type: 'string', description: 'New value; empty = none' },
        productId: {
          type: 'string',
          description: 'For key product: the product id',
        },
      },
      required: ['adId', 'key'],
    },
    annotations: WRITE,
  },
  {
    name: 'list_meta_creative_proposals',
    scope: 'meta.read',
    description:
      'Creative proposals with the reason, evidence counts, the brief (product, family, format, hook type, headline, text, media) and the claims check (claims kept with what backs them, lines removed with why). status: open (default all), accepted, dismissed, expired. Owner, admin or manager.',
    inputSchema: {
      type: 'object',
      properties: { status: { type: 'string' } },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'accept_meta_creative_proposal',
    scope: 'meta.write',
    description:
      'The owner accepts a proposal. A new or refresh brief becomes a campaign draft in Leadhood (nothing is made on Meta and nothing is spent; the owner sends and publishes it later). Edited headline / text are checked against the business facts again. A pause proposal is only recorded (pause it in the ads manager). Show the proposal first and call this only after the owner says yes, with confirm true. Owner or admin, a person only.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        confirm: {
          type: 'boolean',
          description: 'Must be true: the owner said yes',
        },
        headline: { type: 'string' },
        primaryText: { type: 'string' },
      },
      required: ['id', 'confirm'],
    },
    annotations: WRITE,
  },
  {
    name: 'dismiss_meta_creative_proposal',
    scope: 'meta.write',
    description:
      'Dismisses an open creative proposal, with an optional note. Owner or admin.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, note: { type: 'string' } },
      required: ['id'],
    },
    annotations: WRITE,
  },
  {
    name: 'get_meta_creative_settings',
    scope: 'meta.read',
    description:
      'Creative learning settings: weeklyReport (off by default), weeklyDay, weeklyHour, aiTextTagging, visionTagging, aiProposalCopy (all off by default), lookbackDays, minLeads, minEvents, fatigueFrequency, maxNewBriefs, maxVisionReads. Owner, admin or manager.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_meta_creative_settings',
    scope: 'meta.write',
    description:
      'Changes only the creative learning settings given (see get_meta_creative_settings). AI tagging and AI copy spend AI budget. Show the change first. Owner or admin.',
    inputSchema: {
      type: 'object',
      properties: {
        weeklyReport: { type: 'boolean' },
        weeklyDay: { type: 'number' },
        weeklyHour: { type: 'number' },
        aiTextTagging: { type: 'boolean' },
        visionTagging: { type: 'boolean' },
        aiProposalCopy: { type: 'boolean' },
        lookbackDays: { type: 'number' },
        minLeads: { type: 'number' },
        minEvents: { type: 'number' },
        fatigueFrequency: { type: 'number' },
        maxNewBriefs: { type: 'number' },
        maxVisionReads: { type: 'number' },
      },
      required: [],
    },
    annotations: WRITE,
  },
];
