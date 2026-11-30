/**
 * MCP coverage, part 2 (audit: scripts/mcp-coverage-audit.py, 2026-11-10): core CRM app routes that
 * had no MCP tool — inbox call recordings, leads, products, social, documents, team, WhatsApp
 * numbers and groups, broadcasts, Meta Ads / Instagram / Messenger connections, follow-ups,
 * the command center and Operations stock. Dispatched by McpCoreGapsExecutor
 * (mcp-core-gaps.executor.ts) with the same service calls and permissions as the web routes.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (
  description: string,
  items: Record<string, unknown> = { type: 'string' },
) => ({
  type: 'array',
  description,
  items,
});
const O = (description: string) => ({
  type: 'object',
  description,
  additionalProperties: true,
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
const DESTRUCTIVE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: true,
};
const CONFIRM = B('Must be true (show the user what changes first)');

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_CORE_GAPS_TOOLS: McpToolDef[] = [
  // ── Inbox: call recordings ──
  tool(
    'delete_call_recording',
    'inbox.write',
    'Delete a call recording from a chat (the web trash button on a recording). Give noteId (the internal note that holds it, from list_call_recordings) or activityId (the call log row). The recording and its transcript go; the call itself stays logged. Who may manage that chat only. Needs confirm=true.',
    obj(
      {
        noteId: S('Recording note id'),
        activityId: S('Call activity id (instead of noteId)'),
        confirm: CONFIRM,
      },
      ['confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'reassign_call_recording',
    'inbox.write',
    'Move a call recording that landed on the wrong chat to the right one (conversationId, optionally leadId). Use after list_call_recordings shows a mismatch; show the user both chats first.',
    obj(
      {
        noteId: S('Recording note id'),
        conversationId: S('Chat the recording belongs to'),
        leadId: S('Lead of that chat (optional)'),
      },
      ['noteId', 'conversationId'],
    ),
    WRITE,
  ),
  tool(
    'repair_call_recordings',
    'inbox.write',
    "Find call recordings saved on a chat whose phone number does not match the call's number, and move them to the right chat. dryRun (default true) only lists them; show the list, then call again with dryRun=false. phone limits the scan to chats whose number ends with these digits.",
    obj({
      dryRun: B('true (default) = list only'),
      limit: N('Max recordings to check (default 200)'),
      phone: S('Only chats whose phone ends with these digits'),
    }),
    WRITE,
  ),

  // ── Leads ──
  tool(
    'seed_stage_progression_rules',
    'leads.write',
    'Add the ready-made stage progression rules (move a lead to the next stage when the AI sees a price ask, a visit, a quote…) for this org. Existing rules are kept (skipped). includeStoneTemplate / includeMarbleTemplate add the stone or marble trade sets. Owner / admin / manager.',
    obj({
      includeStoneTemplate: B('Add the stone trade rules'),
      includeMarbleTemplate: B('Add the marble trade rules'),
    }),
    WRITE,
  ),
  tool(
    'list_lead_linked_forms',
    'leads.read',
    'Operations forms that are linked to leads (a slip filled for a lead, e.g. a site visit form), with how many leads have entries. An agent sees only counts of their own leads.',
    obj({}),
    READ,
  ),

  // ── Products ──
  tool(
    'get_product_needs',
    'products.read',
    'What one product is still missing (no video, no photo of a type, no details…), as {need, label}. get_product_needs_counts gives the totals for every product.',
    obj({ productId: S('Product UUID') }, ['productId']),
    READ,
  ),
  tool(
    'retry_product_media_generation',
    'products.write',
    'Retry the failed photos of an AI photo run (get_product_media_generation_status runId). Costs the same credits per photo again (a few credits on the default model, about three times more on Pro): tell the user the count and cost and ask before calling. Needs the products and settings permissions, and AI photos on for the org.',
    obj({ runId: S('Generation run id') }, ['runId']),
    WRITE,
  ),
  tool(
    'backfill_product_embeddings',
    'products.write',
    'Queue the products whose search vectors are missing (or all with force=true) so photo and text product search find them. Runs in the background; returns how many were queued and whether photo (multimodal) search is on. force=true re-does every product and spends AI budget: ask first.',
    obj({
      force: B('true = re-embed every product, not only the missing ones'),
    }),
    WRITE,
  ),

  // ── Social ──
  tool(
    'refresh_social_competitors',
    'settings.write',
    'Fetch the latest public posts and follower counts of the competitor Instagram accounts set with update_social_competitors (the web Refresh). Returns the same view as get_social_competitors.',
    obj({}),
    WRITE,
  ),
  tool(
    'social_list_boosts',
    'settings.read',
    'Boosts (Meta ads) made from one social post: goal, budget, days, status and the ad ids. Make one with social_boost_post.',
    obj({ postId: S('Social post id') }, ['postId']),
    READ,
  ),

  // ── Documents ──
  tool(
    'upload_document_image',
    'settings.write',
    'Upload the logo or the signature printed on proformas and other documents (Documents → Settings). kind = logo | signature; fileData = base64 PNG / JPG with mimeType; firmId for one firm when the org has several (get_document_settings). Owner / admin.',
    obj(
      {
        kind: S('logo | signature', { enum: ['logo', 'signature'] }),
        fileData: S('Base64 image'),
        mimeType: S('image/png or image/jpeg'),
        fileName: S('File name (optional)'),
        firmId: S('Firm id (optional)'),
      },
      ['kind', 'fileData', 'mimeType'],
    ),
    WRITE,
  ),

  // ── Team ──
  tool(
    'save_member_config',
    'team.write',
    "Save a member's app setup (pages, home screen, buttons, AI helpers) as on Team → member → App setup. config = the whole setup from get_member_config with your changes (get_member_app_preview shows how it looks first). A member linked to a template stops following it for the keys you change. Owner / admin.",
    obj(
      {
        userId: S('Member user id'),
        config: O('Full member config (from get_member_config, edited)'),
      },
      ['userId', 'config'],
    ),
    WRITE,
  ),
  tool(
    'upload_org_logo',
    'settings.write',
    'Upload the company logo shown in the app, on the website and as the photo watermark (Settings → Business). base64Data = the image as base64, with mimeType.',
    obj(
      {
        base64Data: S('Base64 image'),
        mimeType: S('image/png, image/jpeg or image/webp'),
        fileName: S('File name (optional)'),
      },
      ['base64Data', 'mimeType'],
    ),
    WRITE,
  ),

  // ── WhatsApp numbers and groups ──
  tool(
    'get_whatsapp_instance_dependencies',
    'settings.read',
    'Before deleting a WhatsApp number: what still uses it (chats, broadcasts, follow-up campaigns, routing, status plans, members…) and which numbers it could be moved to.',
    obj({ instanceId: S('WhatsApp instance id (list_whatsapp_instances)') }, [
      'instanceId',
    ]),
    READ,
  ),
  tool(
    'delete_whatsapp_instance',
    'settings.write',
    'Delete a WhatsApp number from Leadhood. migrateToId moves its chats and settings to another number first (get_whatsapp_instance_dependencies). The phone is logged out. Owner / admin only; show the dependencies to the user and ask before calling with confirm=true.',
    obj(
      {
        instanceId: S('WhatsApp instance id'),
        migrateToId: S('Number that takes over its chats (optional)'),
        confirm: CONFIRM,
      },
      ['instanceId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'resume_group_action_run',
    'settings.write',
    'A WhatsApp group action that stopped to ask (list_group_action_runs status=needs_input): continue it, optionally with a correction (what the AI got wrong, e.g. "block no. is 1234, not 1243"). Owner / admin / manager of that group.',
    obj(
      {
        groupId: S('WhatsApp group id'),
        runId: S('Run id'),
        correction: S('What to change (max 2000 characters)'),
      },
      ['groupId', 'runId'],
    ),
    WRITE,
  ),

  // ── Broadcasts ──
  tool(
    'get_broadcast_delivery',
    'broadcasts.read',
    'Delivery details of one broadcast. view: breakdown (sent / delivered / read / failed / replied counts, default) | timeline (deliveries per minute) | recipients (with status failed | skipped | pending: who and why) | events (the send log, limit up to 500). Not for agents.',
    obj(
      {
        broadcastId: S('Broadcast id'),
        view: S('breakdown | timeline | recipients | events', {
          enum: ['breakdown', 'timeline', 'recipients', 'events'],
        }),
        status: S('For view=recipients: failed | skipped | pending', {
          enum: ['failed', 'skipped', 'pending'],
        }),
        limit: N('For view=events (default 100)'),
      },
      ['broadcastId'],
    ),
    READ,
  ),

  // ── Meta Ads / Instagram / Messenger connections ──
  tool(
    'get_meta_ads_connection',
    'meta.read',
    'The Meta Ads connection: enabled, ad account id, page id, sync interval, status, last sync and whether an access token is saved (the token is never shown).',
    obj({}),
    READ,
  ),
  tool(
    'update_meta_ads_connection',
    'meta.write',
    'Change the Meta Ads connection: enabled, adAccountId (act_…), pageId, syncIntervalMinutes, accessToken (a long-lived Meta token; only when the user gives it — never invent one). Fields left out keep their value. Owner / admin; then test_meta_ads_connection.',
    obj({
      enabled: B('Sync on / off'),
      adAccountId: S('Ad account id, e.g. act_123'),
      pageId: S('Facebook Page id'),
      syncIntervalMinutes: N('Minutes between syncs'),
      accessToken: S('Meta access token (only when the user gives it)'),
    }),
    WRITE,
  ),
  tool(
    'test_meta_ads_connection',
    'meta.write',
    'Check the saved Meta Ads token and ad account (calls Meta once) and update the connection status. Owner / admin.',
    obj({}),
    WRITE,
  ),
  tool(
    'sync_meta_catalog',
    'meta.write',
    'Send the products to the Meta (Facebook / Instagram / WhatsApp) catalogue now instead of waiting for the next sync (get_meta_catalog shows the setup and last result). Owner / admin.',
    obj({}),
    WRITE,
  ),
  tool(
    'connect_instagram_account',
    'settings.write',
    "Connect (or update) an Instagram business account for DMs with a Meta app's keys, as on Settings → Instagram: appId, appSecret, pageId, instagramAccountId, pageAccessToken. Use only keys the user gives you; a blank secret keeps the saved one. Secrets are never returned. Then generate_instagram_verify_token for the webhook. Owner / admin.",
    obj(
      {
        name: S('Name shown in Leadhood (default Instagram)'),
        appId: S('Meta app id'),
        appSecret: S('Meta app secret'),
        pageId: S('Facebook Page id linked to the Instagram account'),
        instagramAccountId: S('Instagram business account id'),
        pageAccessToken: S('Page access token'),
      },
      ['appId', 'pageId', 'instagramAccountId'],
    ),
    WRITE,
  ),
  tool(
    'delete_instagram_instance',
    'settings.write',
    'Remove an Instagram connection (DMs stop coming in; old chats stay). Owner / admin; needs confirm=true.',
    obj({ instanceId: S('From list_instagram_instances'), confirm: CONFIRM }, [
      'instanceId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'generate_instagram_verify_token',
    'settings.write',
    'Make a new webhook verify token for an Instagram connection, to paste in the Meta app → Webhooks with the callback URL. The old token stops working. Owner / admin.',
    obj({ instanceId: S('From list_instagram_instances') }, ['instanceId']),
    WRITE,
  ),
  tool(
    'connect_messenger_page',
    'settings.write',
    "Connect (or update) a Facebook Page for Messenger chats with a Meta app's keys, as on Settings → Messenger: appId, appSecret, pageId, pageAccessToken. Use only keys the user gives you; a blank secret keeps the saved one. Secrets are never returned. Then generate_messenger_verify_token. Owner / admin.",
    obj(
      {
        name: S('Name shown in Leadhood (default Facebook Messenger)'),
        appId: S('Meta app id'),
        appSecret: S('Meta app secret'),
        pageId: S('Facebook Page id'),
        pageAccessToken: S('Page access token'),
      },
      ['appId', 'pageId'],
    ),
    WRITE,
  ),
  tool(
    'delete_messenger_instance',
    'settings.write',
    'Remove a Messenger connection (Page messages stop coming in; old chats stay). Owner / admin; needs confirm=true.',
    obj({ instanceId: S('From list_messenger_instances'), confirm: CONFIRM }, [
      'instanceId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'generate_messenger_verify_token',
    'settings.write',
    'Make a new webhook verify token for a Messenger connection, to paste in the Meta app → Webhooks. The old token stops working. Owner / admin.',
    obj({ instanceId: S('From list_messenger_instances') }, ['instanceId']),
    WRITE,
  ),

  // ── Follow-ups ──
  tool(
    'test_followup_rule',
    'followups.read',
    'Before saving or switching on a follow-up rule ("Test rule"): how many open leads its trigger matches right now (trigger at least delayHours ago), with up to 5 of them; leads with an agent, campaign or other rule follow-up already planned are left out. condition: no_reply (our message is the last one, no answer) | proposal_sent (proforma sent or viewed, not accepted) | stage_change (value.stageId = in that stage; else any stage move) | buying_signal (AI score at least value.minScore, default 50) | custom_ai (always 0: the AI agent follows it itself). Once on, a rule only acts on events after that moment. Changes nothing. Not for agents.',
    obj(
      {
        condition: S('Trigger', {
          enum: [
            'stage_change',
            'buying_signal',
            'no_reply',
            'proposal_sent',
            'custom_ai',
          ],
        }),
        value: O('Trigger value: {stageId} / {days} / {minScore}'),
        delayHours: N('The rule wait in hours (default 24)'),
      },
      ['condition'],
    ),
    READ,
  ),
  tool(
    'preview_followup_campaign_query',
    'followups.read',
    'Before saving a follow-up campaign: how many leads (and a sample) a lead filter matches. leadQuery = the campaign lead query (stageIds, segmentIds, sources, lastMessage days…); filterSpec = an advanced filter from get_lead_filter_fields. Not for agents.',
    obj({
      leadQuery: O('Campaign lead query'),
      filterSpec: O('Advanced lead filter (optional)'),
    }),
    READ,
  ),
  tool(
    'get_followup_campaign_queues',
    'followups.read',
    'How many campaign follow-up messages are waiting to go out per WhatsApp number right now. Not for agents.',
    obj({}),
    READ,
  ),
  tool(
    'run_followup_open_lead_backfill',
    'followups.write',
    'Give every open lead with no follow-up planned its next follow-up (the Follow-up monitor backfill). dryRun (default true) only counts; show the count, then call with dryRun=false. batchSize = leads per run. Not for agents.',
    obj({
      dryRun: B('true (default) = count only'),
      batchSize: N('Leads per run (optional)'),
    }),
    WRITE,
  ),

  // ── Analytics ──
  tool(
    'get_command_center',
    'analytics.read',
    'The Command Center snapshot: leads, replies, calls, follow-ups, escalations and sales for the period (day = today, month = this month, year = this year, org time zone), plus what needs attention. An agent sees only their own numbers.',
    obj({
      period: S('day (default) | month | year', {
        enum: ['day', 'month', 'year'],
      }),
    }),
    READ,
  ),

  // ── Operations: stock ──
  tool(
    'list_ops_stock_units',
    'operations.read',
    'Units the stock uses (pcs, kg, sqft, box…), with their family and conversions.',
    obj({}),
    READ,
  ),
  tool(
    'create_ops_stock_unit',
    'operations.write',
    'Add a stock unit: code (e.g. "box"), label and family (count | weight | area | length | volume). Owner / admin / manager of Operations.',
    obj(
      {
        code: S('Unit code'),
        label: S('Name shown'),
        family: S('Unit family'),
      },
      ['code'],
    ),
    WRITE,
  ),
  tool(
    'delete_ops_stock_unit',
    'operations.write',
    'Remove a stock unit that is not in use. Needs confirm=true.',
    obj({ unitId: S('From list_ops_stock_units'), confirm: CONFIRM }, [
      'unitId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'create_ops_stock_receipt_form',
    'operations.write',
    'Make (or bring up to date) the "Stock receipt" form workers fill when goods come in; it adds to stock. Returns the form.',
    obj({}),
    WRITE,
  ),
  tool(
    'record_ops_stock_purchase',
    'operations.write',
    'Record goods bought: qty of a stock item at a rate (price per unit); stock goes up and the rate feeds the stock value. Show it to the user first.',
    obj(
      {
        itemId: S('Stock item id (list_ops_stock_items)'),
        qty: N('Quantity'),
        rate: N('Price per unit'),
        note: S('Note (optional)'),
      },
      ['itemId', 'qty', 'rate'],
    ),
    WRITE,
  ),
  tool(
    'preview_ops_stock_import',
    'operations.read',
    'Old slips of a form that were filled before it was linked to stock: the lines that would be booked (item, qty, unit, rate) per submission, to import with import_ops_stock_lines.',
    obj({ formId: S('Form id') }, ['formId']),
    READ,
  ),
  tool(
    'import_ops_stock_lines',
    'operations.write',
    'Book old slip lines into stock (from preview_ops_stock_import, edited if needed). Each line: submissionId, slot, itemId, qty, rate, optional unit and itemName. Show the lines to the user first.',
    obj(
      { formId: S('Form id'), lines: A('Lines to book', { type: 'object' }) },
      ['formId', 'lines'],
    ),
    WRITE,
  ),
  tool(
    'undo_ops_stock_import',
    'operations.write',
    'Take back one imported slip line (submissionId + slot) from stock.',
    obj({ submissionId: S('Submission id'), slot: S('Line slot') }, [
      'submissionId',
      'slot',
    ]),
    WRITE,
  ),

  // ── Operations: forms ──
  tool(
    'list_ops_worker_log',
    'operations.read',
    'Recent form activity of the floor workers (who filled which form, when). Owner / admin / manager of Operations.',
    obj({}),
    READ,
  ),
  tool(
    'list_deleted_ops_forms',
    'operations.read',
    'Forms that were deleted (still restorable), with when and by whom. Owner / admin / manager of Operations.',
    obj({}),
    READ,
  ),
  tool(
    'list_ops_lookup_filter_values',
    'operations.read',
    'The values a lookup question can be filtered by (the filter dropdown of a lookup into another form or master): key = the lookup field key.',
    obj({ formId: S('Form id'), key: S('Lookup field key') }, [
      'formId',
      'key',
    ]),
    READ,
  ),
];
