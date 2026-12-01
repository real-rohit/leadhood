/**
 * Email marketing tools — campaigns, audiences, templates, preview, test send, schedule / send,
 * report. Dispatched by McpEmailMarketingExecutor (mcp-email-marketing.executor.ts); the same
 * services and permission rules as Dashboard → Email Marketing. Drafting is free; test sends,
 * sends and schedules are customer mail (AI employees need approval, MCP keys pass confirm=true).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (description: string) => ({ type: 'array', description, items: { type: 'string' } });
const O = (description: string) => ({ type: 'object', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });

const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const SEND = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: false, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const BLOCKS = {
  type: 'array',
  description:
    'Email blocks in order. Types: hero {heading, subheading, imageUrl, cta:{label, href}}, heading {text, level 1|2, align}, ' +
    'text {body: plain text, blank line = new paragraph, **bold**, [label](https://link)}, image {imageUrl (https), alt, href}, ' +
    'button {label, href, color #hex, align}, features {heading, items:[{title, text}]}, products {heading, productIds (search_products), showPrices}, divider {}, spacer {size}. ' +
    'Merge fields anywhere: {{first_name|fallback}}, {{name}}, {{company}}, {{email}}, {{phone}}, {{business_name}}, CSV columns.',
  items: { type: 'object' },
};

const CAMPAIGN_FIELDS = {
  name: S('Campaign name (internal)'),
  goal: S('What the campaign is for (kept with it)'),
  templateId: S('Start from this email template (list_email_templates): copies its subject, preheader and blocks'),
  audienceId: S('Who gets it (list_email_audiences)'),
  fromAddressId: S('Sender address id (get_email_marketing_settings → fromAddresses). Default: the org default'),
  fromName: S('Sender name shown in the inbox'),
  replyTo: S('Reply-to address (default: the sender)'),
  subject: S('Subject line (merge fields allowed)'),
  preheader: S('Preview line shown after the subject'),
  blocks: BLOCKS,
  kind: { ...S('Create only. cold = a campaign to a Prospecting list audience: sent only from a cold-mail domain, at most 20–100 a day per sender (warm-up), weekdays 10:00–18:00, plain blocks (heading, text, button, divider, spacer) with one link at most, and it pauses on spam reports or >3% bounces. Default standard.'), enum: ['standard', 'cold'] },
  steps: { type: 'array', description: 'Cold only: up to 2 follow-ups, each { afterDays (2–14), subject (empty = "Re: <subject>"), blocks }. A follow-up goes only to people who did not reply, unsubscribe or bounce.', items: { type: 'object' } },
};

const AUDIENCE_FIELDS = {
  name: S('Audience name'),
  description: S('Note'),
  source: S('filter (lead filters) | segment (leadQuery.segmentId) | tag (leadQuery.tag) | csv (imported list) | prospect_list (people with a usable email in a Prospecting list; cold campaigns only)'),
  leadQuery: O('Lead list filter, same keys as the Leads page: stageId, tag, segmentId, assignedUserId, productId, startDate, endDate, search, leadType …'),
  filterSpec: O('AI lead filter spec (ai_filter_leads result: {filters, logic})'),
  consentMode: S('opt_out (everyone with an email except unsubscribes, default) | opt_in_only (only people recorded as subscribed)'),
  prospectListId: S('source=prospect_list: the Prospecting list (list_prospects / get_prospecting). Only cold campaigns may use such an audience.'),
};

export const MCP_EMAIL_MARKETING_TOOLS: McpToolDef[] = [
  // ── read ──
  tool('get_email_marketing_settings', 'broadcasts.read',
    'Email marketing settings: business name and postal address in the footer, send rate per minute, consent mode, and the sender addresses that can send campaigns.',
    obj({}), READ),
  tool('get_cold_email', 'broadcasts.read',
    'Cold email to Prospecting lists: whether the server allows it at all (sendingOn; off = nothing cold is sent), whether the owner switched it on and confirmed a lawful basis (who and when), which domains are marked for cold mail, and each cold sender\'s warm-up (cap today, sent today). Switching it on and marking domains is done by the owner on the web page.',
    obj({}), READ),
  tool('list_email_campaigns', 'broadcasts.read',
    'Email campaigns, newest first, with status (draft, scheduled, sending, paused, sent, cancelled, failed) and counts: sent, opened, clicked, unsubscribed, bounced, replied.',
    obj({ status: S('Only this status'), limit: N('Max rows (default 100)') }), READ),
  tool('get_email_campaign', 'broadcasts.read',
    'One email campaign: content blocks, audience, sender, schedule, counts and `problems` (what is missing before it can be sent).',
    obj({ campaignId: S('Campaign id') }, ['campaignId']), READ),
  tool('get_email_campaign_report', 'broadcasts.read',
    'Report of one email campaign: sent, failed, skipped (by reason), open / click / unsubscribe / bounce rates, clicks per link and an hourly timeline.',
    obj({ campaignId: S('Campaign id') }, ['campaignId']), READ),
  tool('list_email_campaign_recipients', 'broadcasts.read',
    'People of one email campaign with what happened to each (sent, opened, clicked, unsubscribed, bounced, replied, skip reason).',
    obj({ campaignId: S('Campaign id'), status: S('pending | sent | failed | skipped'), activity: S('opened | clicked | unsubscribed | bounced | replied'), limit: N('Max rows (default 100, max 500)'), offset: N('Skip rows') }, ['campaignId']), READ),
  tool('list_email_templates', 'broadcasts.read', 'Saved email templates (name, subject, blocks).', obj({ includeArchived: B('Also archived ones') }), READ),
  tool('get_email_template', 'broadcasts.read', 'One email template with its blocks.', obj({ templateId: S('Template id') }, ['templateId']), READ),
  tool('list_email_audiences', 'broadcasts.read', 'Saved email audiences (lead filter, segment, tag or CSV list).', obj({}), READ),
  tool('count_email_audience', 'broadcasts.read',
    'How many people an audience reaches by email right now, and how many are skipped and why (no email, unsubscribed, suppressed, no consent, duplicate). Pass audienceId, or an unsaved source + leadQuery / filterSpec.',
    obj({ audienceId: S('Saved audience id'), ...AUDIENCE_FIELDS }), READ),
  tool('preview_email', 'broadcasts.read',
    'Render an email as a recipient sees it (subject, plain text and HTML), with a lead\'s merge fields or sample data. Pass campaignId or templateId, or unsaved subject / preheader / blocks.',
    obj({ campaignId: S('Campaign id'), templateId: S('Template id'), subject: S('Subject'), preheader: S('Preheader'), blocks: BLOCKS, leadId: S('Fill merge fields from this lead'), includeHtml: B('Return the HTML too (long)') }), READ),
  tool('list_email_unsubscribes', 'broadcasts.read', 'Addresses that unsubscribed from marketing email (owner / manager).', obj({ limit: N('Max rows (default 200)') }), READ),

  // ── drafts (no mail goes out) ──
  tool('create_email_campaign', 'broadcasts.write', 'Create an email campaign as a draft. Nothing is sent.', obj(CAMPAIGN_FIELDS, ['name']), WRITE),
  tool('update_email_campaign', 'broadcasts.write', 'Change a draft, scheduled or paused email campaign (content, audience, sender). Nothing is sent.', obj({ campaignId: S('Campaign id'), ...CAMPAIGN_FIELDS }, ['campaignId']), WRITE),
  tool('duplicate_email_campaign', 'broadcasts.write', 'Copy an email campaign into a new draft.', obj({ campaignId: S('Campaign id') }, ['campaignId']), WRITE),
  tool('delete_email_campaign', 'broadcasts.write', 'Delete a draft or cancelled email campaign. Needs confirm=true.', obj({ campaignId: S('Campaign id'), confirm: B('Must be true') }, ['campaignId']), DESTRUCTIVE),
  tool('draft_email_campaign_ai', 'broadcasts.write',
    'AI writes an email campaign from a goal (subject, preheader, blocks) and saves it as a draft. Never sends. Returns the draft and what the owner must fill in (prices, dates, links).',
    obj({ goal: S('What the email should achieve, e.g. "invite builders in Jaipur to see our new Italian marble lot this Saturday"'), name: S('Campaign name'), audienceId: S('Audience to attach'), tone: S('e.g. warm, formal'), language: S('english | hinglish | hindi'), productIds: A('Products to show as cards') }, ['goal']), WRITE),
  tool('write_email_ai', 'broadcasts.write',
    'AI writes email content (subject, preheader, blocks) for a goal without saving anything. Use it to fill a template.',
    obj({ goal: S('What the email should achieve'), tone: S('Tone'), language: S('english | hinglish | hindi'), productIds: A('Products to show') }, ['goal']), WRITE),
  tool('create_email_template', 'broadcasts.write', 'Save a reusable email template.', obj({ name: S('Template name'), subject: S('Subject'), preheader: S('Preheader'), blocks: BLOCKS, fromSitePageId: S('Start from the blocks of this site page') }, ['name']), WRITE),
  tool('update_email_template', 'broadcasts.write', 'Change an email template.', obj({ templateId: S('Template id'), name: S('Name'), subject: S('Subject'), preheader: S('Preheader'), blocks: BLOCKS }, ['templateId']), WRITE),
  tool('archive_email_template', 'broadcasts.write', 'Archive (or bring back) an email template.', obj({ templateId: S('Template id'), archived: B('false = bring back') }, ['templateId']), WRITE),
  tool('create_email_audience', 'broadcasts.write',
    'Save an email audience from lead filters, a segment, a tag, or a CSV list (pass csv text with an email column; consentConfirmed=true records them as subscribed).',
    obj({ ...AUDIENCE_FIELDS, csv: S('CSV text (first row = column names, needs "email")'), consentConfirmed: B('The owner confirms these people agreed to get email') }, ['name', 'source']), WRITE),
  tool('update_email_audience', 'broadcasts.write', 'Change an email audience (name, filters, consent mode).', obj({ audienceId: S('Audience id'), ...AUDIENCE_FIELDS }, ['audienceId']), WRITE),
  tool('import_email_contacts', 'broadcasts.write', 'Add CSV contacts to a CSV audience.', obj({ audienceId: S('CSV audience id'), csv: S('CSV text with an email column'), consentConfirmed: B('The owner confirms consent') }, ['audienceId', 'csv']), WRITE),
  tool('delete_email_audience', 'broadcasts.write', 'Remove an email audience. Needs confirm=true.', obj({ audienceId: S('Audience id'), confirm: B('Must be true') }, ['audienceId']), DESTRUCTIVE),
  tool('update_email_marketing_settings', 'broadcasts.write',
    'Change email marketing settings: businessName and postalAddress (printed in every footer, required by anti-spam law), footerNote, defaultFromAddressId, sendRatePerMinute (1-600), consentMode.',
    obj({ businessName: S('Business name'), postalAddress: S('Postal address'), footerNote: S('Extra footer line'), defaultFromAddressId: S('Default sender address id'), sendRatePerMinute: N('Mails per minute for the whole org'), consentMode: S('opt_out | opt_in_only') }), WRITE),
  tool('set_email_consent', 'broadcasts.write',
    'Record that an address unsubscribed, or (only with the person\'s own agreement) subscribed to marketing email. Subscribing back needs confirm=true.',
    obj({ email: S('Email address'), status: S('unsubscribed | subscribed'), reason: S('Why'), confirm: B('Required to subscribe') }, ['email', 'status']), WRITE),

  // ── mail goes out ──
  tool('send_test_email_campaign', 'broadcasts.write', 'Send a test of a campaign to up to 5 addresses (subject starts with [Test], no tracking).', obj({ campaignId: S('Campaign id'), to: A('Email addresses'), leadId: S('Fill merge fields from this lead') }, ['campaignId', 'to']), SEND),
  tool('send_email_campaign', 'broadcasts.write', 'Start sending an email campaign to its whole audience now. Show the count and a preview first. Needs confirm=true.', obj({ campaignId: S('Campaign id'), confirm: B('Must be true') }, ['campaignId']), SEND),
  tool('schedule_email_campaign', 'broadcasts.write', 'Schedule an email campaign for a time (ISO date-time, at least a minute ahead). Needs confirm=true.', obj({ campaignId: S('Campaign id'), scheduledAt: S('ISO date-time'), confirm: B('Must be true') }, ['campaignId', 'scheduledAt']), SEND),
  tool('unschedule_email_campaign', 'broadcasts.write', 'Take a scheduled email campaign back to draft.', obj({ campaignId: S('Campaign id') }, ['campaignId']), WRITE),
  tool('pause_email_campaign', 'broadcasts.write', 'Pause a sending email campaign.', obj({ campaignId: S('Campaign id') }, ['campaignId']), WRITE),
  tool('resume_email_campaign', 'broadcasts.write', 'Resume a paused email campaign. Needs confirm=true.', obj({ campaignId: S('Campaign id'), confirm: B('Must be true') }, ['campaignId']), SEND),
  tool('cancel_email_campaign', 'broadcasts.write', 'Cancel a scheduled, sending or paused email campaign (people not reached yet are skipped).', obj({ campaignId: S('Campaign id') }, ['campaignId']), WRITE),
];
