/**
 * AI credits + platform AI keys (docs/billing/ai-credits-plan.md).
 * Workspace tools: get_ai_credits (any member), get_ai_spend_summary (owner / admin),
 * create_ai_topup_link (manage_billing).
 * Super admin tools: platform keys/models, BYOK, credit settings, usage per org, adjustments,
 * live vendor prices (get_vendor_prices, refresh_vendor_prices, review_vendor_price).
 * Dispatched by McpAiCreditsExecutor (mcp-ai-credits.executor.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const O = (description: string) => ({ type: 'object', description, additionalProperties: true });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const PAY = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const BYOK = { type: 'string', enum: ['off', 'optional', 'required'] };

export const MCP_AI_CREDITS_TOOLS: McpToolDef[] = [
  tool(
    'get_ai_credits',
    'settings.read',
    "This workspace's AI credits: credits for this month (plan + extra), used, left, %, the reset date, top-up credits left, whether AI is paused because credits ran out, and the next step (upgrade the plan, or buy a credit pack on Business). With details=true (owner/billing): last 30 days by area, what common actions cost in credits, the packs for sale and past top-ups. Credits only, never money.",
    obj({ details: B('Also the usage by area, action costs and packs (needs Plan & Billing access)') }),
    READ,
  ),
  tool(
    'get_ai_spend_summary',
    'settings.read',
    "Owner / admin only: this workspace's AI spend in credits for today, this week (from Monday) and this month, all in India time (Asia/Kolkata), with the monthly quota (quotaTotal, null = no limit), quotaUsed, remaining, usedPct, the warning level (warnPct), top-up credits left, and the next step (cta: topup = buy a credit pack with create_ai_topup_link, upgrade = upgrade the plan, none). mode: metered (credits count), internal (Leadhood's own workspaces: metered, never billed, no limit), not_enforced (credits are off on the platform), own_key (own AI key, no credits used). Same numbers as the credits widget in the dashboard header. Credits only, never money.",
    obj({}),
    READ,
  ),
  tool(
    'create_ai_topup_link',
    'settings.write',
    'Buy an AI credit pack (owner / billing only; Business and Custom plans, smaller plans upgrade instead). Returns a Razorpay payment link; credits are added when it is paid. Show the pack (credits and the amount charged from get_ai_credits details: rupees with GST in India, US dollars elsewhere) to the user and get a yes first. Pass confirm=true.',
    obj({ packId: S('Pack id from get_ai_credits details.topup.packs'), confirm: B('true after the user agreed') }, ['packId']),
    PAY,
  ),
  tool(
    'get_ai_platform_settings',
    'settings.read',
    'Leadhood super admin only: the platform AI settings every workspace runs on — whether platform keys are on, BYOK mode (off / optional / required) and per-org overrides, the models per service and which provider / voice / video keys are saved (never the keys), and the credit settings (margin, USD→INR rate, credits per rupee, credits per plan, per-org grants, exempt orgs, warning %, top-up packs, voice / video price table).',
    obj({}),
    READ,
  ),
  tool(
    'update_ai_platform_models',
    'settings.write',
    'Leadhood super admin only: change the platform AI keys and models (same fields as update_ai_model_settings: provider, model, lowEffortModel, photoReadModel, imageModel, embeddingModel, transcriptionModel, fallback*, providerKeys { gemini, claude, … }, serviceModels { replies: { provider, model, effort } … }) plus mediaKeys { elevenlabs, kling, runway, luma, fal, replicate, higgsfield } and mediaModels { tts, videoGen: { provider, model } }. Keys are tested before saving; a rejected key saves nothing; keys are never returned. Fields left out keep their value. Changes AI for every workspace without BYOK: show the change and get a yes first.',
    obj({
      provider: S('Main provider: openai | gemini | groq | claude | self_hosted'),
      model: S('Main model id'),
      lowEffortModel: S('Low-effort model id'),
      photoReadModel: S('Gemini model that reads photos'),
      imageModel: S('Gemini image model (gemini-…image…)'),
      embeddingModel: S('Embedding model (changing it needs confirmEmbeddingChange=true and a re-embed)'),
      transcriptionModel: S('Speech-to-text model'),
      fallbackEnabled: B('Use the fallback provider when the main one fails'),
      fallbackProvider: S('Fallback provider'),
      fallbackModel: S('Fallback model id'),
      providerKeys: O('{ provider: key | null } — null removes a key'),
      serviceModels: O('{ service: { provider, model, effort? } | null }'),
      mediaKeys: O('{ elevenlabs | kling | runway | luma | fal | replicate: key | null }'),
      mediaModels: O('{ tts?: model id, videoGen?: { provider, model } }'),
      confirmEmbeddingChange: B('true to change embeddingModel'),
    }),
    WRITE,
  ),
  tool(
    'update_ai_platform_settings',
    'settings.write',
    'Leadhood super admin only: switch platform keys on/off (enabled; on = every workspace without BYOK uses the platform keys) and set BYOK: byokMode off | optional | required for all, and byokOrgs { organizationId: off | optional | required | null } per workspace (null = follow the platform mode). heygenPlatform: avatar presenter clips on Leadhood\'s own HeyGen business account (platform key mediaKeys.heygen, charged in credits) for workspaces that have not connected HeyGen themselves; off by default, a workspace\'s own HeyGen connection always wins. Changes AI for many workspaces: show the change and get a yes first.',
    obj({
      enabled: B('Platform keys on'),
      heygenPlatform: B('HeyGen platform-key mode on'),
      byokMode: BYOK,
      byokOrgs: O('{ organizationId: off | optional | required | null }'),
    }),
    WRITE,
  ),
  tool(
    'update_ai_credit_settings',
    'settings.write',
    'Leadhood super admin only: credit settings. enabled (on = workspaces out of credits stop AI), onboarding { enabled, days (window from sign-up, ends early when onboarding is done), capCredits (per workspace, paid by Leadhood), operations (["product_profile", "onboarding_*", …]) }: onboarding AI that does not take the workspace\'s credits, margin (credits = real cost × USD→INR × margin × creditsPerRupee; one margin for text, voice and video), usdInr, creditsPerRupee, planCredits { trial, starter, growth, business, custom } per month, orgGrants { organizationId: credits | null }, exemptOrgIds (unlimited, still metered), warnPct, topupPacks [{ id, priceInr (before GST), credits }], topupPlans (plans that may buy packs), topupValidityDays, mediaPrices { "vendor:model" | "vendor:*": { usdPer1kChars?, usdPerSecond?, usdPerCall? } | null }. Fields left out keep their value. Show the change and get a yes first.',
    obj({
      enabled: B('Credits enforced'),
      onboarding: O('{ enabled?, days?, capCredits?, operations? }: onboarding AI paid by Leadhood'),
      margin: N('Margin multiplier (e.g. 2)'),
      usdInr: N('Rupees per US dollar'),
      creditsPerRupee: N('Credits per rupee of list value (1.5 = 3,000 credits ≈ ₹2,000)'),
      planCredits: O('{ trial, starter, growth, business, custom }: whole credits per month (India price list; trial and custom are for every country)'),
      planCreditsUsd: O('{ starter, growth, business }: whole credits per month on the US dollar price list (workspaces outside India)'),
      orgGrants: O('{ organizationId: monthly credits | null }'),
      exemptOrgIds: { type: 'array', items: { type: 'string' }, description: 'Organization ids with unlimited credits' },
      warnPct: N('Warning level in % (default 80)'),
      topupPacks: { type: 'array', items: { type: 'object' }, description: '[{ id, priceInr, credits }]: packs sold in India (rupees before GST)' },
      topupPacksUsd: { type: 'array', items: { type: 'object' }, description: '[{ id, priceUsd, credits }]: packs sold outside India (US dollars, no GST added). Refused when a pack sells credits below their real AI cost plus card fees.' },
      topupPlans: { type: 'array', items: { type: 'string' }, description: 'Plans that may buy packs' },
      topupValidityDays: N('Days a bought pack stays usable'),
      mediaPrices: O('Voice / video price table'),
    }),
    WRITE,
  ),
  tool(
    'copy_ai_settings_to_platform',
    'settings.write',
    "Leadhood super admin only: copy one workspace's AI keys and models into the platform settings (e.g. Stone eXpert's for everyone). dryRun=true (default) shows what would be copied, keys masked. The replaced platform value is kept for undo. Run the dry run, show it, get a yes, then call with dryRun=false and confirm=true.",
    obj(
      {
        organizationId: S('Workspace to copy from'),
        dryRun: B('true (default) = show only'),
        confirm: B('true with dryRun=false'),
      },
      ['organizationId'],
    ),
    WRITE,
  ),
  tool(
    'list_org_ai_credits',
    'settings.read',
    'Leadhood super admin only: every workspace with its plan, key source (platform / own key / exempt), BYOK mode, credits this month (allowance, used, left, top-ups), warning / used-up flags, and last 30 days: AI calls, real cost in USD and rupees and what that usage would be in credits at the current margin. Sorted by spend.',
    obj({}),
    READ,
  ),
  tool(
    'adjust_org_ai_credits',
    'settings.write',
    "Leadhood super admin only: add (positive) or remove (negative) credits for a workspace's current month, with a reason. Show the change and get a yes first. Pass confirm=true.",
    obj(
      {
        organizationId: S('Workspace'),
        credits: N('Credits to add (negative removes)'),
        reason: S('Why (kept in the history)'),
        confirm: B('true after the user agreed'),
      },
      ['organizationId', 'credits', 'reason'],
    ),
    WRITE,
  ),
  tool(
    'get_onboarding_costs',
    'settings.read',
    "Leadhood only (super admins, or the owner / admin of Leadhood's own workspace; customer workspaces are refused): what onboarding new workspaces cost Leadhood in AI. For each workspace created in the date range: onboarding start, done date, status (done / in_progress / ended), AI calls, real cost in USD and rupees split by area (text, photo, embedding, website, voice, video), what it would have been in credits at today's margin, and the credits Leadhood paid (billed as onboarding). Plus totals and the average per onboarding. Only the onboarding operations inside each workspace's window count (creation until done or the window days). format=csv returns the same as CSV text.",
    obj({
      from: S('Workspaces created on or after this day, YYYY-MM-DD (default 90 days ago)'),
      to: S('Workspaces created up to and including this day, YYYY-MM-DD (default today)'),
      plan: { type: 'string', enum: ['all', 'trial', 'starter', 'growth', 'business', 'custom'], description: 'Only this plan (default all)' },
      format: { type: 'string', enum: ['json', 'csv'], description: 'csv = CSV text for a spreadsheet' },
    }),
    READ,
  ),
  tool(
    'get_vendor_prices',
    'settings.read',
    "Leadhood super admin only: the vendor prices credits are computed from. For every Claude / Gemini model used in the last 60 days (text, embeddings, Veo video): our price (System Console override, else the built-in default), the live price from the price feeds (LiteLLM's price list, OpenRouter), the price billed now, source, fetched at and status: same, raised (live is higher: billed at once), lowered (a small cut, billed), pending_lower (a bigger cut: still billed at our price until approved with review_vendor_price), rejected (feed more than 5x off: ignored), not_in_feed (check it by hand). Also fal.ai and ElevenLabs model prices read from the vendor's own price API with our platform key (source vendor_api; same rules, driftPct = live vs ours), vendors with no feed (HeyGen, Higgsfield, Meta WhatsApp, Replicate, Runway, Kling, Luma…) with the last date someone checked their price page, and accounts: the daily balance check per vendor (fal, Runway, ElevenLabs, Luma, Kling) comparing what the vendor really charged (vendorUsd or vendorUnits) with what our usage logs say we spent there (loggedUsd), with driftPct and status ok / higher (real cost higher than we charge: fix our price) / lower / untracked (vendor spend our logs do not have) / baseline (first reading) / topup / no_usage, the implied real rate, and the last result per feed, price API and check. Prices are USD per 1M tokens, or usdPerSecond / usdPerCall / usdPer1kChars.",
    obj({}),
    READ,
  ),
  tool(
    'refresh_vendor_prices',
    'settings.write',
    'Leadhood super admin only: fetch the vendor price feeds and the vendors\' own price APIs (fal, ElevenLabs) now and run the balance checks (fal, Runway, ElevenLabs, Luma, Kling: vendor spend vs our usage logs); the daily job does the same. A higher price is billed at once; a bigger cut waits for review. Super admins get an in-app alert for each new change and for a vendor whose real cost is higher than we charge. Returns the result per feed, price API and balance check and how many prices changed; then call get_vendor_prices to show them.',
    obj({}),
    WRITE,
  ),
  tool(
    'review_vendor_price',
    'settings.write',
    'Leadhood super admin only: review one vendor price from get_vendor_prices (key like "claude:claude-haiku-5-5" or "manual:elevenlabs"). action approve = bill this lower live price from now (only for pending_lower rows); clear_approval = back to our price; verified = I checked the vendor price page today (for vendors and models without a feed; our price in System Console was corrected first if it was wrong). Show the row (our price, live price) and get a yes first. Pass confirm=true.',
    obj(
      {
        key: S('Row key from get_vendor_prices'),
        action: { type: 'string', enum: ['approve', 'clear_approval', 'verified'] },
        note: S('Optional note (e.g. what the price page says)'),
        confirm: B('true after the user agreed'),
      },
      ['key', 'action'],
    ),
    WRITE,
  ),
  tool(
    'set_org_byok',
    'settings.write',
    'Leadhood super admin only: BYOK for one workspace — inherit (follow the platform mode), off (platform keys only), optional (it may add its own keys; then no credits are used), required (it must add its own keys; AI is off until it does). Get a yes first.',
    obj({ organizationId: S('Workspace'), mode: { type: 'string', enum: ['inherit', 'off', 'optional', 'required'] } }, ['organizationId', 'mode']),
    WRITE,
  ),
];
