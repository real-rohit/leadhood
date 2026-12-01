/**
 * Social growth tools — performance, account audit, weekly brief, AI planner learning, post ideas
 * from customer questions, customer review requests, and comment status / lead by hand.
 * Dispatched by McpSocialGrowthExecutor (mcp-social-growth.executor.ts); same services and
 * permission (manage_marketing) as Social Media → Performance / Reviews / Comments.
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

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_SOCIAL_GROWTH_TOOLS: McpToolDef[] = [
  tool(
    'social_get_performance',
    'products.read',
    'Social Media → Performance: totals, per channel and per post format (posts, reach, interactions, link clicks, enquiries, won deals), website enquiries, and per-post results over the last N days (1–365, default 30).',
    obj({ days: N('Window in days, 1–365, default 30') }),
    READ,
  ),
  tool(
    'social_get_boost_options',
    'products.read',
    'What a Meta ad boost would use: the Meta Ads ad account (name, currency), the Page and Instagram account the business ads already use, its instant forms (from its form ads) and defaults. connected=false with the reason when Meta Ads is not set up.',
    obj({}),
    READ,
  ),
  tool(
    'social_boost_post',
    'settings.write',
    'Owner or admin only: boost one social post (with a photo or video) as a Meta ad, set up like the business\'s own lead ads. goal whatsapp (Conversations → WhatsApp chat button) or form (instant form on the ad; formId from social_get_boost_options), dailyBudget in the ad account currency (100–100000), days 1–30, ageMin/ageMax 18–65, start (false = made PAUSED in Ads Manager, true = sent to Meta review and spends once approved). SPENDS MONEY: call with dryRun=true first (the default), show the owner the total, then call with dryRun=false only after the owner says yes.',
    obj({
      postId: S('Post id (uuid) from social_list_posts'),
      goal: { type: 'string', enum: ['whatsapp', 'form'] },
      formId: S('Instant form id for goal form'),
      leadGoal: {
        type: 'string',
        enum: ['quality', 'volume'],
        description:
          'Goal form only. quality = Meta Conversion leads (finds people who become qualified leads; allowed only when social_get_boost_options → goals.qualityReady is true). volume = most form fills (default). WhatsApp boosts always optimise for conversations: Meta documents no quality goal for them.',
      },
      dailyBudget: N('Per day, in the ad account currency'),
      days: N('1–30'),
      ageMin: N('18–65, default 25'),
      ageMax: N('18–65, default 60'),
      start: B('true = run after Meta review; false = create paused'),
      dryRun: B('Default true: only check and return the summary'),
    }, ['postId', 'goal', 'dailyBudget', 'days', 'start']),
    WRITE,
  ),
  tool(
    'social_get_weekly_report',
    'products.read',
    'The Monday social report for the last 7 days (what owners/admins get on WhatsApp): posts published per channel and their enquiries, the best post, WhatsApp Status posted / replies / replies asking rate or details, comments and comment leads, and the ready text. Read only; nothing is sent. Turn the Monday send on/off with social_update_settings weeklyReport.',
    obj({}),
    READ,
  ),
  tool(
    'social_get_account_audit',
    'products.read',
    'Account check for the social accounts: a score and the list of things to fix (connected channels, posting rhythm, videos, customer proof, failed or waiting posts, photos, reviews, business profile). Read only.',
    obj({}),
    READ,
  ),
  tool(
    'social_get_weekly_brief',
    'products.read',
    'The latest saved weekly social brief (headline, numbers vs last week, what to do next), or null when there has been no activity yet. Read only, no AI.',
    obj({}),
    READ,
  ),
  tool(
    'social_refresh_weekly_brief',
    'products.write',
    'Owner/admin only: rebuild the weekly social brief now (at most once every 10 minutes; inside that window it returns the saved brief). May spend AI budget to word the brief, so confirm with the owner first.',
    obj({}),
    WRITE,
  ),
  tool(
    'social_get_learning',
    'products.read',
    'What the AI post planner learned from this business\'s published results: which post formats and topics brought enquiries, won deals, saves and shares. Read only.',
    obj({}),
    READ,
  ),
  tool(
    'social_get_post_ideas',
    'products.read',
    'The latest saved post ideas grouped from what customers keep asking in chats (topics, how many questions, period), or null if never made. Read only, no AI.',
    obj({}),
    READ,
  ),
  tool(
    'social_refresh_post_ideas',
    'products.write',
    'Read customer questions from the last 30 days of chats and group them into post ideas with AI (at most once an hour; inside that window it returns the saved ideas). Spends AI budget, so confirm with the owner first. Fails when there are too few customer questions.',
    obj({}),
    WRITE,
  ),
  tool(
    'social_list_review_requests',
    'products.read',
    'Customer photo and review requests: who was asked, status (sending / sent / replied / used / skipped / failed), the reply text and photos that came back, and the testimonial and draft post made from it, with counts per status.',
    obj({}),
    READ,
  ),
  tool(
    'social_use_review',
    'products.write',
    'Owner/admin only: use a customer reply (status replied) — saves an approved testimonial and the photos to the marketing library, and makes a draft social post (not published) with AI. Spends AI budget and the customer\'s words become public material, so confirm with the owner that the customer agreed first.',
    obj({ reviewId: S('Review request id from social_list_review_requests') }, ['reviewId']),
    WRITE,
  ),
  tool(
    'social_dismiss_review',
    'products.write',
    'Owner/admin only: don\'t use this customer reply (status replied → skipped). Nothing is deleted.',
    obj({ reviewId: S('Review request id from social_list_review_requests') }, ['reviewId']),
    WRITE,
  ),
  tool(
    'social_set_comment_status',
    'products.write',
    'Mark an Instagram / Facebook comment as new, handled or ignored (the Comments list filter). Nothing is sent to the customer.',
    obj(
      {
        commentId: S('Comment id from list_social_comments'),
        status: { type: 'string', enum: ['new', 'handled', 'ignored'], description: 'New status' },
      },
      ['commentId', 'status'],
    ),
    WRITE,
  ),
  tool(
    'social_create_comment_lead',
    'products.write',
    'Turn an Instagram / Facebook comment the rules skipped into a lead by hand (returns the existing lead when the comment already has one). Creates a Leadhood lead; nothing is sent to the customer.',
    obj({ commentId: S('Comment id from list_social_comments') }, ['commentId']),
    WRITE,
  ),
];
