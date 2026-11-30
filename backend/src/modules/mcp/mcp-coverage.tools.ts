import {
  IMPORT_LEADS_DESCRIPTION,
  IMPORT_LEADS_SCHEMA,
  PRODUCT_FILE_SCHEMA,
  BROADCAST_CHANNEL_SCHEMA,
} from './mcp-upload.schemas.js';
/**
 * MCP coverage (audit: scripts/mcp-coverage-audit.py): tools for app features that had no MCP equivalent.
 * Dispatched by McpCoverageExecutor (mcp-coverage.executor.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { LIST_MERGE_SCHEMA } from './mcp-list-merge.util.js';
import { APP_LANGUAGES } from '../../shared/i18n/app-languages.js';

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

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_COVERAGE_TOOLS: McpToolDef[] = [
  tool(
    'get_lead_import_options',
    'leads.read',
    'Call BEFORE import_leads: live configured nurture segments/lead types and stages, allowed priorities, existing tags, permitted team members, field descriptions and import limits. Reuse existing segment labels and stage IDs; do not invent options. Sections requiring missing nurture.read/team.read scopes report permission needs instead of leaking data. Includes current stage/segment qualification keys, types and enum choices in orchestration.fieldsBySegment. Existing tags are discoverable but bulk import does not currently set native custom tags.',
    obj({
      stageId: S(
        'Optional selected pipeline stage UUID; otherwise default import stage',
      ),
      asCustomer: B('Return Won-customer stage fields'),
    }),
    READ,
  ),
  tool(
    'import_leads',
    'leads.write',
    IMPORT_LEADS_DESCRIPTION,
    IMPORT_LEADS_SCHEMA,
    WRITE,
  ),
  tool(
    'get_product_upload_settings',
    'products.read',
    'Product upload destination, write connection readiness and required EasyStone fields. Never returns credentials.',
    obj({}),
    READ,
  ),
  tool(
    'upload_product_media',
    'products.write',
    'Add ONE photo/video to an existing Leadhood product. Give EITHER fileUrl (public http(s) link — we download it) OR fileData (base64) with fileName + mimeType. Both are stored as files; the link or base64 is never saved. kind: omit for a product photo (the cover is the first product photo; only product photos drive photo search) or a key from get_product_media_settings for a typed photo. Mark AI-made images aiGenerated=true. For several files at product creation use create_product.files. Synced (EasyStone) products are read-only.',
    obj(
      {
        productId: S('Leadhood product UUID'),
        kind: S(
          'Photo type key: "product" (default) or a key from get_product_media_settings',
        ),
        fileUrl: S(
          'Public http(s) link — downloaded and stored as a file (max 20 MB photo / 100 MB video). Use this OR fileData',
        ),
        tags: A(
          "Scenes/tags — where the photo shows the product; prefer the type's suggested scenes (get_product_media_settings)",
        ),
        caption: S('Short caption shown with the photo (optional)'),
        aiGenerated: B('true if the image was made by AI'),
        ...PRODUCT_FILE_SCHEMA.properties,
      },
      ['productId'],
    ),
    WRITE,
  ),
  tool(
    'get_product_media_settings',
    'products.read',
    'Photo types this org created (besides the built-in "product" photos): key, label, description, optional scenes, whether the AI may send them; plus how the AI discloses AI-made photos, max such photos per reply and the optional generation style. There are no built-in industry types — use only what is returned. Call before uploading or generating typed photos.',
    obj({}),
    READ,
  ),
  tool(
    'update_product_media_settings',
    'settings.write',
    'Change photo types / AI photo rules (only the fields given). kinds merge into the saved photo types by key (a sent key updates that type, a new one is added; listRemove {"kinds": [keys]} removes, listReplace ["kinds"] saves the sent list as the whole list): each {key (keep it to keep existing photos on that type; omit for a new type), label, description (what the photos show — photos made with AI follow it), scenes[] optional, aiCanSend}. aiGeneratedDisclosure: caption_and_message (label in caption + AI says it in the reply) | caption | off. aiGeneratedLabel e.g. "Sample visualisation". maxPhotosPerReply 1–4. generationStyle: optional house style for AI-made photos. watermark: company logo {enabled (default for new AI photo runs), onSentPhotos (true = logo on EVERY photo sent to a customer — chat, AI replies, follow-ups — stamped at send time, saved photos stay clean; AI photos are then not stamped again), position top-left|top-right|bottom-left|bottom-right|center, sizePct 8–30 (% of photo width), opacity 30–100, margin small|medium|large} — only the fields given change; the logo itself is the one in Business Identity. Removing a type keeps its photos; they stop being sent until it is added back.',
    obj({
      kinds: A(
        'Photo types to add / change (merged by key; listRemove / listReplace)',
        { type: 'object' },
      ),
      aiGeneratedDisclosure: S('caption_and_message | caption | off'),
      aiGeneratedLabel: S('Words used to mark AI-made photos'),
      maxPhotosPerReply: N(
        'Most typed photos the AI attaches to one reply, 1–4',
      ),
      generationStyle: S('Optional style for AI-made photos (empty clears)'),
      watermark: {
        type: 'object',
        description:
          'Company logo watermark: {enabled, onSentPhotos, position, sizePct, opacity, margin}',
      },
      ...LIST_MERGE_SCHEMA,
    }),
    WRITE,
  ),
  tool(
    'list_product_media',
    'products.read',
    'Every photo/video of a product with id, url, kind (photo type), mediaType, tags, caption, aiGenerated, isCover, position. Product photos come first (cover first). id is null for a product photo that is only a pasted link.',
    obj({ productId: S('Product UUID'), kind: S('Only this photo type') }, [
      'productId',
    ]),
    READ,
  ),
  tool(
    'list_products_missing_media',
    'products.read',
    'Work list: active products with fewer than minCount photos of a type (optionally of one scene tag), each with referencePhotoUrl (its cover — use it as the reference when generating images), name, description, category and editable (false = synced, read-only). Page with offset while hasMore. Scenes come from the photo types of the org (get_product_media_settings), never assume an industry.',
    obj({
      kind: S('Photo type key (default: the first photo type of the org)'),
      tag: S('Only count photos with this scene/tag'),
      categoryId: S('Category UUID'),
      minCount: N('Wanted photos per product (default 1)'),
      includeInactive: B('Include inactive products'),
      limit: N('Page size, max 100 (default 25)'),
      offset: N('Skip this many'),
    }),
    READ,
  ),
  tool(
    'get_product_needs_counts',
    'products.read',
    'Product management work list: how many active products have no photo, no video, no photo of each photo type, no category, no price, empty required details; plus inactive and deleted counts. Each "need" key works as a search_products needs filter.',
    obj({}),
    READ,
  ),
  tool(
    'restore_product',
    'products.write',
    'Bring back a deleted product (it becomes active again). Find deleted ones with search_products trash=true.',
    obj({ productId: S('Product UUID') }, ['productId']),
    WRITE,
  ),
  tool(
    'get_product_history',
    'products.read',
    'Who changed what on a product, newest first: created / updated (field from → to) / deleted / restored / photo added, removed, changed, cover — with the user and web / mobile / mcp.',
    obj({ productId: S('Product UUID'), limit: N('Max lines (default 50)') }, [
      'productId',
    ]),
    READ,
  ),
  tool(
    'generate_product_media',
    'products.write',
    "Owner/admin only, and only when AI photos are on for the org. Make photos with AI in the background: products × photo types × scenes in ONE call. Each photo uses the product's cover photo as reference and the photo type's name + description (no prompt needed); a few credits per photo on the default model, about three times more on the Pro model (dryRun returns estimatedCostCredits for the org photo model). Target either productIds, or leave them out to pick active products that have no photos of each chosen type (categoryId / limit narrow it). ALWAYS call first with dryRun=true, show the user the photo count + cost, and start only after they agree. Returns runId — follow progress with get_product_media_generation_status.",
    obj(
      {
        plan: A(
          'What to make: [{ kind (photo type key from get_product_media_settings), scenes?: ["..."] (one photo per scene, max 6), count?: 1–4 (photos when no scenes) }] — several types in one call',
          { type: 'object' },
        ),
        productIds: A(
          'Products to make photos for (omit = products missing photos of each type)',
        ),
        onlyMissing: B(
          'With productIds: skip a type the product already has photos of',
        ),
        categoryIds: A(
          'Only products in these categories (when picking missing products)',
        ),
        limit: N(
          'Optional cap: at most this many products per type (cost control). Omit = all matching products',
        ),
        instructions: S(
          'Optional extra instructions for every photo of this run',
        ),
        watermark: {
          description:
            "Put the company logo on the photos (added by Leadhood, not drawn by the AI). true = the org's watermark settings (position/size/opacity from get_product_media_settings); or an object {position, sizePct, opacity, margin} to change them for this run. Omit = the org default (watermark.enabled). Needs a company logo in Business Identity.",
        },
        dryRun: B(
          'true = only return how many photos and the cost, start nothing',
        ),
      },
      ['plan'],
    ),
    WRITE,
  ),
  tool(
    'get_product_media_generation_status',
    'products.read',
    'AI photo runs. Without runId: recent runs with progress (total, done, failed, skipped, remaining, status). With runId: every photo of that run — product, photo type, scene, status, the made photo url or the error — to check the results.',
    obj({
      runId: S('Run id from generate_product_media'),
      limit: N('Recent runs to list (default 10)'),
    }),
    READ,
  ),
  tool(
    'cancel_product_media_generation',
    'products.write',
    'Owner/admin only. Stop a run: photos not started yet are skipped (not charged); ones being made finish.',
    obj(
      {
        runId: S('Run id'),
      },
      ['runId'],
    ),
    WRITE,
  ),
  tool(
    'update_product_media',
    'products.write',
    'Change one photo\'s type (kind), tags, caption, aiGenerated flag or position (order inside its type). Moving a photo into or out of "product" updates the product photos and re-builds its photo search vector automatically.',
    obj(
      {
        mediaId: S('Media id from list_product_media'),
        kind: S('New photo type key'),
        tags: A(
          'Scenes/tags to add (merged with the saved tags; listRemove {"tags": [...]} drops, listReplace ["tags"] replaces)',
        ),
        caption: S('Caption (empty clears)'),
        aiGenerated: B('Made by AI'),
        position: N('Order inside its type (0 first)'),
        ...LIST_MERGE_SCHEMA,
      },
      ['mediaId'],
    ),
    WRITE,
  ),
  // ── Marketing materials library (photos/videos the AI sends in followups + live chat) ───────
  tool(
    'list_marketing_materials',
    'products.read',
    'Marketing library: photos/videos with name, description, tags, active flag and how often the AI sent each.',
    obj({}),
    READ,
  ),
  tool(
    'upload_marketing_material',
    'products.write',
    'Add a photo/video to the marketing library. The AI may send active items to customers in followups and live replies when the name/description/tags fit.',
    obj(
      {
        name: S('Short name, also used as the caption'),
        description: S(
          'What it shows and when it should be sent — the AI matches on this',
        ),
        tags: A('Optional hints, e.g. "new lead", "Italian marble"'),
        isActive: B('AI may send it (default true)'),
        ...PRODUCT_FILE_SCHEMA.properties,
        fileUrl: S(
          'Public https link to the photo/video instead of fileData (we download and store the FILE; the link is not kept). Use this OR fileName + mimeType + fileData.',
        ),
      },
      ['name'],
    ),
    WRITE,
  ),
  tool(
    'update_marketing_material',
    'products.write',
    'Edit a marketing material (name, description, tags, active).',
    obj(
      {
        materialId: S('Marketing material UUID'),
        name: S('Name'),
        description: S('Description'),
        tags: A(
          'Tags to add (merged with the saved tags; listRemove {"tags": [...]} drops, listReplace ["tags"] replaces)',
        ),
        isActive: B('AI may send it'),
        ...LIST_MERGE_SCHEMA,
      },
      ['materialId'],
    ),
    WRITE,
  ),
  tool(
    'send_marketing_material',
    'inbox.write',
    "Send a marketing library photo/video into a customer chat now (as the calling user; agents only in their own leads' chats). Optional message text goes before the file; the caption is the material name.",
    obj(
      {
        materialId: S('Marketing material UUID'),
        conversationId: S('Conversation UUID'),
        message: S('Optional text sent before the file'),
      },
      ['materialId', 'conversationId'],
    ),
    WRITE,
  ),
  tool(
    'delete_marketing_material',
    'products.delete',
    'Delete a marketing material and its file. Requires confirm=true.',
    obj(
      { materialId: S('Marketing material UUID'), confirm: B('Must be true') },
      ['materialId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'list_broadcast_instances',
    'broadcasts.read',
    'Eligible Evolution numbers for broadcasts, with current limits and windows. provider=doubletick: the connected DoubleTick numbers instead (their templates: list_doubletick_templates).',
    obj({
      provider: S('evolution (default) | doubletick', {
        enum: ['evolution', 'doubletick'],
      }),
    }),
    READ,
  ),
  tool(
    'list_doubletick_templates',
    'settings.read',
    'Approved WhatsApp templates of an official WhatsApp number (DoubleTick or WhatsApp Cloud API), for pickers: name, language, category, body, header type and buttons.',
    obj({ instanceId: S('DoubleTick or WhatsApp Cloud API instance UUID') }, [
      'instanceId',
    ]),
    READ,
  ),
  tool(
    'list_meta_templates',
    'settings.read',
    'All message templates on a WhatsApp Cloud API number (Leadhood Meta app), with Meta review status (APPROVED / PENDING / REJECTED + reason), body, header, footer and buttons.',
    obj({ instanceId: S('WhatsApp Cloud API instance UUID') }, ['instanceId']),
    READ,
  ),
  tool(
    'create_meta_template',
    'settings.write',
    'Submit a new message template to Meta for review on a WhatsApp Cloud API number. Name is lowercased to a_z0_9 underscores. Body variables are {{1}}, {{2}}… and each needs an example value in bodyExamples. Starts as PENDING; check with list_meta_templates. Admins only.',
    obj(
      {
        instanceId: S('WhatsApp Cloud API instance UUID'),
        name: S('Template name, e.g. quotation_followup'),
        language: S('Language code, e.g. en, en_US, hi'),
        category: S('MARKETING, UTILITY or AUTHENTICATION', {
          enum: ['MARKETING', 'UTILITY', 'AUTHENTICATION'],
        }),
        bodyText: S('Body text with optional {{1}}, {{2}} variables'),
        bodyExamples: A('Example value for each body variable, in order'),
        headerText: S('Optional text header'),
        footerText: S('Optional footer'),
        quickReplies: A('Optional quick-reply button labels (max 10)'),
      },
      ['instanceId', 'name', 'language', 'category', 'bodyText'],
    ),
    WRITE,
  ),
  tool(
    'delete_meta_template',
    'settings.write',
    'Delete a message template (all languages of that name) from a WhatsApp Cloud API number. Requires confirm=true. Admins only.',
    obj(
      {
        instanceId: S('WhatsApp Cloud API instance UUID'),
        name: S('Template name'),
        confirm: B('Must be true'),
      },
      ['instanceId', 'name', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'get_whatsapp_template_options',
    'settings.read',
    'Call before creating or mapping templates: follow-up purposes, variable value sources (with the fallback sent when a lead has no value) and the official numbers (DoubleTick and WhatsApp Cloud API, see provider) templates can be made on.',
    obj({}),
    READ,
  ),
  tool(
    'set_template_product_fallback',
    'settings.write',
    'Org-wide product name a template writes for {{product}} when the lead has no product (e.g. "Marble / Granite", "Tiles", "Sofa sets"). Empty clears it: then the org\'s most common product category is used, and with no category the product is dropped where the sentence still reads ("your enquiry") or written as "product". A product right before "requirement" is always dropped. Max 60 characters; cannot contain "your requirement", "[Name]" or "nullxnull". Same as the web app: WhatsApp templates → Product when the lead has none. Admins only.',
    obj({ productFallback: S('Product text, or empty to reset') }),
    WRITE,
  ),
  tool(
    'list_whatsapp_templates',
    'settings.read',
    'Official WhatsApp templates (DoubleTick and WhatsApp Cloud API numbers) saved in Leadhood, all statuses: APPROVED / PENDING / REJECTED (+ reason) / PAUSED / DISABLED, category, quality score (Cloud API), body with {{variables}}, header, buttons, follow-up purpose, variable mapping and whether follow-ups send it automatically. Cloud API statuses update by webhook; run sync_whatsapp_templates for a fresh copy.',
    obj({
      instanceId: S(
        'DoubleTick or WhatsApp Cloud API instance UUID (optional)',
      ),
      status: S('APPROVED | PENDING | REJECTED | PAUSED'),
      purpose: S('Follow-up purpose key'),
    }),
    READ,
  ),
  tool(
    'sync_whatsapp_templates',
    'settings.write',
    'Pull every template and its review status from DoubleTick or Meta (WhatsApp Cloud API) for one number into Leadhood (keeps Leadhood purpose/mapping). Admins only.',
    obj({ instanceId: S('DoubleTick or WhatsApp Cloud API instance UUID') }, [
      'instanceId',
    ]),
    WRITE,
  ),
  tool(
    'create_whatsapp_template',
    'settings.write',
    'Submit a new template to Meta for review, on a DoubleTick or a WhatsApp Cloud API number. Body uses NAMED variables like {{customer_name}} and each needs an example in bodyExamples ({"customer_name":"Rahul"}); Cloud API numbers also take numbered {{1}}, {{2}} (examples {"1":"Rahul"}), never both kinds in one body. headerFormat IMAGE / VIDEO / DOCUMENT needs headerMediaUrl (public https sample; on Cloud API it is uploaded to Meta). Buttons: {type:"QUICK_REPLY",text}, {type:"URL",text,url} (Cloud API: a link ending in {{1}} needs example), {type:"PHONE_NUMBER",text,phoneNumber}, and on Cloud API {type:"COPY_CODE",example:"SAVE10"}. One template per language: create the same name again with another language code for a language variant. Body must not start or end with a variable. UTILITY must be about something the customer did (enquiry, quote, visit, order) or Meta moves it to MARKETING (costs more). Starts PENDING. Set purpose + autoFollowup=true so window-closed follow-ups can send it once approved. Admins only.',
    obj(
      {
        instanceId: S('DoubleTick instance UUID'),
        name: S('Template name, e.g. quotation_followup_v1'),
        language: S('Language code, default en'),
        category: S('UTILITY or MARKETING', { enum: ['UTILITY', 'MARKETING'] }),
        bodyText: S('Body with {{named}} variables, max 1024 chars'),
        bodyExamples: O('Example value per variable name'),
        headerFormat: S('TEXT | IMAGE | VIDEO | DOCUMENT (optional)'),
        headerText: S('Text header (max 60)'),
        headerMediaUrl: S(
          'Public https link for a media header (also sent with each message)',
        ),
        footerText: S('Footer (max 60)'),
        buttons: A(
          'Buttons: {type: QUICK_REPLY|URL|PHONE_NUMBER, text, url?, phoneNumber?}',
          { type: 'object', additionalProperties: true },
        ),
        purpose: S(
          'Follow-up purpose: enquiry_followup, quote_reminder, visit_reminder, catalogue_followup, sample_followup, order_update, payment_reminder, general_checkin',
        ),
        variableMap: O(
          'Where each variable gets its value: customer_name, first_name, company, product, agent_name, business_name, or static:<text>',
        ),
        autoFollowup: B('Follow-ups may send it automatically once approved'),
        allowCategoryUpdate: B(
          'Let Meta re-categorise instead of rejecting (default true)',
        ),
      },
      ['instanceId', 'name', 'category', 'bodyText'],
    ),
    WRITE,
  ),
  tool(
    'edit_whatsapp_template',
    'settings.write',
    "Change a template's content and resubmit it to Meta (status goes back to PENDING), e.g. after a rejection. Name and language cannot change. Admins only.",
    obj(
      {
        templateId: S('Leadhood template UUID from list_whatsapp_templates'),
        category: S('UTILITY or MARKETING', { enum: ['UTILITY', 'MARKETING'] }),
        bodyText: S('Body with {{named}} variables'),
        bodyExamples: O('Example value per variable name'),
        headerFormat: S('TEXT | IMAGE | VIDEO | DOCUMENT'),
        headerText: S('Text header'),
        headerMediaUrl: S('Media header link'),
        footerText: S('Footer'),
        buttons: A('Buttons', { type: 'object', additionalProperties: true }),
        purpose: S('Follow-up purpose'),
        variableMap: O('Variable → value source'),
        autoFollowup: B('Auto follow-up'),
      },
      ['templateId', 'category', 'bodyText'],
    ),
    WRITE,
  ),
  tool(
    'update_whatsapp_template_settings',
    'settings.write',
    'Leadhood-only template settings, no Meta review: follow-up purpose (enquiry_followup, quote_reminder, visit_reminder, catalogue_followup, sample_followup, order_update, payment_reminder, general_checkin; null = not for follow-ups), variableMap (customer_name, first_name, company, product, agent_name, business_name, or static:<text>), autoFollowup, headerMediaUrl. Admins only.',
    obj(
      {
        templateId: S('Leadhood template UUID'),
        purpose: S('Purpose key or empty to clear'),
        variableMap: O('Variable → value source'),
        autoFollowup: B('Follow-ups may send it'),
        headerMediaUrl: S('Media header link'),
      },
      ['templateId'],
    ),
    WRITE,
  ),
  tool(
    'delete_whatsapp_template',
    'settings.write',
    'Delete a template (all languages of that name) from DoubleTick or Meta (WhatsApp Cloud API) and Leadhood. Requires confirm=true. Admins only.',
    obj(
      { templateId: S('Leadhood template UUID'), confirm: B('Must be true') },
      ['templateId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'send_whatsapp_template',
    'inbox.write',
    "Send an APPROVED official WhatsApp template into a customer chat now (the only way to reach a customer on a DoubleTick or WhatsApp Cloud API number after 24h without their message). Variables fill from the lead; pass values to override by variable name. Charged by Meta per send. Agents only in their own leads' chats.",
    obj(
      {
        templateId: S('Leadhood template UUID (status APPROVED)'),
        conversationId: S('Conversation UUID'),
        values: O('Optional value per variable name'),
      },
      ['templateId', 'conversationId'],
    ),
    WRITE,
  ),
  tool(
    'broadcast_template',
    'broadcasts.write',
    'Queue a template broadcast to explicit lead IDs through the selected connected official WhatsApp number (DoubleTick or WhatsApp Cloud API). Sends immediately without broadcast working-hour scheduling. For customer-local working hours use create_broadcast with broadcastType=doubletick_template, channel startTime/endTime and timezoneMode=customer_phone, then start_broadcast. Use list_doubletick_templates first; 1–1000 leads per call, batch larger audiences. Returns queued count and per-lead failures.',
    obj(
      {
        leadIds: {
          type: 'array',
          minItems: 1,
          maxItems: 1000,
          items: S('Lead UUID', { format: 'uuid' }),
        },
        content: S('Template message text'),
        templateName: S('Approved DoubleTick template name'),
        whatsappInstanceId: S('DoubleTick instance UUID'),
        templateLanguage: S('Template language code (default en)'),
        templateBodyVars: A('Template body placeholder values, in order'),
      },
      ['leadIds', 'content', 'templateName', 'whatsappInstanceId'],
    ),
    WRITE,
  ),

  // ── Catalogs (WhatsApp catalogue / shareable collections) ─────────────────────────────────────
  tool(
    'create_catalog',
    'products.write',
    'Create a product catalog. Optionally seed it with a category or product ids.',
    obj(
      {
        name: S('Name'),
        description: S('Description'),
        isPublic: B('Public link'),
        categoryId: S('Seed with every active product of this category'),
        productIds: A('Seed with these product UUIDs'),
      },
      ['name'],
    ),
    WRITE,
  ),
  tool(
    'update_catalog',
    'products.write',
    'Edit a catalog (name, description, public, active).',
    obj(
      {
        catalogId: S('Catalog UUID'),
        name: S('Name'),
        description: S('Description'),
        isPublic: B('Public link'),
        isActive: B('Active'),
      },
      ['catalogId'],
    ),
    WRITE,
  ),
  tool(
    'delete_catalog',
    'products.delete',
    'Delete a catalog. Requires confirm=true.',
    obj({ catalogId: S('Catalog UUID'), confirm: B('Must be true') }, [
      'catalogId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'add_catalog_products',
    'products.write',
    'Add products to a catalog — by productIds and/or every active product of categoryId.',
    obj(
      {
        catalogId: S('Catalog UUID'),
        productIds: A('Product UUIDs'),
        categoryId: S('Add all products of this category'),
      },
      ['catalogId'],
    ),
    WRITE,
  ),
  tool(
    'remove_catalog_product',
    'products.write',
    'Remove one product from a catalog.',
    obj({ catalogId: S('Catalog UUID'), productId: S('Product UUID') }, [
      'catalogId',
      'productId',
    ]),
    WRITE,
  ),
  tool(
    'get_catalog_sync_status',
    'products.read',
    'External catalog sync (EasyStone/Meili mirror) status: last run, counts, errors.',
    obj({}),
    READ,
  ),
  tool(
    'sync_catalog',
    'products.write',
    'Start an external catalog sync now.',
    obj({}),
    WRITE,
  ),

  // ── Leads: AI filter, saved filters, visit, products, enquiry, AI facts ───────────────────────
  tool(
    'ai_filter_leads',
    'leads.read',
    'Find leads with a plain-language filter ("hot leads from Jaipur with no reply in 3 days"). execute=false returns the parsed filter only.',
    obj(
      {
        query: S('What to find (2–500 chars)'),
        execute: B('Run the search (default true)'),
      },
      ['query'],
    ),
    READ,
  ),
  tool(
    'list_lead_filter_presets',
    'leads.read',
    'Saved lead filters (own + shared).',
    obj({}),
    READ,
  ),
  tool(
    'create_lead_filter_preset',
    'leads.write',
    'Save a lead filter. filterSpec = the filter object from ai_filter_leads (execute=false).',
    obj(
      {
        name: S('Preset name'),
        filterSpec: O('Filter object'),
        isShared: B('Visible to the team'),
      },
      ['name', 'filterSpec'],
    ),
    WRITE,
  ),
  tool(
    'delete_lead_filter_preset',
    'leads.write',
    'Delete a saved lead filter. Requires confirm=true.',
    obj({ presetId: S('Preset id'), confirm: B('Must be true') }, [
      'presetId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'set_lead_products',
    'leads.write',
    'Set the products a lead is interested in (replaces the list).',
    obj(
      {
        leadId: S('Lead UUID'),
        products: A('Items {productId, quantity≥1}', {
          type: 'object',
          properties: { productId: S('Product UUID'), quantity: N('Quantity') },
          required: ['productId', 'quantity'],
        }),
      },
      ['leadId', 'products'],
    ),
    WRITE,
  ),
  tool(
    'create_lead_enquiry',
    'leads.write',
    'Add a product enquiry to a lead (product the customer asked for, maybe not in catalog).',
    obj(
      {
        leadId: S('Lead UUID'),
        requestedName: S('What the customer asked for'),
        quantity: N('Quantity'),
        unit: S('Unit (sqft, …)'),
        timeline: S('When needed'),
        productId: S('Matching catalog product UUID'),
      },
      ['leadId', 'requestedName'],
    ),
    WRITE,
  ),
  tool(
    'set_lead_field_values',
    'leads.write',
    'Set or clear Lead Fields on one lead (keys from get_lead_fields; old names accepted). name / phone / email / company update the lead record; every other field is saved as agent-confirmed, so the AI never overwrites it. null or "" clears a field. Returns the lead with its resolved leadFields.',
    obj(
      {
        leadId: S('Lead UUID'),
        values: {
          type: 'object',
          description: 'Lead Fields key → value (null clears)',
          additionalProperties: true,
        },
      },
      ['leadId', 'values'],
    ),
    WRITE,
  ),
  tool(
    'resolve_lead_field_conflict',
    'leads.write',
    'Settle a "Form says X, chat says Y" conflict on a lead: AI extraction never overwrites a value from a form or a person, it saves the pair instead (get_lead → fieldConflicts). pick: kept (the saved form / person value), proposed (the other value; saved agent-confirmed) or dismiss (clear the conflict, change nothing).',
    obj(
      {
        leadId: S('Lead UUID'),
        key: S('Field key from fieldConflicts'),
        pick: S('kept | proposed | dismiss'),
      },
      ['leadId', 'key', 'pick'],
    ),
    WRITE,
  ),
  tool(
    'update_lead_ai_facts',
    'leads.write',
    'Correct qualification facts on a lead (null clears a fact). Prefer set_lead_field_values, which takes any Lead Fields key.',
    obj(
      {
        leadId: S('Lead UUID'),
        contact_name: S('Contact name'),
        budget: S('Budget'),
        location: S('Location'),
        timeline: S('Timeline'),
        property_type: S('Property type'),
        quantity_sqft: S('Quantity in sq ft'),
      },
      ['leadId'],
    ),
    WRITE,
  ),
  tool(
    'get_sourcing_queue',
    'enquiries.read',
    'Enquiries waiting for sourcing (products customers want that we must source).',
    obj({}),
    READ,
  ),
  tool(
    'get_lead_field_insights',
    'leads.read',
    'How complete lead data is per field (qualification coverage).',
    obj({}),
    READ,
  ),

  // ── Pipeline stages ───────────────────────────────────────────────────────────────────────────
  tool(
    'reorder_lead_stages',
    'leads.write',
    'Set the order of pipeline stages.',
    obj(
      {
        stages: A('Items {id, order}', {
          type: 'object',
          properties: { id: S('Stage id'), order: N('Position') },
          required: ['id', 'order'],
        }),
      },
      ['stages'],
    ),
    WRITE,
  ),
  tool(
    'list_stage_progression_rules',
    'leads.read',
    'Rules that move leads between stages automatically.',
    obj({}),
    READ,
  ),
  tool(
    'get_stage_progression_stats',
    'leads.read',
    'How often each auto stage-move rule fired.',
    obj({}),
    READ,
  ),
  tool(
    'create_stage_progression_rule',
    'leads.write',
    'Create an auto stage-move rule. trigger: first_customer_reply | memory_qualified | sales_intent | nurture_intent | keyword_any | artifact_sent (a PI was sent) | artifact_accepted (a PI was accepted, unless its PI format has its own stage on accept) | artifact_rejected (a sent PI was marked rejected) | outcome.',
    obj(
      {
        toStageSlug: S('Target stage slug'),
        fromStageSlug: S('Only from this stage (optional)'),
        trigger: S('Trigger'),
        config: O('Trigger config (e.g. {keywords:[…]})'),
        minConfidence: S('low | medium | high'),
        priority: N('Priority'),
        enabled: B('Enabled'),
        forwardOnly: B('Never move backwards'),
      },
      ['toStageSlug', 'trigger'],
    ),
    WRITE,
  ),
  tool(
    'update_stage_progression_rule',
    'leads.write',
    'Edit an auto stage-move rule (only given fields).',
    obj(
      {
        ruleId: S('Rule id'),
        toStageSlug: S('Target stage slug'),
        fromStageSlug: S('From stage slug'),
        trigger: S('Trigger'),
        config: O('Trigger config'),
        minConfidence: S('low | medium | high'),
        priority: N('Priority'),
        enabled: B('Enabled'),
        forwardOnly: B('Never move backwards'),
      },
      ['ruleId'],
    ),
    WRITE,
  ),
  tool(
    'disable_stage_progression_rule',
    'leads.write',
    'Turn off an auto stage-move rule.',
    obj({ ruleId: S('Rule id') }, ['ruleId']),
    WRITE,
  ),

  // ── Follow-ups (managers; agents get "forbidden" like in the app) ─────────────────────────────
  tool(
    'get_followup_buckets',
    'followups.read',
    'Silent open leads and scheduled auto follow-ups per bucket (hot / warm / cold).',
    obj({}),
    READ,
  ),
  tool(
    'list_followup_rules',
    'followups.read',
    'Automatic follow-up rules with liveSince (when it started running; null on an active rule = saved before rules ran: update it with isActive=true to start it). Rules run every 15 minutes: an open lead whose trigger happened after the rule was switched on (liveSince) and at least delayHours ago gets ONE follow-up per event (no_reply: once per silence), sent through the normal follow-up checks; old chats are never followed up and leads with an agent, campaign or other rule follow-up already planned are left alone.',
    obj({}),
    READ,
  ),
  tool(
    'create_followup_rule',
    'followups.write',
    'Create an automatic follow-up rule. triggerCondition: no_reply | proposal_sent | stage_change (triggerValue.stageId optional) | buying_signal (triggerValue.minScore, default 50) | custom_ai (left to the AI agent; schedules nothing). messageTemplate may use {{customerName}}, {{agentName}}, {{productInterest}}; empty = the AI writes it. aiAssisted=false sends the template as written (banned words still checked). Rules run every 15 minutes: an open lead whose trigger happened after the rule was switched on (liveSince) and at least delayHours ago gets ONE follow-up per event (no_reply: once per silence), sent through the normal follow-up checks; old chats are never followed up and leads with an agent, campaign or other rule follow-up already planned are left alone. Run test_followup_rule first and show the user how many leads it reaches before saving.',
    obj(
      {
        ruleName: S('Name'),
        triggerCondition: S('Trigger condition key'),
        triggerValue: O('Trigger value'),
        delayHours: N('Delay in hours (default 24)'),
        messageTemplate: S('Message template'),
        aiAssisted: B('AI writes the message (default true)'),
        isActive: B('Active'),
        priority: N('Priority (default 50)'),
      },
      ['ruleName', 'triggerCondition'],
    ),
    WRITE,
  ),
  tool(
    'update_followup_rule',
    'followups.write',
    'Edit a follow-up rule (only given fields). isActive=false stops it; switching it on (or saving an active rule that never ran) starts it from now, never on old chats.',
    obj(
      {
        ruleId: S('Rule id'),
        ruleName: S('Name'),
        triggerCondition: S('Trigger condition key'),
        triggerValue: O('Trigger value'),
        delayHours: N('Delay in hours'),
        messageTemplate: S('Message template'),
        aiAssisted: B('AI writes the message'),
        isActive: B('Active'),
        priority: N('Priority'),
      },
      ['ruleId'],
    ),
    WRITE,
  ),
  tool(
    'delete_followup_rule',
    'followups.delete',
    'Delete a follow-up rule. Requires confirm=true.',
    obj({ ruleId: S('Rule id'), confirm: B('Must be true') }, [
      'ruleId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'get_followup_campaign_settings',
    'followups.read',
    'Follow-up audience: campaign_only or all_leads.',
    obj({}),
    READ,
  ),
  tool(
    'update_followup_campaign_settings',
    'followups.write',
    'Set follow-up audience: campaign_only (only leads in campaigns) or all_leads.',
    obj({ followupAudience: S('campaign_only | all_leads') }, [
      'followupAudience',
    ]),
    WRITE,
  ),
  tool(
    'create_followup_campaign',
    'followups.write',
    'Create a follow-up campaign: which leads (leadQuery or filterSpec from ai_filter_leads) get which products (productSource products+productIds, or category+categoryId). Active campaigns start right away.',
    obj(
      {
        name: S('Name'),
        isActive: B('Active'),
        priority: N('Priority'),
        leadQuery: O('Lead filter (stageId, tag, search, startDate, …)'),
        filterSpec: O('AI filter spec'),
        productSource: S('products | category'),
        productIds: A('Product UUIDs'),
        categoryId: S('Category UUID'),
        maxFollowupsPerLead: N('Max follow-ups per lead'),
        gapMinutes: N('Gap between follow-ups (minutes)'),
        channel: S(
          "whatsapp (default) | email: send an email template to the lead's email instead",
        ),
        emailTemplateId: S(
          'Email template id for channel=email (list_email_templates)',
        ),
      },
      ['name', 'productSource'],
    ),
    WRITE,
  ),
  tool(
    'update_followup_campaign',
    'followups.write',
    'Edit a follow-up campaign (only given fields).',
    obj(
      {
        campaignId: S('Campaign id'),
        name: S('Name'),
        isActive: B('Active'),
        priority: N('Priority'),
        leadQuery: O('Lead filter'),
        filterSpec: O('AI filter spec'),
        productSource: S('products | category'),
        productIds: A('Product UUIDs'),
        categoryId: S('Category UUID'),
        maxFollowupsPerLead: N('Max per lead'),
        gapMinutes: N('Gap minutes'),
        channel: S('whatsapp | email'),
        emailTemplateId: S('Email template id for channel=email'),
      },
      ['campaignId'],
    ),
    WRITE,
  ),
  tool(
    'delete_followup_campaign',
    'followups.delete',
    'Delete a follow-up campaign. Requires confirm=true.',
    obj({ campaignId: S('Campaign id'), confirm: B('Must be true') }, [
      'campaignId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'preview_followup_campaign',
    'followups.read',
    'Which leads a campaign would reach and what it would send.',
    obj({ campaignId: S('Campaign id') }, ['campaignId']),
    READ,
  ),
  tool(
    'kickoff_followup_campaign',
    'followups.write',
    'Start sending an active campaign now.',
    obj({ campaignId: S('Campaign id') }, ['campaignId']),
    WRITE,
  ),
  tool(
    'get_cold_leads',
    'followups.read',
    'Leads gone silent (follow-up monitor), with filters.',
    obj({
      page: N('Page'),
      limit: N('Page size'),
      sort: S('Sort'),
      stage: S('Stage'),
      channel: S('Channel'),
      bucket: S(
        'never_scheduled (follow-ups never started) | chain_broke (follow-ups done, none next) | outbound_only (customer never wrote)',
      ),
      chainReason: S(
        'chain_broke only: broken | stopped, or one reason — broken: number_followups_off, window_blocked, unexplained; stopped: closed_stage, stop_label, ladder_finished, cold_bucket, handed_to_agent, not_a_customer, bot_only, campaign_only, channel_off, template_limit, personal_number, blocked',
      ),
      silentMinHours: N('Silent at least N hours'),
      followupCountMin: N('Min follow-ups sent'),
      followupCountMax: N('Max follow-ups sent'),
      waitingOnAi: B('Waiting on AI'),
      search: S('Search'),
    }),
    READ,
  ),
  tool(
    'bulk_nudge_cold_leads',
    'followups.write',
    'Send a follow-up now to these silent leads.',
    obj({ leadIds: A('Lead UUIDs') }, ['leadIds']),
    WRITE,
  ),
  tool(
    'get_followup',
    'followups.read',
    'One follow-up.',
    obj({ followupId: S('Follow-up id') }, ['followupId']),
    READ,
  ),
  tool(
    'update_followup',
    'followups.write',
    'Edit a scheduled follow-up: subject, message, due time, assignee.',
    obj(
      {
        followupId: S('Follow-up id'),
        subject: S('Subject'),
        plannedMessage: S('Message to send'),
        dueAt: S('ISO date-time'),
        assignedToId: S('User UUID'),
      },
      ['followupId'],
    ),
    WRITE,
  ),

  // ── Inbox ─────────────────────────────────────────────────────────────────────────────────────
  tool(
    'list_inbox_labels',
    'inbox.read',
    'The label list chats can be tagged with.',
    obj({}),
    READ,
  ),
  tool(
    'get_ai_stop_labels',
    'inbox.read',
    'Chat labels that switch the AI off for a chat (e.g. "Auto-Reply", "Non-Stone Business"): no AI reply, no handoff / holding message, no follow-ups while the label is on.',
    obj({}),
    READ,
  ),
  tool(
    'update_ai_stop_labels',
    'inbox.write',
    'Add / remove AI stop labels: sent labels merge into the saved list (by text, ignoring case); listRemove {"labels": [...]} removes, listReplace ["labels"] saves the sent list as the whole list. Chats that already carry one of these labels get the AI switched off now; adding such a label to a chat later does the same, removing it turns the AI back on (only if the label had turned it off). Matching ignores case.',
    obj({
      labels: A('Label names to add (merged by text)'),
      ...LIST_MERGE_SCHEMA,
    }),
    WRITE,
  ),
  tool(
    'get_paused_reply_ignore_words',
    'inbox.read',
    'Words that, alone, never open a task when a customer writes on an AI-paused chat (greetings, thanks, devotional wishes such as "good morning", "jai shri ram"). Short answers like "yes" / "ok" / "haan" are not on the default list. Returns the list, whether it is the built-in default, the default list, and ackTaskOnlyAfterQuestion (default true: a bare "ok" / "ji" / "theek hai" opens a task only when our last message — a person or the AI, not a template / follow-up — asked a question or asked to confirm; otherwise it is logged on the lead timeline as skipped).',
    obj({}),
    READ,
  ),
  tool(
    'update_paused_reply_ignore_words',
    'inbox.write',
    'Add / remove paused-chat ignore words: sent words merge into the saved list (by text, ignoring case); listRemove {"words": [...]} removes, listReplace ["words"] saves the sent list as the whole list (one word per entry; a message made only of these words, emoji or punctuation opens no task). Pass reset=true to go back to the built-in default list. ackTaskOnlyAfterQuestion (true / false) sets whether a bare acknowledgement ("ok", "ji", "theek hai") opens a task only after our question; fields not sent stay as saved.',
    obj({
      words: A('Words to ignore (merged by text)'),
      reset: B('Go back to the default list'),
      ackTaskOnlyAfterQuestion: B(
        'Acknowledgement opens a task only when our last message asked a question (default true)',
      ),
      ...LIST_MERGE_SCHEMA,
    }),
    WRITE,
  ),
  tool(
    'update_inbox_labels',
    'inbox.write',
    'Add / remove org tags (the tags chats and leads can carry): sent tags merge into the saved list (by text, ignoring case); listRemove {"labels": [...]} removes, listReplace ["labels"] saves the sent list as the whole list. Owner / admin only — other members can only pick tags from this list.',
    obj({ labels: A('Tags to add (merged by text)'), ...LIST_MERGE_SCHEMA }),
    WRITE,
  ),
  tool(
    'get_quick_notes',
    'inbox.read',
    'Preset texts agents pick when adding an internal note (call outcomes such as "Call not received").',
    obj({}),
    READ,
  ),
  tool(
    'update_quick_notes',
    'inbox.write',
    'Add / remove quick-note presets shown in the internal note box: sent notes merge into the saved list (by text, ignoring case); listRemove {"notes": [...]} removes, listReplace ["notes"] saves the sent list as the whole list. Owner / admin only.',
    obj({
      notes: A('Note texts to add (merged by text)'),
      ...LIST_MERGE_SCHEMA,
    }),
    WRITE,
  ),
  tool(
    'get_conversation_notes',
    'inbox.read',
    'Internal notes on a chat (newest first).',
    obj(
      {
        conversationId: S('Conversation UUID'),
        limit: N('How many'),
        before: S('ISO date-time cursor'),
      },
      ['conversationId'],
    ),
    READ,
  ),
  tool(
    'mark_conversation_read',
    'inbox.write',
    'Mark a chat as read.',
    obj({ conversationId: S('Conversation UUID') }, ['conversationId']),
    WRITE,
  ),
  tool(
    'retry_failed_message',
    'inbox.write',
    'Resend a message that failed to send.',
    obj(
      { conversationId: S('Conversation UUID'), messageId: S('Message UUID') },
      ['conversationId', 'messageId'],
    ),
    WRITE,
  ),
  tool(
    'list_blocked_conversations',
    'inbox.read',
    'Blocked chats.',
    obj({}),
    READ,
  ),
  tool(
    'get_conversation_facets',
    'inbox.read',
    "Counts behind the inbox filters for the chats matching the given filters: all, byStatus (open / snoozed / closed / unread / newAssigned), byLabel, byStage, byAiStatus, byEscalation, byPhoneCountry, byAssignee, bySegment, bySource (lead source), byWhatsappInstance, byCallBucket, withVisits (chats that filled the org's Ad ROI visit form), byFilledForm (forms linked to leads: [{ formId, name, isVisitForm, count }] — pass formId as filledFormId), and byCity — top 100 cities of the chat's lead as [{ value, label, count }] (pass value as city to search_conversations) plus cityMissing (no city known, value __na__). City counts ignore the city filter itself so every city option stays visible.",
    obj({
      search: S('Phone / name'),
      status: S('open | snoozed | closed | unread'),
      aiStatus: S('active | paused_by_human | paused_by_system (CSV)'),
      assignedUserId: S('Agent UUID(s) or unassigned, CSV'),
      channel: S('whatsapp | instagram | messenger'),
      label: S('Tag(s), comma-separated'),
      stageId: S('Lead stage UUID(s), comma-separated'),
      segmentId: S('Nurture segment UUID(s), comma-separated'),
      originInstanceId: S(
        'Lead Source option id(s), CSV (see list_lead_sources)',
      ),
      phoneCountryCode: S('Calling code(s) such as 91,971, or __na__, CSV'),
      city: {
        anyOf: [
          { type: 'string' },
          { type: 'array', items: { type: 'string' } },
        ],
        description:
          'City name(s) / byCity values — string, CSV or array; __na__ = not known',
      },
      filters: S('Lead filter spec JSON, same as search_leads'),
      filledFormId: S(
        'Operations Form UUID(s), CSV: chats whose lead filled one of them (byFilledForm formId)',
      ),
      followupDue: S(
        "Next follow-up of the chat's lead, in the org day: today | overdue (before today) | due (today or overdue) | later | none (no follow-up planned)",
      ),
    }),
    READ,
  ),

  // ── Tasks ─────────────────────────────────────────────────────────────────────────────────────
  tool(
    'list_lead_sources',
    'leads.read',
    'The Lead Source options used by every filter: Manual / Import / IndiaMART / Meta form ad / Meta click-to-WhatsApp ad (with lead counts) plus each WhatsApp number and Instagram / Messenger page. Pass an id as instanceId (leads) or originInstanceId (inbox, tasks).',
    obj({}),
    READ,
  ),
  tool(
    'get_lead_source_breakdown',
    'leads.read',
    'How many NEW leads came from where in a period (org time): total, Meta ads total, and per source (WhatsApp, Meta form ad, Meta click-to-WhatsApp ad, IndiaMART, Instagram, Messenger, website, import, manual, …) with count and %. Counts leads created in the period (not last activity). Use it for "how many leads today / yesterday / this week / this month, and from where?" and "how many Meta / IndiaMART leads?". period: today | yesterday | this_week | last_7_days | this_month | last_month | last_30_days; or from / to (YYYY-MM-DD, both inclusive). An agent sees only their own leads.',
    obj({
      period: S('today | yesterday | this_week | last_7_days | this_month | last_month | last_30_days (default today)'),
      from: S('First day YYYY-MM-DD (org time), instead of period'),
      to: S('Last day YYYY-MM-DD (org time, inclusive)'),
    }),
    READ,
  ),
  tool('list_task_categories', 'tasks.read', 'Task categories.', obj({}), READ),
  tool(
    'update_task_categories',
    'tasks.write',
    'Add / remove task categories (managers only): sent names merge into the saved list (by text, ignoring case); listRemove {"categories": [...]} removes, listReplace ["categories"] saves the sent list as the whole list.',
    obj({
      categories: A('Category names to add (merged by text)'),
      ...LIST_MERGE_SCHEMA,
    }),
    WRITE,
  ),
  tool(
    'update_task_remarks',
    'tasks.write',
    'Set remarks on a task.',
    obj({ taskId: S('Task id'), remarks: S('Remarks') }, ['taskId', 'remarks']),
    WRITE,
  ),

  // ── Team / organization ───────────────────────────────────────────────────────────────────────
  tool(
    'list_members',
    'team.read',
    'Organization members (name, role, WhatsApp, reports-to). Managers see their team.',
    obj({}),
    READ,
  ),
  tool(
    'get_assignable_agents',
    'team.read',
    'People leads / chats can be assigned to.',
    obj({}),
    READ,
  ),
  tool(
    'get_member_whatsapp_instances',
    'team.read',
    'WhatsApp numbers a member can use.',
    obj({ userId: S('Member user UUID') }, ['userId']),
    READ,
  ),
  tool(
    'set_member_whatsapp_instances',
    'team.write',
    'Set which WhatsApp numbers a member can use (replaces the list).',
    obj(
      {
        userId: S('Member user UUID'),
        instanceIds: A('WhatsApp instance UUIDs'),
      },
      ['userId', 'instanceIds'],
    ),
    WRITE,
  ),
  tool(
    'bulk_add_team_members',
    'team.write',
    'Owner / admin (Settings → Team & Roles → Quick add): add up to 50 people at once from name + phone number, with an optional designation (job title) and manager (reportsToUserId) per person. Everyone in one call gets the same role (agent by default) and the same password; a new person logs in with their phone number + that password, and someone who already has a login with that number joins as they are. Each row is added on its own: the result lists added and failed rows with the reason (bad number, already in the team, plan limit). Show the list to the owner and confirm before calling.',
    obj(
      {
        members: A(
          'People to add: [{ name, phone (with country code; 10 digits = India), designation?, reportsToUserId? (manager user UUID from list_members) }]',
        ),
        role: S('agent | manager | admin (default agent)'),
        password: S('Password for every new login (min 6 characters); tell it to the people added'),
      },
      ['members', 'password'],
    ),
    WRITE,
  ),
  tool(
    'update_member',
    'team.write',
    'Edit a member: name, email, WhatsApp number, default escalation / sourcing agent, visible sections, reports-to, product / marketing upload access.',
    obj(
      {
        userId: S('Member user UUID'),
        name: S('Name'),
        email: S('Email'),
        whatsappNumber: S('WhatsApp number (messages go here)'),
        extraWhatsappNumbers: A(
          'Other WhatsApp numbers of this member (office SIM, second phone), max 5; they identify the member in groups and call recordings, never receive messages. Replaces the list; [] clears.',
        ),
        isDefaultEscalationAgent: B('Default escalation agent'),
        isSourcingAgent: B('Sourcing agent'),
        allowedNavSections: A(
          'Old way to set what they may open (null = all); prefer app.drawer/app.tabs, which replace it. Setting it resets drawer and tabs.',
        ),
        reportsToUserId: S('Manager user UUID'),
        canSeeUnassigned: B('Admin can see unassigned leads (owner only)'),
        skipDeviceHealthGate: B(
          'Let this agent past the phone health gate (owner only)',
        ),
        grantedPermissions: A(
          'Upload access for a manager or agent (owner/admin only): manage_products, manage_marketing. [] removes both.',
        ),
        app: O(
          'What the mobile app does for this member (owner/admin): captureCalls (call log + recordings + call permissions), canChangeCallSync, dailyTarget (daily "Target yourself" popup), onboardingTour, landingPage (auto or one of their phone pages; custom-dashboards opens straight in when they have one), drawer (side menu pages, phone + web; [] = only profile and logout), tabs (phone bottom tabs from inbox, calls, tasks, customers, in bar order; [] = no bar, else 2-4). What the member may open is derived from drawer + tabs + Tasks settings. Pages (ids): inbox, calls, call-recordings, call-report, leads, customers, followups, broadcast, enquiries, escalations, whatsapp-groups, meta-ads, vendors, tasks, forms (Forms & FMS), calendar, products, catalogs, categories, photo-gallery, marketing, social, website, dashboard, custom-dashboards, performance, notifications, automation, settings. Tasks page: tasksKinds (agent = Sales lead tasks, delegation, fms, checklist, help_slip), tasksScope (own | team; agents always own), tasksStartTab (all or a kind) and tasksStartSegment (today | overdue | upcoming) = where Tasks opens (unset = where they left it), tasksGroupBy (step | person | late | chain | none) = how the FMS / Checklist / Delegation / Help slip lists of the team are grouped for them (unset = the org or chain default), tasksFilters (priority, assignee, sort, category, salesKind, leadSource, leadType, stage, engagement, intent, delivery, tag, silent, budget, channel, whatsappNumber, phoneCountry, escalationReason, workGroup, step, fmsSearch, itemSearch; unset = all that fit), tasksTools (score, plan, missingInfo, personal, bulk; unset = all). inboxCard = what each Inbox chat card shows besides the customer name, on phone + web: list of phone (number under the name), priority (dot), stage, leadType, quantity, timeline, city, channel (WhatsApp number), source, calls (call counts), visits, replyPending, task (task status), followup (next follow-up), assignee (owners/managers only), lastMessage, tags; unset = all but phone; [] = name only. tasksCard = what each Tasks card shows besides title, due status and buttons, per task kind: object {agent|delegation|fms|checklist|help_slip: [part ids]}. Parts: priority, details (summary/description), remarks, doneNote, assignee on every kind; category on delegation; source, channel, phone (lead name + phone), leadType, quantity, timeline, calls, tags, brief (Customer said / Do this), closesHint on agent only. Only the kinds you send change; { kind: null } puts that kind back to all its parts, tasksCard: null puts every kind back; [] = only title + status. get_member_config returns catalogue.inboxCardFields / catalogue.taskCardFields (ids, labels, kinds) and preview.cards (what their cards show now). aiAgent (true = AI Agent staff assistant on: the phone opens on it, web + phone menus show it first; default off; owner/admin only). AI Agent switches (owner/admin; unset = default): aiAgentPanel (AI tab in Inbox / leads; default = aiAgent), aiAgentCallAssist (prep strip + post-call sheet; default true), aiAgentGhostReply (suggested reply in the composer; default true), aiAgentSendDirect (a reply the AI writes in chat is sent at once instead of a Send / Edit draft; default false), aiAgentNudgesPerDay (0–5; unset = the org dailyInterjections), aiAgentCoaching (weekly coaching digest, private to the member; default false), aiAgentVoice (default true), aiAgentMotion (full | less | off), aiAgentSounds (default true), aiAgentQuiet ({ kind: { until: ISO } }, "Fewer like this"; merged by kind, { kind: null } removes one), aiAgentSkipPrepUntil (ISO; no prep strip until then), aiAgentSchedules (member overrides { edition | wrapup | nightlyPrep | coachPrecompute | nudge.<kind>: { on, until? } }, merged by key, { key: null } removes one). aiAgentBrief (Morning Brief setup, replaced whole here: prefer update_member_brief, which merges; get_member_brief shows it). A manager may set aiAgentSchedules, aiAgentQuiet and aiAgentBrief for members of their own team only. aiAgentMeta (who set each key) is server-written and read-only (get_member_config). inboxCard and tasksCard are owner/admin only; the owner may set their own. null = back to default; keys left out stay.',
        ),
        workLanguage: S(
          'Task Engine language for this member: english | hinglish | hindi; null = org default',
        ),
        designation: S('Job title in this org, e.g. "Sales executive" (max 80 characters); null or "" removes it'),
      },
      ['userId'],
    ),
    WRITE,
  ),
  tool(
    'update_my_agent_settings',
    'team.write',
    'Change your own AI Agent switches (any member, own account only): aiAgentSounds (true/false), aiAgentMotion (full | less | off; the phone\'s reduce-motion setting always wins), aiAgentVoice (true/false), aiAgentQuiet ({ kind: { until: ISO } } = "Fewer like this" for that nudge kind, at most 7 days ahead; { kind: null } ends it; merged by kind), aiAgentSkipPrepUntil (ISO time; no call-prep strip until then; null clears). Everything else (schedules, send without preview, nudges per day) is set by the owner/admin. Returns your app config.',
    obj({ app: O('Your own AI Agent switches (keys above only)') }, ['app']),
    WRITE,
  ),
  tool(
    'get_member_config',
    'team.read',
    "One member's whole setup — side menu, bottom tabs, landing page, Tasks page settings, Inbox / Tasks card parts (inboxCard, tasksCard), what they may open (access), upload access, phone health gate, call capture, daily target popup, tour, landing page, work language, every AI Agent switch (aiAgent*, plus aiAgentMeta = who set each, read-only) — the template they follow (and keys changed by hand), and a preview of their mobile app (tabs, side menu, what happens on first open and every day).",
    obj({ userId: S('Member user UUID') }, ['userId']),
    READ,
  ),
  tool(
    'get_member_app_preview',
    'team.read',
    "Preview the mobile app for a member with unsaved changes (config: same keys as save_member_template's config), or for a template config without userId (role: agent by default).",
    obj({
      userId: S('Member user UUID (omit for a template draft)'),
      config: O('Draft config keys'),
      role: S('Role for a template preview: agent | manager | admin'),
    }),
    READ,
  ),
  tool(
    'list_member_templates',
    'team.read',
    'Member setup templates (sections, upload access, app behaviour) and who follows each.',
    obj({}),
    READ,
  ),
  tool(
    'save_member_template',
    'team.write',
    'Create (no id) or update a member setup template. config keys: drawer, tabs, landingPage, tasksKinds, tasksScope, tasksStartTab, tasksStartSegment, tasksGroupBy, tasksFilters, tasksTools, inboxCard, tasksCard, aiAgent and the AI Agent switches aiAgentPanel, aiAgentCallAssist, aiAgentGhostReply, aiAgentSendDirect, aiAgentNudgesPerDay, aiAgentCoaching, aiAgentVoice, aiAgentMotion, aiAgentSounds, aiAgentSchedules, aiAgentBrief (the Morning Brief setup: sections, custom, time, days, length, note, memberCanEdit — shape as in update_member_brief) (see update_member app; a template never copies aiAgentQuiet, aiAgentSkipPrepUntil or the order a member set on their own brief), grantedPermissions, healthGate, captureCalls, canChangeCallSync, dailyTarget, onboardingTour, workLanguage; allowedNavSections is the old way (drawer/tabs replace it). Updating config re-applies it to every member following it, except keys changed by hand on a member. To start from the current setup of a member, pass fromUserId when creating.',
    obj({
      id: S('Template UUID to update'),
      name: S('Template name'),
      description: S('What it is for'),
      config: O('Member setup'),
      fromUserId: S(
        'Create only: copy this member user UUID setup first (config keys override it)',
      ),
    }),
    WRITE,
  ),
  tool(
    'delete_member_template',
    'team.write',
    'Delete a member setup template. Members keep their setup and stop following it. Requires confirm=true.',
    obj({ id: S('Template UUID'), confirm: B('Must be true') }, [
      'id',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'apply_member_template',
    'team.write',
    'Members follow a template and take all its values (their own hand changes are dropped). Returns applied and failed members.',
    obj({ templateId: S('Template UUID'), userIds: A('Member user UUIDs') }, [
      'templateId',
      'userIds',
    ]),
    WRITE,
  ),
  tool(
    'reset_member_to_template',
    'team.write',
    "Put a member's hand-changed keys back to their template's values (keys omitted = all).",
    obj({ userId: S('Member user UUID'), keys: A('Config keys to reset') }, [
      'userId',
    ]),
    WRITE,
  ),
  tool(
    'detach_member_template',
    'team.write',
    'A member stops following their template and keeps their current setup.',
    obj({ userId: S('Member user UUID') }, ['userId']),
    WRITE,
  ),
  tool(
    'change_member_role',
    'team.write',
    'Change a member role: owner | admin | manager | agent.',
    obj(
      {
        userId: S('Member user UUID'),
        role: S('owner | admin | manager | agent'),
      },
      ['userId', 'role'],
    ),
    WRITE,
  ),
  tool(
    'remove_member',
    'team.write',
    'Remove a member from the organization. mode soft (keep history, default) or hard. Requires confirm=true.',
    obj(
      {
        userId: S('Member user UUID'),
        mode: S('soft | hard'),
        confirm: B('Must be true'),
      },
      ['userId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'block_member',
    'team.write',
    "Block a member's access to this organization while you decide who gets their leads and chats: they are signed out, cannot log in or use the app here, get no live updates and no new leads. Nothing they own moves. Owner (or admin for managers/agents). Requires confirm=true. Undo with unblock_member.",
    obj(
      {
        userId: S('Member user UUID'),
        reason: S('Why (shown to the team)'),
        confirm: B('Must be true'),
      },
      ['userId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'unblock_member',
    'team.write',
    'Give a blocked member their access to this organization back.',
    obj({ userId: S('Member user UUID') }, ['userId']),
    WRITE,
  ),
  tool(
    'suspend_user',
    'team.write',
    'Suspend (or un-suspend) a member’s login.',
    obj({ userId: S('Member user UUID') }, ['userId']),
    WRITE,
  ),
  tool(
    'get_team_activity',
    'team.read',
    'Team activity log (logins, role changes, …).',
    obj({}),
    READ,
  ),
  tool(
    'get_org_settings',
    'settings.read',
    'Organization settings: business profile, timezone, business hours, country code, product sharing, escalation SLA / routing / auto pool, notifications, workflow, enabled modules. API keys and integration secrets are never returned.',
    obj({}),
    READ,
  ),
  tool(
    'set_task_brief_language',
    'settings.write',
    'Language of the task-card brief ("Customer said / Do this") the AI writes for agents: english | hinglish (Hindi in Roman letters) | hindi (Devanagari) | russian | chinese | vietnamese | arabic | turkish | spanish | portuguese | french | indonesian. Applies to new briefs; use rewrite_task_briefs to redo the open tasks.',
    obj(
      {
        language: {
          type: 'string',
          enum: [...APP_LANGUAGES],
          description: 'An app language',
        },
      },
      ['language'],
    ),
    WRITE,
  ),
  tool(
    'set_ops_menu_names',
    'settings.write',
    'Rename the web Operations menu for the whole team (Ops settings → Names). names maps an entry id to its new name (max 40 chars); an empty string or a missing id keeps the default name, and the given map REPLACES the saved one. Ids: section (the "Operations" heading), sec-work, sec-watch, sec-setup (sub-headings), ops-planning, ops-kaam-do, ops-follow-up, ops-forms, ops-ek-nazar, ops-stock, ops-records, ops-workflows, ops-buttons, ops-people, ops-settings. get_org_settings shows the current opsNavLabels.',
    obj(
      {
        names: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Entry id → new name',
        },
      },
      ['names'],
    ),
    WRITE,
  ),
  tool(
    'set_ad_roi_visit_form',
    'settings.write',
    'Pick the Operations Form that counts as a customer visit (Ad ROI funnel Visited / cost per visit, lead Visited chip, inbox visit count, call report). Only its slips linked to a lead (phone question with linkToLead) count. formId null clears it. get_org_settings shows the current adRoiVisitFormId.',
    obj(
      {
        formId: {
          type: ['string', 'null'],
          description: 'Operations Form UUID, or null to clear',
        },
      },
      ['formId'],
    ),
    WRITE,
  ),
  tool(
    'rewrite_task_briefs',
    'settings.write',
    'Rewrite the briefs of all open tasks in the current task brief language (AI call per task; runs in the background, a few minutes). statusOnly=true returns progress {status, done, total, failed} without starting.',
    obj({ statusOnly: B('Only return progress') }),
    WRITE,
  ),
  tool(
    'list_ai_provider_waiting',
    'leads.read',
    'Leads whose AI is parked because the AI provider kept failing (quota / 429 / outage) after all retries (10 fast in the client, then whole-reply retries for ~4h). Not human escalations. Also returns the last resume job (status, resumed / failed counts). Same scope as the Leads page banner.',
    obj({}),
    READ,
  ),
  tool(
    'resume_ai_provider_waiting',
    'leads.write',
    'Resume AI on provider-waiting leads (after credits are recharged / the provider recovered) — the Leads page "Resume" button. Runs in the background; poll list_ai_provider_waiting for resumeJob progress. Optional leadIds to resume only some; limit caps how many (default 200). Old chats get an AI reply to their last message, so check the list first.',
    obj({
      leadIds: A('Only these lead UUIDs'),
      limit: N('Max leads to resume (default 200)'),
    }),
    WRITE,
  ),
  // AI provider / models / keys (owner request 2026-10-30): keys are write-only, never returned.
  tool(
    'get_ai_model_settings',
    'settings.read',
    'AI provider and models for this org (Settings → AI): provider, model, lowEffortModel, embeddingModel, imageModel (AI product photos) + imageModelInUse, transcription, fallback provider/model, providerKeys (which providers have a saved key + hint), serviceModels (each service, its jobs, and the provider + model it runs on; unset = Claude Haiku 5.5 when a Claude key is saved, else the main one). Photos, audio, embeddings and AI photos always run on Gemini. API keys are never returned — only saved / hint. Owner/admin.',
    obj({}),
    READ,
  ),
  tool(
    'list_ai_models',
    'settings.read',
    "Model ids the org's saved key can use, to pick valid values for update_ai_model_settings. provider: openai | gemini | groq | claude | self_hosted (default: the org's provider). purpose: chat (default) | transcription (Gemini) | image (Gemini photo models; uses whichever saved key is Gemini). Owner/admin.",
    obj({
      provider: S('openai | gemini | groq | claude | self_hosted'),
      purpose: S('chat | transcription | image', {
        enum: ['chat', 'transcription', 'image'],
      }),
    }),
    READ,
  ),
  tool(
    'update_ai_model_settings',
    'settings.write',
    'Set up the AI: provider, API keys, models, models per service, fallback (same as Settings → AI; only the fields given change). providerKeys saves one key per provider ({ claude: "sk-…", gemini: "…" }; null removes one) — a service can then run on any provider with a saved key. serviceModels picks the provider + model per service (replies, checks, decisions, extraction, tasks, calls, marketing, video_scripts, assistant, web_capture), merged by service; { replies: null } = back to the main model. assistant = the members\' AI Agent (staff copilot: chat, drafts, Autopilot, call summaries, coaching): with no saved route it keeps running on Gemini (assistantModel) exactly as before; saving { assistant: { provider: "claude", model: "claude-haiku-5-5", effort: "low" } } moves it to Claude Haiku. Photos the Agent reads stay on Gemini (photoReadModel). Keep a Gemini key: photos, audio, embeddings and AI photos always use it. A new apiKey / fallbackApiKey is tested with its provider first and refused if the provider rejects it; it is stored and never shown again (not even here or in logs). Empty string or null on a model = back to its default. Changing embeddingModel needs confirmEmbeddingChange=true: product / knowledge search then needs "Re-embed now" in Settings → AI (costs AI budget). imageModel = Gemini model for AI product photos (list_ai_models purpose=image); a different model can change the cost per photo. photoReadModel = Gemini model that READS photos (WhatsApp group photos, handwritten sheets, product photo descriptions, customer photos in paused chats); empty = the lowEffortModel. A stronger model (e.g. gemini-3.5-flash) reads handwriting better, costs more per photo. Owner/admin.',
    obj({
      provider: S(
        'Main AI provider: openai | gemini | groq | claude | self_hosted',
        { enum: ['openai', 'gemini', 'groq', 'claude', 'self_hosted'] },
      ),
      apiKey: S('API key for the main provider (write-only)'),
      baseUrl: S('Server URL for self_hosted (http/https)'),
      model: S('Main chat model id'),
      lowEffortModel: S('Cheaper model for simple steps; empty = default'),
      embeddingModel: S('Embedding model id; needs confirmEmbeddingChange'),
      confirmEmbeddingChange: B(
        'true = yes, change the embedding model (search needs a re-embed after)',
      ),
      imageModel: S(
        'Gemini photo model id (gemini-…image…); empty = gemini-2.5-flash-image',
      ),
      studioImageModel: S(
        'Gemini picture model for Video Studio B-roll pictures (list_ai_models purpose=image); empty = the default studio image model',
      ),
      photoReadModel: S(
        'Gemini model id that reads photos (list_ai_models); empty = lowEffortModel',
      ),
      assistantModel: S(
        "Gemini model id for the members' AI Agent while serviceModels.assistant is unset and no Claude key is saved; empty = gemini-3.1-flash-lite",
      ),
      transcriptionEnabled: B('Turn voice-note transcription on/off'),
      transcriptionModel: S(
        'Gemini transcription model id (list_ai_models purpose=transcription)',
      ),
      fallbackEnabled: B('Use the fallback provider when the main one fails'),
      fallbackProvider: S('openai | gemini | groq | claude | self_hosted', {
        enum: ['openai', 'gemini', 'groq', 'claude', 'self_hosted'],
      }),
      fallbackApiKey: S('API key for the fallback provider (write-only)'),
      fallbackBaseUrl: S('Server URL for a self_hosted fallback'),
      fallbackModel: S('Fallback model id'),
      providerKeys: O(
        'Key per provider, e.g. { "claude": "sk-ant-…" }; null removes it. Video Studio clip and voice providers use the same map: fal, replicate, runway, elevenlabs. Each new key is tested first (write-only)',
      ),
      serviceModels: O(
        'Per service { provider, model, effort? }, e.g. { "replies": { "provider": "claude", "model": "claude-haiku-5-5", "effort": "low" } }; null = the default: Claude Haiku 5.5 when a Claude key is saved (text runs on Claude; Gemini only reads photos and audio), else the main model. effort (Claude only): low (default, cheapest) | medium | high. Services: replies, checks, decisions, extraction, tasks, calls, marketing, video_scripts (spoken scripts for HeyGen avatar videos; unset = the marketing route), assistant (the members\' AI Agent; unset = Gemini as before), web_capture (which IndiaMART BuyLeads to buy for the Leadhood Capture extension; unset = main model, effort low)',
      ),
    }),
    WRITE,
  ),
  // Voice notes / call recordings → text, and the lead AI panel (2026-10-30).
  tool(
    'get_transcription_backfill_status',
    'settings.read',
    'Old voice notes and call recordings still without text (pendingChat / pendingCalls) and the progress of a running transcription backfill (Settings → AI → Transcribe old audio). Owner/admin.',
    obj({}),
    READ,
  ),
  tool(
    'start_transcription_backfill',
    'settings.write',
    'Transcribe old voice notes / call recordings that have no text yet. Costs AI budget per file: call get_transcription_backfill_status first, tell the owner the count, then call with confirm=true. Needs transcription on (update_ai_model_settings transcriptionEnabled). Runs in the background; poll get_transcription_backfill_status. Owner/admin.',
    obj(
      {
        type: S('all (default) | calls | chat', {
          enum: ['all', 'calls', 'chat'],
        }),
        limit: N('Most files in this run (1–5000; default: all pending)'),
        confirm: B('Must be true — this spends AI budget'),
      },
      ['confirm'],
    ),
    WRITE,
  ),
  tool(
    'cancel_transcription_backfill',
    'settings.write',
    'Stop a running transcription backfill. Owner/admin.',
    obj({}),
    WRITE,
  ),
  tool(
    'list_stt_models',
    'calls.read',
    'Speech-to-text models for transcribe_call_recording (id, provider, whether it is available on the server). Local models run only on the phone / browser.',
    obj({}),
    READ,
  ),
  tool(
    'transcribe_call_recording',
    'calls.read',
    'Turn one call recording into text on the server (the call report "Transcribe" button). Same access as get_call_recording (agents: only their own leads). modelId from list_stt_models; empty = the org\'s OpenAI / Groq Whisper. save=true also saves it as the recording\'s transcript (like save_call_transcript). Costs AI budget.',
    obj(
      {
        noteId: S('Recording note UUID from list_call_recordings'),
        modelId: S('STT model id (list_stt_models); empty = server Whisper'),
        save: B('Save the text as the recording transcript (default false)'),
      },
      ['noteId'],
    ),
    WRITE,
  ),
  tool(
    'get_lead_ai_state',
    'leads.read',
    'What the AI knows and plans for one lead (the AI panel on the lead / inbox): stage + exit criteria, segment, extracted facts, missing info, next step. Same access as get_lead.',
    obj({ leadId: S('Lead UUID') }, ['leadId']),
    READ,
  ),
  tool(
    'get_webmcp_settings',
    'settings.read',
    'Browser AI (WebMCP) — Settings → Live Connect: enabled = the dashboard hands Leadhood tools to the AI agent built into the browser (Chrome), which works as the logged-in person with their own permissions; allowChanges = also tools that change data (create / update / send), each confirmed with the person. Delete tools are never shown to the browser AI.',
    obj({}),
    READ,
  ),
  tool(
    'update_webmcp_settings',
    'settings.write',
    'Turn Browser AI (WebMCP) on/off, or allow it to change data (owner/admin; only the fields given change). Off by default.',
    obj({
      enabled: B('Show Leadhood tools to the browser AI agent'),
      allowChanges: B('Also tools that change data (never delete)'),
    }),
    WRITE,
  ),
  tool(
    'list_org_phone_numbers',
    'settings.read',
    "Organization Phone Numbers: the org's own numbers that Leadhood never treats as customers (no lead, no chat, no AI reply, no call recording / call log): team members' WhatsApp numbers, connected WhatsApp numbers, and extra numbers (office lines, family, suppliers…) with labels.",
    obj({}),
    READ,
  ),
  tool(
    'update_org_phone_numbers',
    'settings.write',
    "Add or remove EXTRA organization numbers (owner/admin). Team members' numbers are edited on the member (update_member whatsappNumber) and connected WhatsApp numbers are included automatically. " +
      'Pass add:[{phone, label}] and/or remove:[phone]. From then on those numbers never create leads/chats/AI replies/call logs; for newly added numbers their existing chats, leads and tasks are hidden like Block contact (result.hidden says how many); for removed numbers what they hid comes back unless another org number has it (result.restored). Confirm with the user before adding numbers that have chats.',
    obj({
      add: A('Numbers to add', {
        type: 'object',
        properties: {
          phone: S('Phone with country code, e.g. 919876543210'),
          label: S('Who it is, e.g. "Office landline"'),
        },
        required: ['phone'],
      }),
      remove: A(
        'Phones to remove (any format; a bare 10-digit number matches any country code)',
      ),
    }),
    WRITE,
  ),
  tool(
    'cleanup_org_phone_numbers',
    'settings.write',
    "Clean up existing chats and leads of ALL current organization numbers (team members' main + extra WhatsApp numbers, connected WhatsApp numbers, extra numbers; owner/admin). " +
      'Their chats, leads and tasks are hidden like Block contact (soft delete; removing the number later brings them back). Pass dryRun:true first to only count (result.conversations / result.leads), then confirm with the user before running it for real.',
    obj({ dryRun: B('Only count what would be hidden; change nothing') }),
    WRITE,
  ),
  tool(
    'get_task_load',
    'escalations.read',
    "Today's task load: each agent's daily task cap, automatic sales tasks given today (still open, done), overflow in / out, who is at cap, skipped (blocked, on leave, outside hours), plus totals (given, done, open, overflow, fallback assignee, open unassigned). Every count uses one window: today in the org time zone from windowStart (local midnight, or when the cap was switched on later today) to now. Settings: org default cap / working hours and per-member overrides.",
    obj({}),
    READ,
  ),
  tool(
    'update_task_load_settings',
    'escalations.write',
    'Set the daily task cap. When an agent has had that many automatic sales tasks today, new ones go to another calling agent (escalation pool, called today, or in a routing rule; active ones first, then fewest open, then round robin); the lead keeps its owner. dailyCap = org default (0 or null = no cap); workStart / workEnd = default working hours (HH:MM, org timezone). members = { "<userId>": { dailyCap, workStart, workEnd } } merged by user id; null for a member removes their override. Only given keys change.',
    obj({
      dailyCap: N('Org default daily cap (0 / null = no cap)'),
      workStart: S('Default work start HH:MM'),
      workEnd: S('Default work end HH:MM'),
      members: O(
        'Per-member overrides by user id: { dailyCap, workStart, workEnd } or null',
      ),
    }),
    WRITE,
  ),
  tool(
    'get_escalation_pool_today',
    'escalations.read',
    "Today's escalation pool: manual + auto agents, queue, open per agent.",
    obj({}),
    READ,
  ),
  tool(
    'list_work_targets',
    'reports.read',
    'Daily / weekly work targets (agents see their own).',
    obj({
      periodType: S('day | week | month (default day)'),
      from: S('Period date YYYY-MM-DD'),
      userId: S('Only this member'),
    }),
    READ,
  ),

  // ── Reports (scoped like the app: agents see themselves, managers their team) ─────────────────
  tool(
    'get_agent_activity',
    'reports.read',
    'Agent activity dashboard (calls, messages, photos, stage moves…) for a date range ≤ 90 days.',
    obj(
      {
        from: S('ISO date'),
        to: S('ISO date'),
        agentId: S('Only this agent'),
        granularity: S('hour | day | week'),
        durationBucket: S('Call duration bucket'),
      },
      ['from', 'to'],
    ),
    READ,
  ),
  tool(
    'get_agent_activity_details',
    'reports.read',
    'The rows behind one activity metric (drill-down).',
    obj(
      {
        from: S('ISO date'),
        to: S('ISO date'),
        metric: S('Metric key from get_agent_activity'),
        agentId: S('Agent'),
        bucket: S('Bucket'),
        granularity: S('Granularity'),
        hour: S('Hour'),
        day: S('Day'),
        page: N('Page'),
        limit: N('Page size'),
        durationBucket: S('Call duration bucket'),
      },
      ['from', 'to', 'metric'],
    ),
    READ,
  ),
  tool(
    'get_team_pulse_details',
    'reports.read',
    'Team pulse list: stage_changes | photos_sent | tag_updates | lead_type_changes | leads_touched.',
    obj(
      {
        list: S('Which list'),
        from: S('ISO date'),
        to: S('ISO date'),
        agentId: S('Agent'),
        page: N('Page'),
        limit: N('Page size'),
        search: S('Search'),
      },
      ['list', 'from', 'to'],
    ),
    READ,
  ),
  tool(
    'get_agent_logs',
    'reports.read',
    "One agent's activity log (agents: only their own).",
    obj(
      {
        agentId: S('Agent user UUID'),
        from: S('ISO date'),
        to: S('ISO date'),
        page: N('Page'),
        limit: N('Page size'),
        eventType: S('Event type'),
      },
      ['agentId', 'from', 'to'],
    ),
    READ,
  ),
  tool(
    'get_call_report_leads',
    'calls.read',
    'Leads with calls (call report).',
    obj({ search: S('Search'), limit: N('Limit'), offset: N('Offset') }),
    READ,
  ),
  tool(
    'get_lead_calls',
    'calls.read',
    'All calls of one lead (with recordings / transcripts).',
    obj({ leadId: S('Lead UUID'), conversationId: S('Conversation UUID') }, [
      'leadId',
    ]),
    READ,
  ),
  tool(
    'save_call_transcript',
    'calls.read',
    'Save / correct the transcript of a call recording.',
    obj({ noteId: S('Recording note id'), transcript: S('Transcript text') }, [
      'noteId',
      'transcript',
    ]),
    WRITE,
  ),

  // ── AI rules (learning reviews), usage ────────────────────────────────────────────────────────
  tool(
    'list_ai_rule_reviews',
    'ai.read',
    'AI rules the AI proposed from conversations, waiting for approval.',
    obj({}),
    READ,
  ),
  tool(
    'create_ai_rule_review',
    'ai.write',
    'Queue an AI behaviour-rule change for the owner to approve in Leadhood (AI Brain → pending). Nothing changes until approved; approving applies it at once. action: create (new rule) | update (replace text of targetRuleId — prefer this over a new rule) | merge (update targetRuleId and switch off mergeRuleIds) | deactivate (switch off targetRuleId + mergeRuleIds). Read list_ai_behavior_rules first and pass real rule ids. Approving refuses an update/merge when the target rule was edited after the proposal. Each proposal gets checks (shown to the owner): always-on rule count vs the limit (maxCoreRules; a create/update that would exceed it is refused — merge instead), the 5 most similar active rules and conflicts / duplicates among them. Run check_rule_conflicts first and prefer update / merge over a new rule.',
    obj(
      {
        action: S('create | update | merge | deactivate', {
          enum: ['create', 'update', 'merge', 'deactivate'],
        }),
        ruleName: S(
          'Rule name (create: required; update/merge: optional new name)',
        ),
        proposedRule: S('Full final rule text (not needed for deactivate)'),
        category: S('Category, e.g. Guardrail, Sales, Escalation'),
        targetRuleId: S('Existing rule id to update / merge into / switch off'),
        mergeRuleIds: A('Other rule ids to switch off (merge / deactivate)'),
        isCoreRule: B('Always-on rule'),
        priority: N('Priority (default 50 for new rules)'),
        audience: S(
          'Who the rule is for: all (default) | domestic (home-country customers) | international',
          { enum: ['all', 'domestic', 'international'] },
        ),
        rationale: S(
          'Why: the mistake seen, how many times, examples (shown to the owner)',
        ),
        confidenceScore: N('0-100'),
        externalRef: S('Your own reference id (e.g. Galti Zero action id)'),
        mistakeClusterKey: S(
          'ai_mistakes clusterKey this proposal fixes; its open mistakes get linked',
        ),
        autoReplay: B(
          'Queue a replay test right away (default true when mistakeClusterKey is set)',
        ),
      },
      ['action'],
    ),
    WRITE,
  ),
  tool(
    'run_rule_replay',
    'ai.write',
    "Replay test a pending rule proposal: re-draft past AI replies with the proposed rule set (nothing is sent, no chat or lead changes) and judge them. Fail cases = replies logged as mistakes of the proposal's cluster (max 10) — fixed or still wrong; guard cases = good recent replies that used the touched rules (create: same audience) — ok or regressed. Replies that used tools or sent photos are skipped. Every case is also drafted with the CURRENT rules (baseline): the proposal's effect is proposed minus baseline, and a run whose baseline alone breaks more than ~10% of the guard cases is calibrated=false (its numbers are harness noise, not a score; auto-approve never acts on it). Max 30 cases (each costs two drafts), daily per-org cap, spends AI budget. Queued; read the result with get_rule_replay. wait=true runs it now (maxCases <= 5).",
    obj(
      {
        reviewId: S('Pending review id'),
        maxCases: N('Max cases (1-30, default 30)'),
        wait: B('Run now and return the result (only for maxCases <= 5)'),
        sinceDays: N(
          'Look for good replies in the last N days (default 30, max 90)',
        ),
      },
      ['reviewId'],
    ),
    WRITE,
  ),
  tool(
    'get_rule_replay',
    'ai.read',
    "Replay test result: by replayId, or the latest for reviewId. status queued | running | done | failed; failFixed/failTotal, guardRegressed/guardTotal, baselineFailFixed / baselineGuardRegressed (same cases, current rules), netFailFixed / netGuardRegressed (the proposal's own effect counted per case: fixed what the baseline left wrong, broke what it kept fine), calibrated (false = numbers are harness noise), costCredits, per-case old reply / new draft / verdict plus baselineDraft / baselineVerdict.",
    obj({ reviewId: S('Review id (latest replay)'), replayId: S('Replay id') }),
    READ,
  ),
  tool(
    'list_rule_replays',
    'ai.read',
    'Recent rule replay tests, newest first (summary only: proposed, baseline and per-case net counts, calibrated flag). Read only: abandoned runs are closed when a new replay starts or the worker picks up a job.',
    obj({ limit: N('Max rows (default 20, max 100)') }),
    READ,
  ),
  tool(
    'log_ai_mistake',
    'ai.write',
    'Log an AI mistake (Galti Zero audit). kind: rule (a behaviour rule can fix it) | knowledge (wrong catalog/FAQ data) | code (a bug) | setting. Use one stable clusterKey for the same mistake (e.g. rule:quoted-usd-to-domestic) so repeats group; pass it as mistakeClusterKey on create_ai_rule_review to link the fix. externalRef makes it idempotent.',
    obj(
      {
        description: S('What went wrong, in one or two sentences'),
        conversationId: S('Conversation id'),
        messageId: S('The AI message that was wrong'),
        kind: S(
          'rule | knowledge | code | setting | segment (a customer type the AI set and staff corrected) | guard (a deterministic sales guard: price floor, binding phrase, identity)',
          {
            enum: ['rule', 'knowledge', 'code', 'setting', 'segment', 'guard'],
          },
        ),
        clusterKey: S('Stable group key for this mistake'),
        evidence: S('Quote from the chat'),
        externalRef: S('Your own id; the same id is logged only once'),
      },
      ['description'],
    ),
    WRITE,
  ),
  tool(
    'list_ai_mistakes',
    'ai.read',
    'AI mistakes, newest first. Automatic sources: validate_block (the judge caught a rule break in a draft), agent_takeover (agent answered by hand within 10 min of the AI — needs_review until confirmed), coach, segment_correction (staff corrected a customer type the AI had set; kind segment — the classifier shows the newest 8 to the model as corrections).',
    obj({
      status: S('open | needs_review | proposed | fixed | wont_fix', {
        enum: ['open', 'needs_review', 'proposed', 'fixed', 'wont_fix'],
      }),
      kind: S(
        'rule | knowledge | code | setting | segment (a customer type the AI set and staff corrected) | guard (a deterministic sales guard: price floor, binding phrase, identity)',
        { enum: ['rule', 'knowledge', 'code', 'setting', 'segment', 'guard'] },
      ),
      source: S(
        'galti_zero | validate_block | agent_takeover | coach | manual | rule_watch | segment_correction',
        {
          enum: [
            'galti_zero',
            'validate_block',
            'agent_takeover',
            'coach',
            'manual',
            'rule_watch',
            'segment_correction',
          ],
        },
      ),
      clusterKey: S('Only this cluster'),
      sinceDays: N('Last N days'),
      limit: N('Max rows (default 50, max 200)'),
    }),
    READ,
  ),
  tool(
    'get_ai_mistake_clusters',
    'ai.read',
    'AI mistakes grouped by clusterKey: count in the last N days vs the N days before, sources, how many still open, linked proposals / rules. Start every audit here.',
    obj({
      days: N('Window in days (default 7)'),
      status: S('Only this status'),
    }),
    READ,
  ),
  tool(
    'update_ai_mistake',
    'ai.write',
    "Classify, review or close an AI mistake: kind, clusterKey, status (open | needs_review | proposed | fixed | wont_fix), description, reviewVerdict (the owner's label: confirmed = the AI really got it wrong, which also opens a needs_review row; false_positive = wrongly caught, status unchanged; unsure). Owner / admin.",
    obj(
      {
        mistakeId: S('Mistake id'),
        kind: S(
          'rule | knowledge | code | setting | segment (a customer type the AI set and staff corrected) | guard (a deterministic sales guard: price floor, binding phrase, identity)',
          {
            enum: ['rule', 'knowledge', 'code', 'setting', 'segment', 'guard'],
          },
        ),
        clusterKey: S('Group key'),
        status: S('New status', {
          enum: ['open', 'needs_review', 'proposed', 'fixed', 'wont_fix'],
        }),
        description: S('Better description'),
        reviewVerdict: S(
          'Owner label: confirmed (rightly caught) | false_positive (wrongly caught) | unsure',
          { enum: ['confirmed', 'false_positive', 'unsure'] },
        ),
      },
      ['mistakeId'],
    ),
    WRITE,
  ),
  tool(
    'list_rule_watches',
    'ai.read',
    'Rule watch after approval: each approved rule proposal that named a mistake cluster is checked 7 and 14 days later (mistakes per 100 AI replies vs the 14 days before). verdict: watching | working (mistakes marked fixed) | not_working (an update proposal was queued) | regressed (Validate blocks for the rule rose; deactivate proposal + owner alert) | not_selected (the rule is never picked — a code/tags problem) | closed. Newest first.',
    obj({
      verdict: S('Only this verdict', {
        enum: [
          'watching',
          'working',
          'not_working',
          'regressed',
          'not_selected',
          'closed',
        ],
      }),
      ruleId: S('Only this rule'),
      limit: N('Max rows (default 50, max 200)'),
    }),
    READ,
  ),
  tool(
    'get_rule_effect',
    'ai.read',
    "Did an approved rule fix its mistake? Before → after numbers (mistakes, AI replies, rate per 100, times the rule was used, Validate blocks) for the rule's latest watch, live as of now, plus recent examples before and after.",
    obj({ ruleId: S('AI behaviour rule id') }, ['ruleId']),
    READ,
  ),
  tool(
    'retag_general_rules',
    'ai.write',
    'Re-tag behavior rules whose topic tags are only ["general"] (the old tagging-failure fallback): such rules never match a customer message. Each rule is read again by the tagger and gets real topic tags + a fresh embedding. dryRun=true only counts them (scanned) with up to 20 samples. Owner / admin.',
    obj({
      dryRun: B('true = count only, change nothing'),
      limit: N('Most rules to re-tag in one call (1–200, default 200)'),
    }),
    WRITE,
  ),
  tool(
    'check_rule_watch',
    'ai.write',
    'Run the next check (7-day, then 14-day) of a rule watch now instead of waiting for the daily job. Acts on the verdict: marks mistakes fixed, logs a not-selected code mistake, or queues one follow-up proposal.',
    obj({ watchId: S('Rule watch id') }, ['watchId']),
    WRITE,
  ),
  tool(
    'check_rule_conflicts',
    'ai.read',
    'Check a rule text before proposing it, without creating a proposal: always-on rule count vs maxCoreRules (wouldExceed = it must be a merge), the always-on text total in chars vs a 40,000-char soft cap (overCharCap = warning only: prefer merging or shortening), the 5 most similar active rules (embedding, else keyword overlap) and one cheap AI check naming conflicts / duplicates among them. Same result as the checks on create_ai_rule_review.',
    obj(
      {
        ruleText: S('Full rule text'),
        ruleName: S('Rule name'),
        category: S('Category'),
        action: S('create (default) | update | merge', {
          enum: ['create', 'update', 'merge', 'deactivate'],
        }),
        targetRuleId: S(
          'Rule this would update / merge into (left out of the similar list)',
        ),
        mergeRuleIds: A('Rules this would switch off'),
        isCoreRule: B('Would be always-on'),
      },
      ['ruleText'],
    ),
    READ,
  ),
  tool(
    'rollback_ai_rule_review',
    'ai.write',
    'Undo an approved rule review (also auto-approved ones): a created rule is switched off; an update / merge gets its previous version back; rules it switched off come back on. Refused when the rule was edited after approval.',
    obj({ reviewId: S('Review id') }, ['reviewId']),
    WRITE,
  ),
  tool(
    'list_auto_approved_ai_rule_reviews',
    'ai.read',
    'Rule reviews applied without the owner (auto-approve, aiSettings.ruleAutoApprove), newest first, with the replay result and whether they were undone.',
    obj({ days: N('Last N days (default 7, max 90)') }),
    READ,
  ),
  tool(
    'approve_ai_rule_review',
    'ai.write',
    'Approve a proposed AI rule (it becomes active).',
    obj({ reviewId: S('Review id') }, ['reviewId']),
    WRITE,
  ),
  tool(
    'reject_ai_rule_review',
    'ai.write',
    'Reject a proposed AI rule.',
    obj({ reviewId: S('Review id') }, ['reviewId']),
    WRITE,
  ),
  tool(
    'update_ai_rule_review',
    'ai.write',
    'Edit a pending rule proposal before approving: text, name, category, priority, always-on, audience. Only the fields you pass change.',
    obj(
      {
        reviewId: S('Review id'),
        proposedRule: S('Rule text'),
        ruleName: S('Rule name'),
        category: S('Category'),
        priority: N('Priority'),
        isCoreRule: B('Always-on rule'),
        audience: S('Who the rule is for', {
          enum: ['all', 'domestic', 'international'],
        }),
      },
      ['reviewId'],
    ),
    WRITE,
  ),
  tool(
    'delete_ai_rule_review',
    'ai.write',
    'Delete a proposed AI rule. Requires confirm=true.',
    obj({ reviewId: S('Review id'), confirm: B('Must be true') }, [
      'reviewId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'refine_ai_rule',
    'ai.write',
    'AI rewrites a rule from an instruction (or drafts a new one when ruleText is empty). Returns the draft; save it with create/update_ai_behavior_rule.',
    obj(
      {
        ruleText: S('Current rule text'),
        refinementInstruction: S('What to change'),
      },
      ['refinementInstruction'],
    ),
    WRITE,
  ),
  tool(
    'get_ai_rule',
    'ai.read',
    'One AI behaviour rule.',
    obj({ ruleId: S('Rule id') }, ['ruleId']),
    READ,
  ),
  tool(
    'get_ai_spend_cap',
    'ai.read',
    "AI credit limits: daily and monthly limits in credits (as the owner set them) with today's / this month's credits used, per-service daily limits and use, warning steps, spike multiplier, alert channel and whether AI is paused by a limit (and which one). Change them with update_ai_orchestration_settings (dailySpendCapCredits, monthlySpendCapCredits, serviceDailyCapCredits).",
    obj({}),
    READ,
  ),
  tool(
    'get_ai_monitoring',
    'analytics.read',
    'AI usage dashboard: calls, tokens, cost, latency; cache-hit % and cache-write share overall, per operation (with its service) and per provider + model; cost per sent AI reply (general_chat + validate_* over outbound AI messages); sales guard hits per guard (shadow / enforce).',
    obj({ startDate: S('YYYY-MM-DD'), endDate: S('YYYY-MM-DD') }),
    READ,
  ),
  tool(
    'get_ai_usage_logs',
    'analytics.read',
    'Individual AI calls, newest first: operation, service, model, tokens (prompt / cached / cache-written), cost, latency, finish reason, tools hash, language, lead / conversation / turn ids. Columns only by default; includeBodies adds the prompt / response text.',
    obj({
      startDate: S('YYYY-MM-DD'),
      endDate: S('YYYY-MM-DD'),
      limit: N('Limit (default 100, max 500)'),
      offset: N('Offset'),
      operationType: S('Only this operation type (e.g. general_chat)'),
      leadId: S('Only calls made for this lead'),
      conversationId: S('Only calls made for this conversation'),
      includeBodies: B(
        'Also return the prompt / response metadata (large; default false)',
      ),
    }),
    READ,
  ),

  // ── AI Tune-up (weekly care routine; ai-tuneup-spec.md §5) ───────────────────────────────────
  tool(
    'get_ai_tuneup',
    'ai.read',
    "Call this FIRST when asked to run the weekly AI Tune-up. Returns the health strip (7 numbers, this week vs last), this week's tasks with computed findings (3 always-on + 3 for the week's theme), the exact MCP tools each task allows (with costly/write flags), the one decision to ask the owner, the read-only log tool to use for evidence per task (logToolsByTask), the copy prompt and the guide. Never call a write tool outside a task's mcpTools without the owner's explicit yes in chat; never call a costly tool without quoting the expected cost and spendCapHeadroom first. Numbers marked \"available after R2\" are not computed yet — say so, never estimate.",
    obj({
      week: N(
        'Preview another rotation week 1–4 (catalogue only, nothing persisted)',
      ),
      refresh: B(
        'Re-run the cheap checks now instead of using the 10-minute cache',
      ),
    }),
    READ,
  ),
  tool(
    'run_ai_tuneup_task',
    'ai.write',
    'Start one Tune-up task: re-runs its database check, marks it in_progress and returns findings, steps, ownerPart (the ONE question + choices), mcpTools (the only tools you may call for it, with costly/write flags) and spendCapHeadroom {dailyCapCredits, spentTodayCredits, remainingCredits}. Owner/admin only; managers get a readable error.',
    obj(
      {
        taskKey: S(
          'Task key from get_ai_tuneup (e.g. label_mistakes, pending_rule_reviews, money_and_cache)',
        ),
      },
      ['taskKey'],
    ),
    WRITE,
  ),
  tool(
    'decide_ai_tuneup_task',
    'ai.write',
    "Record the owner's answer to a task's question before any write call: choiceKey must be one of the task's ownerPart.choices keys; for perItem tasks pass items [{id, choiceKey}] (never more than maxItems). Owner/admin only.",
    obj(
      {
        taskKey: S('Task key'),
        choiceKey: S(
          "One of the task's choice keys (keep | soften | off | confirmed | false_positive | unsure | resume_ai | assign | add_ignore_word | approve | reject | leave | undo | watch_more | set_cap | extend | switch_off | fill | trim | cut_attempts | lengthen | require_exit | raise_confidence)",
        ),
        note: S(
          'Optional owner note (a number for set_cap, N for cut_attempts, hours for lengthen)',
        ),
        items: A('Per-item answers for perItem tasks: [{ id, choiceKey }]', {
          type: 'object',
          properties: { id: { type: 'string' }, choiceKey: { type: 'string' } },
          required: ['id', 'choiceKey'],
        }),
      },
      ['taskKey', 'choiceKey'],
    ),
    WRITE,
  ),
  tool(
    'complete_ai_tuneup_task',
    'ai.write',
    'Close a task with a one-line summary. Refused (readable error) when the task asks for a decision and none was recorded with decide_ai_tuneup_task. The server fills result.mcpCalls from its own audit log — do not list the tools you called. Owner/admin only.',
    obj(
      {
        taskKey: S('Task key'),
        summary: S(
          'One line: what changed (tool + object) or "checked, nothing to do"',
        ),
      },
      ['taskKey', 'summary'],
    ),
    WRITE,
  ),
  tool(
    'skip_ai_tuneup_task',
    'ai.write',
    "Skip a task this week with the owner's reason. Owner/admin only.",
    obj({ taskKey: S('Task key'), reason: S('Why the owner skipped it') }, [
      'taskKey',
      'reason',
    ]),
    WRITE,
  ),
  tool(
    'list_ai_tuneup_history',
    'ai.read',
    'Past Tune-up weeks: week number and theme, done / skipped / nothing-to-do counts and the health snapshot of each.',
    obj({ weeks: N('How many weeks back (default 8, max 26)') }),
    READ,
  ),
  tool(
    'get_ai_tuneup_settings',
    'settings.read',
    'AI Tune-up schedule + notification settings: enabled, weekday (ISO 1–7), hour (org time), recipients (owners_admins | member ids), whatsapp, notifierInstanceId, reminder, anchorWeekStart. Owner/admin only.',
    obj({}),
    READ,
  ),
  tool(
    'update_ai_tuneup_settings',
    'settings.write',
    'Change AI Tune-up settings (only the fields given). recipients: "owners_admins" or an explicit list of member ids — a list REPLACES the saved list. whatsapp=true needs a default agent-notifier WhatsApp number or notifierInstanceId. Owner/admin only.',
    obj({
      enabled: B('Weekly run on/off'),
      weekday: N('ISO weekday 1 (Monday) … 7 (Sunday)'),
      hour: N('Hour 0–23 in the org timezone'),
      recipients: {
        description: '"owners_admins" or an array of member ids (replaces)',
        anyOf: [
          { type: 'string', enum: ['owners_admins'] },
          { type: 'array', items: { type: 'string' } },
        ],
      },
      whatsapp: B('Also send a WhatsApp text'),
      notifierInstanceId: S(
        'WhatsApp instance id to send from (empty = default agent notifier)',
      ),
      reminder: B('Remind after 3 days when under half the cards are done'),
      anchorWeekStart: S(
        'ISO date (YYYY-MM-DD) of the first run; rotation counts from it',
      ),
    }),
    WRITE,
  ),

  // ── AI log inspection (read-only, owner/admin, phone-masked, trimmed; default 10 rows, max 50) ─
  tool(
    'inspect_ai_calls',
    'ai.read',
    'Sampled recent AI calls, one trimmed row each: customer message → dynamic prompt part → AI reply → validator verdict → sent? → cost / cache-hit / latency / model / effort. Phones masked, text trimmed, never the raw log. Fields that need roadmap R2 usage-log columns (conversation/lead/turn link, verdict, sent, tools hash, cache writes, language, finish reason) say "available after R2" until the column exists. Owner/admin only.',
    obj({
      sinceHours: N('Window in hours (default 24, max 672)'),
      operationType: S(
        'Only this operation, e.g. general_chat, validate_reply, lead_nurture_classification',
      ),
      model: S('Only this model'),
      conversationId: S('Only this chat (needs the R2 conversation_id column)'),
      leadId: S('Only this lead (needs the R2 lead_id column)'),
      limit: N('Rows (default 10, max 50)'),
    }),
    READ,
  ),
  tool(
    'get_ai_decision_trace',
    'ai.read',
    'One AI turn end to end from the saved decision trace: customer line, intent + confidence, reply language, customer segment + classification status + confidence/evidence (when traced), lead tags, escalation arbiter verdict, judge outcome (passed / corrected / blocked / sent_despite_rule_flag) with reason and ₹ flags, rules applied, tools called, saved info, and the usage rows of that turn (cost, model; after R2). Give messageId (the AI reply) or conversationId (its latest AI reply). Phones masked, text trimmed. Owner/admin only.',
    obj({
      messageId: S('AI reply message id'),
      conversationId: S('Chat id — uses its latest AI reply'),
    }),
    READ,
  ),
  tool(
    'get_ai_harness_stats',
    'ai.read',
    'Weekly AI harness numbers, this 7 days vs the previous 7: calls, cost, cache-hit % per operation and per model, cost per AI reply, distinct tool arrays (after R2), fallback counts (escalation holding replies, validator flagged / corrected), error finish reasons (after R2), AI mistakes per 1,000 replies with validate blocks and agent takeovers, customer-type flips (AI vs human) and the provisional / unsegmented backlog. Scalar columns only; R2 gaps are labelled "available after R2". Owner/admin only.',
    obj({
      weeksBack: N(
        '0 = the last 7 days vs the 7 before (default); 1 = one week earlier, up to 8',
      ),
    }),
    READ,
  ),
  tool(
    'list_ai_reply_samples',
    'ai.read',
    'AI replies with the customer line they answered, for labelling (filter by product category and/or customer type to audit one slice at a time; both filters together = AND): intent, language, validator outcome, tools called, whether a mistake is already logged on it, and labelWith — the exact tool + ids to use (log_ai_mistake for a new mistake, update_ai_mistake for an existing one). Phones masked, text trimmed, default 10 rows, max 50. Owner/admin only.',
    obj({
      sinceDays: N('Window in days (default 7, max 28)'),
      intent: S('Only this intent (as the trace names it)'),
      language: S('Only this reply language: hinglish | hindi | english'),
      validateOutcome: S(
        'passed | corrected | blocked | sent_despite_rule_flag | skipped',
        {
          enum: [
            'passed',
            'corrected',
            'blocked',
            'sent_despite_rule_flag',
            'skipped',
          ],
        },
      ),
      onlyUnlabelled: B('Skip replies that already have an AI mistake logged'),
      conversationId: S('Only this chat'),
      categories: A(
        'Only chats whose lead is interested in a product of these categories (category ids or names from list_categories, e.g. ["Italian"] or ["Normal Granite", "Granite Marble"]); several = any of them. Category = the products on the chat\'s lead (its product interest)',
      ),
      category: S('One category id or name (same as categories: [x])'),
      noCategory: B(
        'Only (or, with categories, also) chats whose lead has no product with a category',
      ),
      customerTypes: A(
        'Only chats whose lead has one of these customer types (segmentId, slug or label from list_customer_types, e.g. ["Builder"] or ["home_owner", "architect"]); several = any of them. Customer type = the one saved on the chat\'s lead. An unknown name returns an error listing the valid ones',
      ),
      customerType: S(
        'One customer type id, slug or label (same as customerTypes: [x])',
      ),
      noCustomerType: B(
        'Only (or, with customerTypes, also) chats whose lead has no customer type yet, or that have no lead',
      ),
      limit: N('Rows (default 10, max 50)'),
    }),
    READ,
  ),

  // ── Broadcasts ────────────────────────────────────────────────────────────────────────────────
  tool(
    'get_broadcast',
    'broadcasts.read',
    'One broadcast with its progress.',
    obj({ broadcastId: S('Broadcast id') }, ['broadcastId']),
    READ,
  ),
  tool(
    'preview_broadcast',
    'broadcasts.read',
    'How many leads a broadcast would reach per channel, before creating it.',
    obj(
      {
        broadcastType: S('evolution | doubletick_template', {
          enum: ['evolution', 'doubletick_template'],
        }),
        leadQuery: O('Lead filter'),
        filterSpec: O('AI filter spec'),
        channels: {
          type: 'array',
          minItems: 1,
          items: BROADCAST_CHANNEL_SCHEMA,
        },
        timezoneMode: S('strict | customer_phone'),
        strictTimezone: S('IANA timezone'),
        allowOverflow: B('Allow beyond daily limits'),
      },
      ['channels'],
    ),
    READ,
  ),
  tool(
    'generate_broadcast_variants',
    'broadcasts.write',
    'AI writes message variants (to avoid identical bulk messages). Pass messageBody, or broadcastId to vary its message.',
    obj({
      broadcastId: S('Broadcast id'),
      messageBody: S('Message'),
      count: N('How many variants'),
    }),
    WRITE,
  ),
  tool(
    'resume_broadcast',
    'broadcasts.write',
    'Resume a paused broadcast.',
    obj({ broadcastId: S('Broadcast id') }, ['broadcastId']),
    WRITE,
  ),
  tool(
    'retry_broadcast_failed',
    'broadcasts.write',
    "Put a broadcast's failed recipients back in the queue (optionally only those whose error contains some text) and send them again. A paused broadcast stays paused until resumed.",
    obj(
      {
        broadcastId: S('Broadcast id'),
        errorContains: S('Only retry failures whose error contains this text'),
      },
      ['broadcastId'],
    ),
    WRITE,
  ),

  // ── Approvals ─────────────────────────────────────────────────────────────────────────────────
  tool(
    'counter_approval_request',
    'approvals.write',
    'Counter a discount approval request with a different discount.',
    obj(
      {
        requestId: S('Approval request id'),
        newDiscountPercent: N('Discount %'),
        reason: S('Reason'),
      },
      ['requestId', 'newDiscountPercent'],
    ),
    WRITE,
  ),

  // ── Escalations ───────────────────────────────────────────────────────────────────────────────
  tool(
    'get_escalation_counts',
    'escalations.read',
    'Escalation counts by status (scoped to your team).',
    obj({}),
    READ,
  ),
  tool(
    'get_escalation_timeline',
    'escalations.read',
    "A lead's escalation history.",
    obj({ leadId: S('Lead UUID') }, ['leadId']),
    READ,
  ),
  tool(
    'renotify_escalation_agent',
    'escalations.write',
    'Send the assigned agent the escalation alert again.',
    obj({ leadId: S('Lead UUID') }, ['leadId']),
    WRITE,
  ),

  // ── Knowledge ─────────────────────────────────────────────────────────────────────────────────
  tool(
    'update_testimonial',
    'knowledge.write',
    'Edit a testimonial.',
    obj(
      {
        testimonialId: S('Id'),
        title: S('Title'),
        content: S('Content'),
        approved: B('Approved for AI use'),
      },
      ['testimonialId'],
    ),
    WRITE,
  ),
  tool(
    'update_case_study',
    'knowledge.write',
    'Edit a case study.',
    obj(
      {
        caseStudyId: S('Id'),
        title: S('Title'),
        summary: S('Summary'),
        approved: B('Approved for AI use'),
      },
      ['caseStudyId'],
    ),
    WRITE,
  ),
  tool(
    'update_battlecard',
    'knowledge.write',
    'Edit a competitor battlecard.',
    obj(
      {
        battlecardId: S('Id'),
        competitorName: S('Competitor'),
        strengths: A('Their strengths'),
        differentiators: A('Our differentiators'),
        approved: B('Approved for AI use'),
      },
      ['battlecardId'],
    ),
    WRITE,
  ),

  // ── Nurture vocabulary / channel settings / playbooks ─────────────────────────────────────────
  tool(
    'delete_nurture_segment',
    'nurture.write',
    'Delete a nurture segment. Requires confirm=true.',
    obj({ segmentId: S('Segment id'), confirm: B('Must be true') }, [
      'segmentId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'run_segment_replay',
    'ai.write',
    'Customer type accuracy test: re-run the classifier (dryRun, no lead changes) on up to 30 leads whose type staff confirmed (leads with a logged correction first, then newest) and compare with the staff type. Messages as of the staff decision; the model is not shown the staff type, type labels / tags, its earlier guess or the AI summary (only chat and staff facts). The run is stamped with the decisions provider/model — change the decisions model (update_ai_model_settings serviceModels.decisions) and run again to compare models. Shares the daily replay cap with rule replays, spends AI budget. Queued; wait=true runs it now (maxCases <= 5).',
    obj({
      maxCases: N('Max leads (1-30, default 30)'),
      wait: B('Run now and return the result (only for maxCases <= 5)'),
    }),
    WRITE,
  ),
  tool(
    'backfill_segment_sources',
    'ai.write',
    'One-off, owner / admin: leads typed before "who set the type" was recorded (segment_source NULL) are unprotected — the AI may overwrite them, the accuracy test and "Suggest criteria" see no staff-confirmed leads. Marks the source where it can be proven: human when the newest lead_type_change activity by a person set the current type (humanSetAt = that time), a vendor profile exists on a vendor type, or a chat label / lead tag names the type; phone when the type\'s phone rule matches the number. Everything else stays AI-set. dryRun=true counts only (with samples). Each changed lead is stamped with marker (default segsrc-YYYYMMDD); undo=true with marker reverts them.',
    obj({
      dryRun: B('true = count only, change nothing'),
      limit: N('Most leads to scan in one call (1–5000, default 5000)'),
      marker: S(
        'Undo marker to stamp (default segsrc-YYYYMMDD); with undo=true, the marker to revert',
      ),
      undo: B('true = revert the backfill stamped with marker'),
    }),
    WRITE,
  ),
  tool(
    'get_segment_replay',
    'ai.read',
    'One customer type accuracy run: status, provider/model, correct / provisional (right type below auto-apply) / wrong / none counts, wouldAutoApplyWrong, costCredits and the per-lead cases (staff type, AI guess, confidence, evidence, outcome).',
    obj({ replayId: S('Replay id') }, ['replayId']),
    READ,
  ),
  tool(
    'list_segment_replays',
    'ai.read',
    'Recent customer type accuracy runs, newest first (summary only).',
    obj({ limit: N('Max rows (default 20, max 100)') }),
    READ,
  ),
  tool(
    'suggest_customer_type_criteria',
    'ai.read',
    'Draft recognition criteria for one customer type (keySignals, exampleQuotes copied verbatim from real chats, distinguishesFrom) from up to 12 leads staff confirmed as this type, contrasted with leads confirmed as other types (the types it is confused with first). Needs at least 3 confirmed leads. Returns a draft only: review it, then save with update_customer_type.',
    obj(
      {
        segmentId: S('Customer type UUID (segmentId from list_customer_types)'),
      },
      ['segmentId'],
    ),
    READ,
  ),
  tool(
    'list_nurture_intents',
    'nurture.read',
    'Nurture intents (what the customer wants, e.g. price check, visit).',
    obj({}),
    READ,
  ),
  tool(
    'create_nurture_intent',
    'nurture.write',
    'Create a nurture intent.',
    obj(
      {
        slug: S('Slug'),
        label: S('Label'),
        description: S('Description'),
        sortOrder: N('Order'),
        isActive: B('Active'),
      },
      ['slug', 'label'],
    ),
    WRITE,
  ),
  tool(
    'update_nurture_intent',
    'nurture.write',
    'Edit a nurture intent.',
    obj(
      {
        intentId: S('Intent id'),
        label: S('Label'),
        description: S('Description'),
        sortOrder: N('Order'),
        isActive: B('Active'),
      },
      ['intentId'],
    ),
    WRITE,
  ),
  tool(
    'delete_nurture_intent',
    'nurture.write',
    'Delete a nurture intent. Requires confirm=true.',
    obj({ intentId: S('Intent id'), confirm: B('Must be true') }, [
      'intentId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'list_engagement_statuses',
    'nurture.read',
    'Engagement statuses (e.g. engaged, ghosting, lost).',
    obj({}),
    READ,
  ),
  tool(
    'create_engagement_status',
    'nurture.write',
    'Create an engagement status.',
    obj(
      {
        slug: S('Slug'),
        label: S('Label'),
        description: S('Description'),
        isTerminal: B('Final status'),
        sortOrder: N('Order'),
        isActive: B('Active'),
      },
      ['slug', 'label'],
    ),
    WRITE,
  ),
  tool(
    'update_engagement_status',
    'nurture.write',
    'Edit an engagement status.',
    obj(
      {
        statusId: S('Status id'),
        label: S('Label'),
        description: S('Description'),
        isTerminal: B('Final status'),
        sortOrder: N('Order'),
        isActive: B('Active'),
      },
      ['statusId'],
    ),
    WRITE,
  ),
  tool(
    'delete_engagement_status',
    'nurture.write',
    'Delete an engagement status. Requires confirm=true.',
    obj({ statusId: S('Status id'), confirm: B('Must be true') }, [
      'statusId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'import_nurture_starter',
    'nurture.write',
    'Import a starter set of nurture segments / intents / statuses.',
    obj({ templateId: S('Starter template id') }, ['templateId']),
    WRITE,
  ),
  tool(
    'get_nurture_channel_settings',
    'nurture.read',
    '24h-window settings (one org-wide set for DoubleTick WhatsApp, Instagram and Messenger): session keeper, window-closed action, bridge number, playbooks on/off.',
    obj({}),
    READ,
  ),
  tool(
    'update_nurture_channel_settings',
    'nurture.write',
    'Change 24h-window settings for DoubleTick WhatsApp, Instagram and Messenger (only given fields).',
    obj({
      sessionKeeperEnabled: B('Keep the 24h window open'),
      sessionKeeperMaxTouches: N('Max keep-alive touches'),
      sessionKeeperGapMinutes: N('Gap minutes'),
      windowClosedAction: S(
        'What to do when the window closed: escalate_human | wait_for_customer | template (DoubleTick sends an approved template whose purpose fits; IG/Messenger wait) | continue_on_evolution',
      ),
      evolutionBridgeInstanceId: S(
        'Bridge WhatsApp instance id; "" or null removes the bridge number',
      ),
      bridgeIntroTemplate: S('Bridge intro message'),
      playbookEnabled: B('Nurture playbooks on'),
      templateFollowupMaxPerSilence: N(
        'windowClosedAction=template: max paid template follow-ups until the customer replies (0–10, default 2)',
      ),
      templateFollowupGapHours: N(
        'windowClosedAction=template: minimum hours between two template follow-ups (24–336, default 48)',
      ),
    }),
    WRITE,
  ),
  tool(
    'create_nurture_playbook',
    'nurture.write',
    'Create a nurture playbook for a segment.',
    obj(
      {
        segmentId: S('Segment id'),
        name: S('Name'),
        isActive: B('Active'),
        steps: A('Steps', { type: 'object', additionalProperties: true }),
      },
      ['segmentId', 'name'],
    ),
    WRITE,
  ),
  tool(
    'delete_nurture_playbook',
    'nurture.write',
    'Delete a nurture playbook. Requires confirm=true.',
    obj({ playbookId: S('Playbook id'), confirm: B('Must be true') }, [
      'playbookId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'preview_nurture_playbook',
    'nurture.read',
    'What a playbook step would send to a lead.',
    obj(
      {
        leadId: S('Lead UUID'),
        playbookId: S('Playbook id'),
        stepId: S('Step id'),
        steps: A('Draft steps', { type: 'object', additionalProperties: true }),
      },
      ['leadId'],
    ),
    READ,
  ),

  // ── Business rules (AI knowledge) ─────────────────────────────────────────────────────────────
  tool(
    'generate_business_rule',
    'ai.write',
    'AI drafts business knowledge from a prompt (type: profile | qualification | pricing | escalation | review | project | faq | playbook | behavioral …). Returns the draft.',
    obj(
      {
        type: S('Rule type'),
        prompt: S('What to write'),
        existingContent: O('Current content to improve'),
      },
      ['type', 'prompt'],
    ),
    WRITE,
  ),
  tool(
    'seed_custom_intents',
    'ai.write',
    'Add the starter custom intents.',
    obj({}),
    WRITE,
  ),
  tool(
    'test_custom_intent',
    'ai.read',
    'Which custom intent a customer message would match.',
    obj({ text: S('Customer message') }, ['text']),
    READ,
  ),

  // ── Channels ──────────────────────────────────────────────────────────────────────────────────
  tool(
    'get_whatsapp_instance_status',
    'settings.read',
    'Connection status of a WhatsApp number, plus for WhatsApp Web (Evolution) numbers the deaf-number check: ackHealth = ok | deaf (connected, but WhatsApp confirmed none of its sends in 30 minutes; Leadhood restarted it) | needs_relink (still deaf after the restart: the phone must scan a new QR, see relink_whatsapp_instance) | null (not checked yet), deafSince, lastAutoRestartAt, ackCheckedAt.',
    obj({ instanceId: S('Instance id') }, ['instanceId']),
    READ,
  ),
  tool(
    'get_whatsapp_send_safety',
    'settings.read',
    'Send safety of WhatsApp Web (Evolution) numbers: deafWatchdog (every 10 minutes, a connected number with 5+ sends in 30 minutes and no WhatsApp ack is restarted once and owners / admins are alerted; still deaf → "needs re-link"), burstGuard (sends wait their turn instead of firing at once: perChatPerMinute to one chat, perNumberPerMinute from one number, sameTextPer10Min for the same text of 20+ characters; nothing is dropped), with defaults and allowed limits. Same as Social Media → WhatsApp → Send safety.',
    obj({}),
    READ,
  ),
  tool(
    'update_whatsapp_send_safety',
    'settings.write',
    'Change the send safety of WhatsApp Web numbers: deafWatchdog on/off, burstGuard on/off, perChatPerMinute (1–60), perNumberPerMinute (1–120), sameTextPer10Min (1–100). Only the fields you pass change. Show the user the current values (get_whatsapp_send_safety) and the change first. Admins only.',
    obj({
      deafWatchdog: B('Deaf-number watchdog on/off'),
      burstGuard: B('Send burst guard on/off'),
      perChatPerMinute: N('Messages per minute to one chat'),
      perNumberPerMinute: N('Messages per minute from one number'),
      sameTextPer10Min: N('Same text per 10 minutes from one number'),
    }),
    WRITE,
  ),
  tool(
    'relink_whatsapp_instance',
    'settings.write',
    'Link a WhatsApp Web number again when the deaf-number check says needs_relink: logs the number out on the server so a new QR can be scanned (then get_whatsapp_qr and get_whatsapp_connect_status). The number sends and receives nothing until the phone scans the QR. Tell the user this and get a clear yes first; requires confirm=true. Admins only.',
    obj(
      {
        instanceId: S('Instance id (list_whatsapp_instances)'),
        confirm: B('Must be true'),
      },
      ['instanceId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'get_whatsapp_number_health',
    'settings.read',
    'Health of WhatsApp Cloud API numbers from Meta: quality rating (GREEN high / YELLOW medium / RED low), messaging limit (customers per 24 hours), display-name status, number status, account review / ban / restrictions, recent Meta events and a plain list of problems to act on. With instanceId: that number (read from Meta when the saved check is older than 6 hours). Without: every Cloud API number, saved values. Same as the web app: Settings → WhatsApp → Health.',
    obj({ instanceId: S('WhatsApp Cloud API instance UUID (optional)') }),
    READ,
  ),
  tool(
    'get_whatsapp_balance',
    'settings.read',
    "Provider balance / credits of the org's WhatsApp numbers, read-only. Per number: kind = wallet (DoubleTick prepaid wallet; balance = money left, shared by all numbers on that DoubleTick account) | credit_line (Meta credit line; balance = credit left, creditLimit) | postpaid (Meta charges a card / payment method; no balance exists, spentThisMonth + messagesThisMonth since the 1st, UTC; hasPaymentMethod=false means Meta blocks paid messages) | none (WhatsApp Web / Evolution: no credits); currency, note (plain English), error, rechargeUrl (provider page to add money / payment method; give it to the user, never pay yourself). Cached 5 minutes; refresh=true reads the providers now. Owners and admins only. Same as the web app: Settings → WhatsApp → Balance.",
    obj({
      instanceId: S('WhatsApp instance UUID (optional; empty = every number)'),
      refresh: B('Read the providers now instead of the 5-minute cache'),
    }),
    READ,
  ),
  tool(
    'refresh_whatsapp_number_health',
    'settings.write',
    'Read one WhatsApp Cloud API number and its WhatsApp account from Meta now and save quality rating, messaging limit, display-name status and account state. Owners and admins are notified when something got worse. Admins only.',
    obj({ instanceId: S('WhatsApp Cloud API instance UUID') }, ['instanceId']),
    WRITE,
  ),
  tool(
    'update_whatsapp_instance',
    'settings.write',
    'Rename a WhatsApp number / set its phone number (no API keys).',
    obj(
      {
        instanceId: S('Instance id'),
        name: S('Name'),
        phoneNumber: S('Phone number'),
      },
      ['instanceId'],
    ),
    WRITE,
  ),
  tool(
    'reregister_whatsapp_webhook',
    'settings.write',
    "Point a WhatsApp number's webhook (Evolution / DoubleTick) at an allowed API base URL, e.g. a new domain. Checks <base>/api/health first. dryRun=true only shows current and target URL. DoubleTick keeps the old webhook until deleted in DoubleTick → Settings → Webhooks.",
    obj(
      {
        instanceId: S('Instance id'),
        baseUrl: S(
          'API base, e.g. https://api.example.com (default BACKEND_URL)',
        ),
        dryRun: B('Only show, change nothing'),
      },
      ['instanceId'],
    ),
    WRITE,
  ),
  tool(
    'update_whatsapp_followup_settings',
    'settings.write',
    'Follow-up sending limits for a WhatsApp number.',
    obj(
      {
        instanceId: S('Instance id'),
        followupsEnabled: B('Follow-ups on'),
        followupMaxPerHour: N('Max per hour'),
        followupMinGapSeconds: N('Min gap seconds'),
        followupMaxPerDay: N('Max per day'),
        followupStartTime: S('HH:MM'),
        followupEndTime: S('HH:MM'),
        followupTimezone: S('IANA timezone'),
      },
      ['instanceId'],
    ),
    WRITE,
  ),
  tool(
    'set_whatsapp_default_notifier',
    'settings.write',
    'Use this WhatsApp number to notify agents (or stop). Same as the "operations notifications" number role (set_whatsapp_number_roles). Admins only.',
    obj(
      {
        instanceId: S('Instance id'),
        isDefaultAgentNotifier: B('Default notifier'),
      },
      ['instanceId', 'isDefaultAgentNotifier'],
    ),
    WRITE,
  ),
  tool(
    'get_whatsapp_number_roles',
    'settings.read',
    'WhatsApp number roles of this org: for each number its roles — sales (talks to leads and customers), operations (sends team / agent notifications; the default notifier, one number) and otpSender (sends security codes such as the Super Admin gate OTP, one number) — plus which number holds operations and OTP sender. One number may hold every role. Same as Settings → WhatsApp numbers → Number roles.',
    obj({}),
    READ,
  ),
  tool(
    'set_whatsapp_number_roles',
    'settings.write',
    'Change the roles of one WhatsApp number: sales, operations (team notifications, moves from the number that had it) and otpSender (security codes, moves from the number that had it). Only the roles you pass change; one number may hold all three. A status-only number cannot take a role. Show the user the current roles (get_whatsapp_number_roles) and the change first. Admins only.',
    obj(
      {
        instanceId: S('Instance id (list_whatsapp_instances)'),
        sales: B('Sales number'),
        operations: B('Operations notifications number'),
        otpSender: B('OTP sender number'),
      },
      ['instanceId'],
    ),
    WRITE,
  ),
  tool(
    'set_whatsapp_instance_owner',
    'settings.write',
    'Set which member owns a WhatsApp number (null = none).',
    obj(
      {
        instanceId: S('Instance id'),
        ownedByUserId: S('Member user UUID or empty'),
      },
      ['instanceId'],
    ),
    WRITE,
  ),
  tool(
    'set_instagram_ai_mode',
    'settings.write',
    'AI mode for an Instagram account.',
    obj(
      {
        instanceId: S('Instance id'),
        aiMode: S('AI mode (same values as WhatsApp)'),
      },
      ['instanceId', 'aiMode'],
    ),
    WRITE,
  ),
  tool(
    'set_messenger_ai_mode',
    'settings.write',
    'AI mode for a Messenger page.',
    obj(
      {
        instanceId: S('Instance id'),
        aiMode: S('AI mode (same values as WhatsApp)'),
      },
      ['instanceId', 'aiMode'],
    ),
    WRITE,
  ),
  tool(
    'update_indiamart_settings',
    'indiamart.write',
    'IndiaMART settings (no API key): on/off, pull interval, accepted query types, default stage, welcome message.',
    obj({
      enabled: B('On'),
      pullIntervalMinutes: N('Pull interval minutes'),
      acceptedQueryTypes: A('Query types'),
      defaultStageId: S('Default stage id'),
      welcomeEnabled: B('Send welcome'),
      welcomeWhatsappInstanceId: S('Welcome WhatsApp instance'),
      welcomeMessageText: S('Welcome text'),
      welcomeTemplateName: S('Template name'),
      welcomeTemplateLanguage: S('Template language'),
      welcomeTemplateBodyVars: A('Template variables'),
    }),
    WRITE,
  ),
  tool(
    'get_indiamart_pull_details',
    'indiamart.read',
    'Last IndiaMART pulls: when, how many leads, errors.',
    obj({}),
    READ,
  ),
  tool(
    'get_meta_capi_status',
    'meta.read',
    "Meta Conversions API (sends ad leads' funnel stages and orders back to Meta so ads optimise for leads that become business): on/off, realtime (events go out about a minute after the change in Leadhood; the hourly sync is the catch-up), datasetId, wabaId, whatsappDatasetId, messagingDatasetId, whatsappToken (saved + hint only, never the value), ctwaRoute (which dataset and token click-to-WhatsApp events use), ctwaSetupIssue (e.g. WhatsApp dataset not set up, with blocked event count), testEventCode, currency, toggles (sendCheckout, paymentEvent, sendDisqualified, skipLowQuality), eventNames per channel (lead_ads and website: Lead, Qualified, Visit, InitiateCheckout, AddPaymentInfo, Purchase, Disqualified; ctwa / messenger / instagram: LeadSubmitted, QualifiedLead, InitiateCheckout, Purchase), lastRun and lastRealtimeRun, last30Days (counts per channel, event and status), perEvent30Days (sent / failed / blocked per event name), valueSent30Days (value per event and currency), latency7Days (avg and median seconds from the change in Leadhood to Meta, how many within 5 minutes), recentErrors (last 5 with channel, event, error).",
    obj({}),
    READ,
  ),
  tool(
    'update_meta_capi_settings',
    'meta.write',
    'Change Meta Conversions API settings. enabled needs datasetId (Events Manager dataset / pixel id). realtime = send about a minute after the change in Leadhood (default on; off = only the hourly sync). wabaId = WhatsApp Business Account id, needed only for click-to-WhatsApp leads. testEventCode = code from Events Manager → Test events (used only by send_meta_capi_test). whatsappDatasetId = dataset of the WhatsApp Business Account; click-to-WhatsApp events go there (empty = they go to datasetId). whatsappAccessToken = optional separate token for that dataset (write-only; needs whatsapp_business_management + whatsapp_business_manage_events; empty = use the main Meta Ads token). messagingDatasetId = dataset of the Page / Instagram account for Messenger and Instagram ad chats (empty = datasetId). sendCheckout = PI sent sends InitiateCheckout with the PI total. paymentEvent = add_payment_info (accepted PI is the Purchase with the PI total, each payment sends AddPaymentInfo) | purchase (each payment is a Purchase of the amount received, the accepted PI sends none) | off. sendDisqualified = bad leads send "Disqualified" so Meta learns them: lost leads, junk form leads (fake name, the same phone 3+ times in 24 hours, outside the service areas from update_lead_form_settings), and, while the lead has made no progress, fake numbers, no contact, or numbers confirmed not on WhatsApp. noReplyDays = 2–5: a form or website lead we messaged who never wrote back and made no progress (not qualified, no visit, not hot, no order) is Disqualified after that many days; 0 = off (default 3). skipLowQuality = test leads send nothing, duplicates send no Lead event. sendHighIntent = a hot ad lead (ad lead score, see get_ad_lead_scores) sends the custom event "HighIntent" once, lead forms and website leads only (default off). salesLedgerPurchases = every sale in the sales ledger of an ad lead is its own Purchase with the sale value (a PI sale keeps the PI order id, so nothing counts twice; default off). saleValueMode = exact_and_estimated (default) | exact_only; a sale without an amount never goes. personAttribution = a lead without its own ad click reports with the ad click of the same person on another lead (merged lead, earlier deal, same customer, same phone; default off); personAttributionDays = how much older than the lead that click may be, 7–365 (default 90). extraIdentifiers = hashed email, first / last name, a hashed person id and the country with lead form and website events (default off). ctwaHashedFallback = WhatsApp ad chats that came without a click id report by hashed phone + Facebook Page id (ctwaPageId, digits; Meta matches within 7 days of the ad chat, some countries only; default off). currency = only for a won lead without a PI (empty = the ad account currency); a PI always sends its own currency. Fields left out stay; null or empty clears.',
    obj({
      enabled: B('Conversions API on/off'),
      realtime: B('Send about a minute after the change in Leadhood'),
      datasetId: S('Dataset (pixel) id, digits'),
      wabaId: S('WhatsApp Business Account id, digits; empty clears'),
      whatsappDatasetId: S(
        'WhatsApp Business Account dataset id, digits; empty clears',
      ),
      whatsappAccessToken: S(
        'Token for the WhatsApp dataset (write-only); empty clears',
      ),
      messagingDatasetId: S(
        'Page / Instagram dataset id, digits; empty clears',
      ),
      testEventCode: S('Test event code; empty clears'),
      currency: S(
        '3-letter currency for a won lead without a PI; empty = ad account currency',
      ),
      sendCheckout: B('PI sent → InitiateCheckout'),
      paymentEvent: S('add_payment_info | purchase | off'),
      sendDisqualified: B('Lost lead → Disqualified'),
      skipLowQuality: B('Skip test / duplicate leads'),
      sendHighIntent: B(
        'Hot ad leads send the custom event HighIntent once (default off)',
      ),
      noReplyDays: N(
        'Days without a reply before a messaged form lead is Disqualified, 2–5; 0 = off',
      ),
      salesLedgerPurchases: B('Each sales-ledger sale of an ad lead is a Purchase with its value (default off)'),
      saleValueMode: S('exact_and_estimated (default) | exact_only'),
      personAttribution: B("Report with the same person's ad click from another lead (default off)"),
      personAttributionDays: N('How much older than the lead that click may be, 7–365 days (default 90)'),
      extraIdentifiers: B('Hashed email, name, person id and country with form and website events (default off)'),
      ctwaHashedFallback: B('WhatsApp ad chats without a click id report by hashed phone + Page id (default off)'),
      ctwaPageId: S('Facebook Page id of the WhatsApp ads, digits; empty clears'),
    }),
    WRITE,
  ),
  // get_meta_audiences, update_meta_audiences, sync_meta_audiences, exclude_meta_audience_in_ad_sets:
  // package M2, mcp-meta-audiences.tools.ts.
  tool(
    'get_meta_cost_alerts',
    'meta.read',
    'Cost-per-lead warning settings (maxCostPerLead, maxCostPerQualified, windowDays, minSpend, enabled) and the active ads over the limit right now (spend, leads, qualified, cost per lead / per qualified lead).',
    obj({}),
    READ,
  ),
  tool(
    'update_meta_cost_alerts',
    'meta.write',
    'Owner/admin: change the cost-per-lead warning. enabled = WhatsApp warning to owners/admins every morning at 10; maxCostPerLead / maxCostPerQualified in rupees (null = no limit); windowDays 1|3|7; minSpend rupees before an ad is judged. Nothing is paused on its own.',
    obj({
      enabled: B('Morning warning on/off'),
      maxCostPerLead: N('Rupees, null clears'),
      maxCostPerQualified: N('Rupees, null clears'),
      windowDays: N('1, 3 or 7'),
      minSpend: N('Rupees'),
    }),
    WRITE,
  ),
  tool(
    'pause_meta_ad',
    'meta.write',
    'Owner/admin: pause one Meta ad (its ad set and campaign keep running). Confirm with the owner first.',
    obj(
      {
        adId: S('Ad id from get_meta_cost_alerts'),
        confirm: B('Must be true'),
      },
      ['adId', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'get_meta_lead_forms',
    'meta.read',
    'The Meta instant forms the business runs: each question, the lead field its answer is saved to (owner choice or automatic), its answers with counts and how each answer is saved.',
    obj({}),
    READ,
  ),
  tool(
    'update_meta_lead_form_mapping',
    'meta.write',
    'Owner/admin: set where a form\'s answers are saved. mapping = { "<question name>": { field: "quantity_sqft"|"timeline"|"budget"|"project_type"|"material_type"|"city"|"ignore", answers: { "<raw answer>": "<label>" } } }. Replaces that form\'s mapping; new leads use it from the next sync.',
    obj(
      {
        formId: S('Form id from get_meta_lead_forms'),
        mapping: O('Question → { field, answers }'),
      },
      ['formId', 'mapping'],
    ),
    WRITE,
  ),
  tool(
    'get_lead_form_settings',
    'meta.read',
    "Meta lead form settings: createLeads (every new form submission becomes a Leadhood lead in seconds, or joins the open lead with the same phone), serviceAreas (cities / states served; a form lead from elsewhere is marked junk) and the lead form auto-reply (first WhatsApp message: number, template or text). Also the Page, whether real-time leads are subscribed, the last 7 days (created / merged / skipped) and the WhatsApp numbers to choose from. Pass instanceId to also list that number's approved templates.",
    obj({
      instanceId: S('WhatsApp number id: also return its approved templates'),
    }),
    READ,
  ),
  tool(
    'update_lead_form_settings',
    'meta.write',
    'Owner/admin: change Meta lead form settings. Only the fields given change. createLeads = make a Leadhood lead from every new form submission (source "Meta form ad", routing rules apply, no task is created). autoReply = first WhatsApp message to a new form lead: enabled, whatsappInstanceId, then by number type: DoubleTick → templateId (approved template; its variables fill from the lead); WhatsApp Cloud API → templateName + templateLanguage + templateBodyVars (one value per {{1}}, {{2}}…; {{name}} and {{city}} are filled from the form); WhatsApp Web number → text ({{name}}, {{city}}). The auto-reply is skipped for test leads, wrong numbers, submissions older than 2 hours and chats with a message in the last 24 hours. Show the owner the change first.',
    obj({
      createLeads: B('Create a Leadhood lead from every new form submission'),
      serviceAreas: A(
        'Cities / states the business serves (max 50). A form lead whose city is outside them is marked junk (outOfArea) and sent to Meta as Disqualified. Empty array = every place is fine.',
      ),
      autoReply: {
        type: 'object',
        description: 'First WhatsApp message to a new form lead',
        properties: {
          enabled: B('Auto-reply on/off'),
          whatsappInstanceId: S(
            'WhatsApp number id (from get_lead_form_settings instances)',
          ),
          templateId: S('DoubleTick: approved template id'),
          templateName: S('WhatsApp Cloud API: approved template name'),
          templateLanguage: S(
            'WhatsApp Cloud API: template language code, e.g. en',
          ),
          templateBodyVars: A(
            'WhatsApp Cloud API: one value per body variable; may use {{name}} and {{city}}',
          ),
          text: S(
            'WhatsApp Web number: the first message; may use {{name}} and {{city}}',
          ),
        },
      },
    }),
    WRITE,
  ),
  tool(
    'import_meta_form_leads',
    'meta.write',
    'Owner/admin: import the last N days of Meta lead form submissions as Leadhood leads. Dry run by default: returns what would be created, merged into a lead that exists, or skipped (test lead, organization phone number, no phone or email) and changes nothing. Run again with dryRun: false after the owner agrees. Imported leads never get the auto-reply; a submission is never imported twice.',
    obj({
      days: N('How many days back, 1–90 (default 7)'),
      dryRun: B('Default true: only show what would happen'),
      limit: N('Max submissions to check, 1–500 (default 200)'),
    }),
    WRITE,
  ),
  tool(
    'get_meta_catalog',
    'meta.read',
    'Meta product catalog sync: on/off, catalog id, products synced / left out (no photo or price), last sync and error.',
    obj({}),
    READ,
  ),
  tool(
    'update_meta_catalog',
    'meta.write',
    'Owner/admin: turn the daily product catalog sync on (syncs now) or off. Needs catalog_management on the Meta Ads token.',
    obj({ enabled: B('On or off') }, ['enabled']),
    WRITE,
  ),
  tool(
    'get_social_competitors',
    'products.read',
    "Competitors' public Instagram accounts the owner follows and their latest posts (likes, comments), read weekly; error when the Page token lacks instagram_basic.",
    obj({}),
    READ,
  ),
  tool(
    'update_social_competitors',
    'products.write',
    'Owner/admin: set the competitor Instagram usernames (max 8, replaces the list) and read their posts now.',
    obj({ usernames: A('Instagram usernames') }, ['usernames']),
    WRITE,
  ),
  tool(
    'find_meta_capi_whatsapp_dataset',
    'meta.write',
    'Find the dataset of the saved WhatsApp Business Account (wabaId) with the WhatsApp token (or the main token), create it when there is none, and save it as whatsappDatasetId so click-to-WhatsApp events go there. Fails with a readable message when the token lacks whatsapp_business_management / whatsapp_business_manage_events.',
    obj({}),
    WRITE,
  ),
  tool(
    'send_meta_capi_events',
    'meta.write',
    'Send pending Conversions API events to Meta now (they also go out about a minute after each change in Leadhood, and after every hourly Meta Ads sync, when on). dryRun=true lists what would be sent (event, value, currency) without calling Meta. resendFailed=true first gives failed and blocked events (e.g. WhatsApp dataset not set up) a fresh try; use it after fixing the setup. Only milestones from the last 7 days can be sent (Meta rule); each event goes once, each order (proforma invoice) once.',
    obj({
      dryRun: B('Only list pending events'),
      resendFailed: B('Retry failed and blocked events too'),
    }),
    WRITE,
  ),
  tool(
    'send_meta_capi_test',
    'meta.write',
    'Send one test "Lead" event with the saved test event code; it appears only in Events Manager → Test events and is never used for ads.',
    obj({}),
    WRITE,
  ),
  tool(
    'get_lead_ad_source',
    'meta.read',
    "One lead's Meta ad source: the campaign, ad set, ad and form it came from (newest first), and the Conversions API events sent to Meta for it (event, value, status, error). Empty lists when the lead did not come from a Meta ad.",
    obj({ leadId: S('Lead id') }, ['leadId']),
    READ,
  ),
  tool(
    'get_meta_ads_attributions',
    'meta.read',
    'Leads attributed to one Meta ad, ad set or campaign, with stage / score.',
    obj(
      {
        level: S('ad | campaign'),
        objectId: S('Ad or campaign id'),
        from: S('YYYY-MM-DD'),
        to: S('YYYY-MM-DD'),
        page: N('Page'),
        limit: N('Page size'),
        stageId: S('Stage'),
        scoreBand: S('Score band'),
      },
      ['level', 'objectId', 'from', 'to'],
    ),
    READ,
  ),

  // ── Operations / analytics ────────────────────────────────────────────────────────────────────
  tool(
    'export_ops_form_csv',
    'operations.read',
    'All submissions of an operations form as CSV text.',
    obj({ formId: S('Form id') }, ['formId']),
    READ,
  ),
  tool(
    'restore_ops_form_submission',
    'operations.write',
    'Restore a deleted operations form submission.',
    obj({ formId: S('Form id'), submissionId: S('Submission id') }, [
      'formId',
      'submissionId',
    ]),
    WRITE,
  ),
  tool(
    'get_recent_conversations',
    'analytics.read',
    'Latest conversations (dashboard).',
    obj({ mine: B('Only mine') }),
    READ,
  ),
  tool(
    'get_extraction_insights',
    'analytics.read',
    'What the AI has learned across leads (budgets, locations, product interest…).',
    obj({ full: B('Full detail') }),
    READ,
  ),
  tool(
    'get_ops_dashboards',
    'analytics.read',
    'Operations dashboard widgets with numbers.',
    obj({ mine: B('Only mine') }),
    READ,
  ),

  // ── Smaller app features ──────────────────────────────────────────────────────────────────────
  tool(
    'set_product_cover_image',
    'products.write',
    'Make one of a product\'s photos (kind "product") its cover (first) photo. The photo search vector is re-built from the new cover.',
    obj(
      {
        productId: S('Product UUID'),
        url: S('Photo URL already on the product'),
      },
      ['productId', 'url'],
    ),
    WRITE,
  ),
  tool(
    'remove_product_media',
    'products.write',
    'Remove a photo / video (any photo type) from a product by its URL or by mediaId. Stored files are deleted.',
    obj({
      productId: S('Product UUID (with url)'),
      url: S('Media URL'),
      mediaId: S(
        'Media id from list_product_media (instead of productId + url)',
      ),
    }),
    DESTRUCTIVE,
  ),
  tool(
    'get_category',
    'products.read',
    'One product category (name, definition, aliases, hsnCode and taxRatePct used on proforma invoices).',
    obj({ categoryId: S('Category UUID') }, ['categoryId']),
    READ,
  ),
  tool(
    'update_lead_nurture',
    'leads.write',
    "Set a lead's customer type (segment), intents, engagement status or delivery state. A type set here is a staff decision: the AI never changes it until unlockSegment. Correcting an AI-set type is logged as an ai_mistakes row (kind segment) the classifier learns from.",
    obj(
      {
        leadId: S('Lead UUID'),
        segmentId: S('Segment id (empty clears)'),
        intentIds: A('Intent ids'),
        engagementStatusId: S('Engagement status id (empty clears)'),
        nurtureDeliveryState: S('Delivery state'),
        unlockSegment: B(
          'Owner/admin: keep the type but let the AI change it again',
        ),
        dismissConflict: B(
          'Keep the current type and drop the AI disagreement',
        ),
        rejectSegment: B(
          'Not this type: clear the type, remember the rejected guess for 30 days',
        ),
      },
      ['leadId'],
    ),
    WRITE,
  ),
  tool(
    'submit_enquiry_market_quote',
    'enquiries.write',
    'Record a market / vendor quote for a lead enquiry (sourcing).',
    obj(
      {
        leadId: S('Lead UUID'),
        enquiryId: S('Enquiry id'),
        price: N('Price'),
        currency: S('Currency'),
        unit: S('Unit'),
        vendorName: S('Vendor'),
        leadTime: S('Lead time'),
        notes: S('Notes'),
        photoUrls: A('Photo URLs'),
      },
      ['leadId', 'enquiryId'],
    ),
    WRITE,
  ),
  tool(
    'get_lead_filter_fields',
    'leads.read',
    'Fields lead filters can use (for building filterSpec).',
    obj({}),
    READ,
  ),
  tool(
    'get_cold_lead_timeline',
    'followups.read',
    "A silent lead's follow-up history.",
    obj({ leadId: S('Lead UUID') }, ['leadId']),
    READ,
  ),
  tool(
    'get_followup_ai_insights',
    'followups.read',
    'AI insights on follow-up performance.',
    obj({}),
    READ,
  ),
  tool(
    'update_instagram_followup_settings',
    'settings.write',
    'Follow-up sending limits for an Instagram account.',
    obj(
      {
        instanceId: S('Instance id'),
        followupsEnabled: B('Follow-ups on'),
        followupMaxPerHour: N('Max per hour'),
        followupMinGapSeconds: N('Min gap seconds'),
        followupMaxPerDay: N('Max per day'),
        followupStartTime: S('HH:MM'),
        followupEndTime: S('HH:MM'),
        followupTimezone: S('IANA timezone'),
      },
      ['instanceId'],
    ),
    WRITE,
  ),
  tool(
    'update_messenger_followup_settings',
    'settings.write',
    'Follow-up sending limits for a Messenger page.',
    obj(
      {
        instanceId: S('Instance id'),
        followupsEnabled: B('Follow-ups on'),
        followupMaxPerHour: N('Max per hour'),
        followupMinGapSeconds: N('Min gap seconds'),
        followupMaxPerDay: N('Max per day'),
        followupStartTime: S('HH:MM'),
        followupEndTime: S('HH:MM'),
        followupTimezone: S('IANA timezone'),
      },
      ['instanceId'],
    ),
    WRITE,
  ),
  tool(
    'mark_whatsapp_group_read',
    'inbox.write',
    'Mark a WhatsApp group chat as read.',
    obj({ groupId: S('Group id') }, ['groupId']),
    WRITE,
  ),
  tool(
    'get_group_actions',
    'inbox.read',
    "A WhatsApp group's AI action (create product / fill form / tasks / call recordings / packing list / vendor products), mode, shortMessages (one-line bot replies), silent (shadow mode: reads and saves, never posts in the group), replyLanguage (english | hinglish | hindi; null = org default), allowed members, and all group members to pick from.",
    obj({ groupId: S('Group id from list_whatsapp_groups') }, ['groupId']),
    READ,
  ),
  tool(
    'list_group_action_runs',
    'inbox.read',
    'What the AI did in a WhatsApp group: each draft with sender, status (asking / confirming / saved / failed / cancelled / undone), what it read and saved.',
    obj({ groupId: S('Group id'), limit: N('How many (default 30)') }, [
      'groupId',
    ]),
    READ,
  ),
  tool(
    'update_group_actions',
    'settings.write',
    'Set what the AI does with a WhatsApp group: type none | create_product | fill_form (+ formId; extraFormIds = more forms the same group fills) | create_task (voice notes / texts become assigned office tasks sent to the doer on WhatsApp; defaultAssigneeUserId gets tasks that name nobody; alsoTellUserIds also get every task on WhatsApp with who does it and by when, plus its reminders; remindBeforeMinutes / remindLateEveryHours / remindNoDateEveryDays set the WhatsApp reminders; blockers become Help Slips) | save_call_recording (members post a call recording + the customer number, in either order or as the file caption; saved straight to call recordings, matched to the agent\'s phone calls) | make_packing_list (+ templateId = packing list format id from list_document_templates, empty = the first active one; members post a packing list photo / PDF / typed rows / voice note; the AI reads the rows (and header like stone/block no., party, date) into a packing list. a customer phone on the sheet or in the caption links the list to that lead (else link it later with link_packing_customer). packPiLink: none (default) = never linked to a PI; optional = linked when the message names a PI number; required = the bot asks for the PI number. packSendPdf (default true) = the bot makes the PDF right away and posts it in the same group (one list per photo); false = a draft to check in Leadhood, more photos within 30 min are added to it; packModel = Gemini model id that reads the photos (also for fill_form groups, e.g. handwritten registers), from list_ai_models — handwritten sheets need a stronger model than flash-lite; null = the org\'s low-effort model) | vendor_intake (members post a vendor\'s phone number, name, city, products with rates and photos / a catalogue PDF or website link; the bot finds the vendor by phone (last 10 digits) or creates a lead + vendor, saves the products as confirmed offerings, the photos to the vendor photo library and PDFs / links to the catalogue reader, then replies one line like "Saved 3 products and 5 photos for Rolex Marbles."; undo and reply-to-edit work like products; senderIsVendor = true for an open market buying-selling group where every member posts their own stock: the poster becomes the vendor with their own WhatsApp number unless another vendor number is written, and buying posts / greetings are skipped) | em_meeting (the Morning EM meeting group: allowed members write in their own words to get today\'s EM report or one member\'s EM, and an owner / admin can change the EM setup there, e.g. minimum calls, a part on / off, a question, for everyone or one member; set this group as reportGroupId in update_morning_em_settings to also get the daily report in it), provide_support (Leadhood workspace only, + supportOrgId = a workspace id from list_tenants or the Leadhood workspace itself: the group becomes that workspace\'s support group; every member is read, the AI acknowledges each message at once, answers with that workspace\'s own tools, and sends a needed code change to the owners for approval, see list_support_escalations), bot_review (owner / admin: the workspace\'s own AI replies to customers are posted here as review cards with a picture of the chat and, for the new AI, what it knew, its move, checks and hand-over; members reply 1 correct / 2 wrong + the right answer (a lesson an owner approves with "yes") / 3 give the chat to a person; options in botReview, sent fields merge; send_bot_review_test_card posts one test card), mode confirm | auto (create_task is always auto), shortMessages, allowedMembers [{phone or jid, name, can: ["start","update"]}] (max 100) — the AI reads and replies only to them; can = start (may start new items / entries) and / or update (may move open chain items forward), missing = both. listenToAll = true reads every member of the group (no list needed, people who join later too; listed members keep their own can) — use it for groups bigger than 100. Use listenToAll + senderIsVendor + silent for a market buying-selling group. itemUpdates {enabled, templateIds [chain ids, 1–10], mode auto | confirm, allowOnBehalf (default true: owner / admin / chain PCs may close someone else\'s step)} works alongside type (also with type none): a message from a step\'s doer naming an open item (its number, or an altKeyFields value from update_chain) fills that item\'s open step form from the text + photos and moves the chain on, with a ✅ line in the group; "help …" / "atka hai" raises a help slip instead; "undo" within 10 min reopens the step. Sent fields merge into the saved itemUpdates. Uses Leadhood AI per message — show the owner first.',
    obj(
      {
        groupId: S('Group id'),
        type: S(
          'none | create_product | fill_form | create_task | save_call_recording | make_packing_list | vendor_intake | em_meeting | provide_support | bot_review',
        ),
        supportOrgId: S('provide_support: workspace id this group supports (list_tenants), or the Leadhood workspace id'),
        botReview: {
          type: 'object',
          description:
            'bot_review options (only the sent fields change): actionFormat numbered (default; reply 1 / 2 / 3, always works) | poll (WhatsApp poll after each card) | buttons (experimental, WhatsApp does not show them from WhatsApp Web numbers); reasons = which cards go out (complaint, gate_blocked, safe_form, fallback, handover, new_chat, photos, rate; default all); perHour 1-60 (default 10); screenshot (default true) + screenshotMessages 6-30 (default 20) = the picture of the chat; knowBox (default true) = "What the AI knew"; dailySummary (default true) + dailySummaryHour 0-23 India time (default 9); approverUserIds / approverPhones = who may approve lessons from the group (both empty = owners / admins).',
          properties: {
            actionFormat: { type: 'string', enum: ['numbered', 'poll', 'buttons'] },
            reasons: { type: 'array', items: { type: 'string', enum: ['complaint', 'gate_blocked', 'safe_form', 'fallback', 'handover', 'new_chat', 'photos', 'rate'] } },
            perHour: { type: 'number' },
            screenshot: { type: 'boolean' },
            screenshotMessages: { type: 'number' },
            knowBox: { type: 'boolean' },
            dailySummary: { type: 'boolean' },
            dailySummaryHour: { type: 'number' },
            approverUserIds: { type: 'array', items: { type: 'string' } },
            approverPhones: { type: 'array', items: { type: 'string' } },
          },
        },
        formId: S('Operations form id (fill_form)'),
        extraFormIds: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 4,
          description:
            'fill_form: up to 4 more form ids this group fills besides formId (the full list; [] clears). Every post is read once per form, a form the post has no data for is skipped, and one photo with several entries (a register page) becomes one entry per block / row in each form it fills.',
        },
        templateId: S('Packing list format id (make_packing_list)'),
        packPiLink: S('make_packing_list: none | optional | required', {
          enum: ['none', 'optional', 'required'],
        }),
        packSendPdf: B(
          'make_packing_list: post the PDF in the group (default true)',
        ),
        packSendCsv: B(
          'make_packing_list: also post a CSV file (Excel) of the list in the group (default false)',
        ),
        packModel: S(
          'make_packing_list: Gemini model id that reads photos (null = org default)',
        ),
        defaultAssigneeUserId: S(
          'create_task: team member id who gets tasks when the message names nobody (null = the sender)',
        ),
        alsoTellUserIds: A(
          'create_task: team member ids (max 5, from list_members) who also get every task of this group on WhatsApp — e.g. the manager who gets the team\'s work done — with the doer, giver and due time, and the same reminders. [] = only the doer.',
          { type: 'string' },
        ),
        remindBeforeMinutes: N(
          'create_task: WhatsApp reminder this many minutes before the due time (0 = off, default 60, max 1440)',
        ),
        remindLateEveryHours: N(
          'create_task: after the due time, a WhatsApp reminder every this many hours while open (0 = off, default 24, max 168)',
        ),
        remindNoDateEveryDays: N(
          'create_task: work with no date, a WhatsApp reminder every this many days while open (0 = off, default 2, max 30)',
        ),
        mode: S('confirm | auto'),
        waitSeconds: N(
          "Seconds of quiet before the AI reads a member's messages (10–300, default 40)",
        ),
        aliases: A(
          'Manager-approved vocabulary {term, meaning}; merged by term (a sent term updates its meaning); listRemove {"aliases": [terms]} removes, listReplace ["aliases"] replaces (with [] clears). Never auto-learn from chat.',
          {
            type: 'object',
            properties: {
              term: { type: 'string', maxLength: 80 },
              meaning: { type: 'string', maxLength: 200 },
            },
            required: ['term', 'meaning'],
            additionalProperties: false,
          },
        ),
        instructions: S(
          'Extra hints for the AI in this group (max 2000 chars; "" clears)',
        ),
        replyLanguage: S(
          'Language of the bot replies in this group: english | hinglish | hindi; null = the org default',
          { enum: ['english', 'hinglish', 'hindi'] },
        ),
        silent: B(
          'Shadow mode: true = the agent reads the group and saves entries on its own (runs as mode auto) but never posts anything in the group (no confirmations, questions, progress, PDFs); entries it could not finish wait in the group runs. false (default) = the bot talks in the group',
        ),
        shortMessages: B(
          'true (default) = one-line bot messages (no edit hint, no upload progress, missing field named without options); false = detailed messages. Either way the bot answers questions / shows saved lists only when @mentioned or replied to',
        ),
        reportMissing: B(
          'fill_form only: true = after saving an entry the bot names the questions still empty ("Still missing: Marka, Weight") so they can be sent later with the same unique answer (e.g. the block number), and posts a reminder in the group at 11:00 and 17:00 India time listing entries of the last 7 days still incomplete and entries waiting for an answer (an entry drops off once filled); false (default) = no list, no reminder. A WhatsApp reply to the bot question about an open entry is read as the answer to that entry, from any allowed member. A post whose unique answer (block number) already has an entry always fills that entry instead of making a duplicate',
        ),
        showAnswers: B(
          'fill_form only: true = after saving (or filling an earlier entry) the bot lists every saved answer, one per line ("• Quality: Alaska Pink"), so the sender can check it and reply with a correction; a repeat post of a saved entry whose answers differ shows the saved entry and the differences and changes them only after ✅ (empty questions are filled at once). Default false',
        ),
        sameEntryKeys: A(
          'fill_form only: form question keys that name the same entry when the form has no unique question (max 3, first answered wins), e.g. ["block_no", "market_block_no"]. A post whose answer matches an earlier entry (picked answers match by value) fills / corrects that entry instead of making a new one. [] = only unique questions',
          { type: 'string' },
        ),
        allowedMembers: A(
          'Members {phone, jid, name, can: ["start","update"]} (max 100; use listenToAll for bigger groups)',
          { type: 'object', additionalProperties: true },
        ),
        listenToAll: B(
          'true = read every member of the group, no list needed (people who join later too); listed members keep their own can (e.g. update only). Default false',
        ),
        senderIsVendor: B(
          'vendor_intake only: true = the person who posts is the vendor (open market group); their own WhatsApp number is the vendor phone unless another vendor number is written. Default false',
        ),
        itemUpdates: O(
          'Move open chain items forward from messages: {enabled, templateIds, mode, allowOnBehalf}',
        ),
        ...LIST_MERGE_SCHEMA,
      },
      ['groupId'],
    ),
    WRITE,
  ),
  tool(
    'get_conversation_escalation',
    'inbox.read',
    "A chat's escalation state (paused, assigned agent, SLA).",
    obj({ conversationId: S('Conversation UUID') }, ['conversationId']),
    READ,
  ),
  // ── Vendors / suppliers: leads whose customer type runs in `collect` mode (update_customer_type mode) ──
  tool(
    'list_vendors',
    'leads.read',
    'Vendors / suppliers (contacts who sell TO the business), same list as the Vendors page: company, city, phone, chat link, status (active | needs_check | suggested_remove | removed), AI vendor check (verdict, confidence, reason), source, AI summary and categories, photo / catalogue / offering counts, up to 4 photo thumbs, latest rate with its date, offerings (product, matched org category, grade, sizes, quantity, rate, quotedAt, status ai_draft | confirmed | rejected). tab: all (default; hides removed and merged) | review (needs a check) | suggested_remove (AI says not a vendor; a person decides with decide_vendor_verdict). Paging: pass nextCursor back as cursor (page = old page mode). Needs the Vendors page. Vendor contacts are internal: never give them to a customer.',
    obj({
      search: S('Company / contact / phone / city / offering name'),
      product: S(
        'Only vendors offering this product, variant or category name (hybrid match; sort=best_match keeps the match order)',
      ),
      category: S('Category id (list_vendor_categories key) or label'),
      city: S('City filter'),
      kind: S('goods | service | other', {
        enum: ['goods', 'service', 'other'],
      }),
      status: S(
        'Profile status: active | needs_check | suggested_remove | removed (old values ai_draft | confirmed | rejected still mean offeringStatus)',
      ),
      offeringStatus: S('Only vendors with an offering in this status', {
        enum: ['ai_draft', 'confirmed', 'rejected'],
      }),
      verdict: S('AI vendor check result', {
        enum: [
          'goods_vendor',
          'service_vendor',
          'buyer',
          'auto_reply',
          'spam',
          'peer_business',
          'unclear',
        ],
      }),
      source: S('Where the vendor came from', {
        enum: [
          'chat',
          'label',
          'customer_type',
          'group',
          'capture',
          'import',
          'manual',
        ],
      }),
      hasOfferings: B(
        'true = has at least one non-rejected offering; false = nothing usable recorded yet',
      ),
      verified: B('true = reviewed by the team; false = not yet'),
      hasPhotos: B('true = has photos in the vendor photo library'),
      hasCatalogue: B('true = has a catalogue (PDF / website)'),
      noChat: B('true = no customer message yet'),
      tab: S('all | review | suggested_remove', {
        enum: ['all', 'review', 'suggested_remove'],
      }),
      sort: S(
        'last_contact (default) | products | rate_date | name | best_match (needs product)',
        {
          enum: ['last_contact', 'products', 'rate_date', 'name', 'best_match'],
        },
      ),
      cursor: S('nextCursor from the previous call'),
      withTotal: B('Also count all matching vendors (slower)'),
      page: N('Old page mode (returns total, no cursor)'),
      limit: N('Page size (1-100, default 25)'),
    }),
    READ,
  ),
  tool(
    'get_vendor',
    'leads.read',
    'One vendor, same as the vendor page: profile, AI vendor check, AI summary, offerings (with quotedAt, evidence, source, photo count), newest 60 photos (more with list_vendor_photos), catalogues, chat / call evidence (first and last customer messages, call transcript excerpts, stage, customer type, purchases), tasks on the lead (open + last 10 done, outreach campaign and outcome), possible duplicates and merged profiles. Needs the Vendors page.',
    obj(
      {
        vendorId: S('Vendor UUID'),
        includeChat: B('Kept for old clients; evidence is always included'),
      },
      ['vendorId'],
    ),
    READ,
  ),
  tool(
    'get_vendor_review_queue',
    'leads.read',
    'Vendors that still need review, each with chat evidence (first/last customer messages, stage, type, purchases) and a summary count. filter: all (default) = empty OR drafts OR unverified; empty = no usable offering; drafts = has AI-recorded offerings awaiting confirmation; unverified = profile not yet marked verified. Review loop: read the evidence → real supplier: add_vendor_offering / update_vendor_offering status=confirmed, update_vendor verified=true (vendorKind=service for transport, design, software…); not a vendor (a buyer, a Won customer, spam): decide_vendor_verdict decision=not_vendor with the right leadCustomerTypeId or clearLeadCustomerType (owner / admin / manager; the row stays as removed). The AI vendor check list is list_vendors tab=suggested_remove or review_vendor_verdicts.',
    obj({
      filter: S('all | empty | drafts | unverified'),
      includeChat: B('Attach chat evidence (default true)'),
      page: N('Page'),
      limit: N('Page size (max 50)'),
    }),
    READ,
  ),
  tool(
    'get_vendor_for_lead',
    'leads.read',
    'The vendor profile recorded for a lead/chat, or null.',
    obj({ leadId: S('Lead UUID') }, ['leadId']),
    READ,
  ),
  tool(
    'find_suppliers_for_product',
    'leads.read',
    'Who can supply a product we do not stock? Vendors whose offerings match the name a customer asked for, ranked by the same hybrid engine as product discovery (full-text + fuzzy name + semantic embedding, fused; same catalog variety = strongest, a shared distinctive product word next, category words count little). Each row has score and matchedBy (keyword | semantic | variety | name). Use when get_missing_demand_report or a lead enquiry names a product not in the catalog. Vendor contacts are internal — never give them to a customer.',
    obj(
      {
        name: S('Product / variant name as the customer said it'),
        includeDrafts: B(
          'Include AI-recorded (unconfirmed) offerings — default true',
        ),
        limit: N('Max rows (default 20)'),
      },
      ['name'],
    ),
    READ,
  ),
  tool(
    'reindex_vendor_offerings',
    'leads.write',
    'Re-link vendor offerings to the catalog and re-embed them (run after the vendor backfill script or a big catalog change). force=true recomputes all.',
    obj({
      force: B('Recompute existing links/embeddings too'),
      limit: N('Max offerings per run (default 200)'),
    }),
    WRITE,
  ),
  tool(
    'match_vendor_supply',
    'leads.read',
    'For several asked-for names at once: how many vendors offer each, with the vendors.',
    obj({ names: A('Product names') }, ['names']),
    READ,
  ),
  tool(
    'update_vendor',
    'leads.write',
    'Edit a vendor profile (company, contact, city, state, country, phone, website, kind goods | service | other, notes, AI summary, status active | needs_check, catalogue status) or mark it verified. Only the fields you send change; null clears a text field. A person-written aiSummary is never overwritten by the AI (aiSummary=null hands it back to the AI). To remove a vendor use decide_vendor_verdict. Returns the vendor like get_vendor.',
    obj(
      {
        vendorId: S('Vendor UUID'),
        company: S('Company'),
        contactName: S('Contact name'),
        city: S('City'),
        state: S('State'),
        country: S('Country'),
        phone: S('Phone'),
        website: S('Website'),
        vendorKind: S('goods | service | other', {
          enum: ['goods', 'service', 'other'],
        }),
        notes: S('Internal notes'),
        verified: B('true = reviewed by you; false clears'),
        aiSummary: S(
          'One-line summary of what they sell (max 1000 chars; null = let the AI write it)',
        ),
        status: S('active | needs_check', { enum: ['active', 'needs_check'] }),
        catalogueStatus: S('none | requested | received', {
          enum: ['none', 'requested', 'received'],
        }),
      },
      ['vendorId'],
    ),
    WRITE,
  ),
  tool(
    'add_vendor_offering',
    'leads.write',
    'Add (confirmed) what a vendor sells. rate may include the unit, e.g. "₹110 per sqft", "$4 per box". If the vendor already has this product, the fields you send update it.',
    obj(
      {
        vendorId: S('Vendor UUID'),
        rawName: S('Product / item name'),
        grade: S('Grade / quality'),
        sizes: S('Sizes'),
        thickness: S('Thickness, gauge or other dimension spec'),
        quantity: S('Available quantity'),
        rate: S('Rate, optionally with unit'),
        rateUnit: S(
          'Unit, e.g. sqft | sqm | ton | kg | litre | piece | box | bag | set',
        ),
        currency: S('INR | USD …'),
        notes: S('Notes'),
        quotedAt: S('When the vendor gave this rate (ISO date; default now)'),
        categoryId: S('Product category id (list_categories)'),
      },
      ['vendorId', 'rawName'],
    ),
    WRITE,
  ),
  tool(
    'update_vendor_offering',
    'leads.write',
    'Edit an offering or set its status: confirmed (team verified), rejected (wrong / not a real supply) or ai_draft. A new rate without quotedAt is dated now.',
    obj(
      {
        offeringId: S('Offering UUID'),
        rawName: S('Product / item name'),
        grade: S('Grade / quality'),
        sizes: S('Sizes'),
        thickness: S('Thickness, gauge or other dimension spec'),
        quantity: S('Quantity'),
        rate: S('Rate, optionally with unit'),
        rateUnit: S('Unit'),
        currency: S('Currency'),
        notes: S('Notes'),
        status: S('ai_draft | confirmed | rejected', {
          enum: ['ai_draft', 'confirmed', 'rejected'],
        }),
        quotedAt: S('When the vendor gave this rate (ISO date)'),
        categoryId: S('Product category id (list_categories); null unlinks'),
      },
      ['offeringId'],
    ),
    WRITE,
  ),
  tool(
    'delete_vendor_offering',
    'leads.write',
    'Remove an offering from a vendor.',
    obj({ offeringId: S('Offering UUID') }, ['offeringId']),
    DESTRUCTIVE,
  ),
  tool(
    'delete_vendor',
    'leads.write',
    'Hard delete (old tool): removes the vendor record, its offerings and photos for good. Prefer decide_vendor_verdict decision=not_vendor, which keeps the row as removed with the evidence. The lead and chat stay. Say what the lead is instead: leadCustomerTypeId (a buyer type from list_customer_types) or clearLeadCustomerType=true so the classifier re-types it; with neither the lead keeps its current type.',
    obj(
      {
        vendorId: S('Vendor UUID'),
        leadCustomerTypeId: S('Customer type id to give the lead'),
        clearLeadCustomerType: B("Clear the lead's customer type"),
      },
      ['vendorId'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'import_vendors',
    'leads.write',
    'Save companies read from a B2B directory (StoneContact, IndiaMART, Alibaba…) — what the Leadhood Capture browser extension sends. Lead source is web_capture and every lead gets the tag "Source: <site>" plus any tags given. importAs=lead: a normal buyer lead (deduped by phone, else company), with the page details in a lead note. importAs=vendor (default): each vendor becomes a lead with the org\'s vendor customer type (collect mode: the AI never pitches, broadcasts skip it) plus a vendor profile; offerings are saved as drafts for get_vendor_review_queue. Phones are cleaned to +countrycode. Deduped by phone: a known vendor only gets new offerings (status updated); a phone that already has a non-vendor lead is left alone (status existing_lead). Never sends a message. Max 50 vendors per call.',
    obj(
      {
        site: S('Where they were read, e.g. "StoneContact"'),
        vendors: {
          type: 'array',
          description: 'Suppliers (max 50)',
          items: obj(
            {
              company: S('Company name'),
              contactName: S('Contact person'),
              title: S('Contact job title'),
              phone: S('Phone as listed'),
              country: S('Country'),
              city: S('City'),
              address: S('Address'),
              website: S('Website'),
              established: S('Year / date established'),
              mainProducts: S('Main products as listed'),
              profileUrl: S('Supplier page on the site'),
              offerings: {
                type: 'array',
                description: 'Products they list (max 20)',
                items: obj(
                  {
                    name: S('Product name'),
                    price: S('Price text as listed, e.g. "$250 - $350 / Tons"'),
                    minOrder: S('Minimum order'),
                    grade: S('Grade'),
                    sizes: S('Sizes'),
                    url: S('Product page link'),
                  },
                  ['name'],
                ),
              },
            },
            ['company'],
          ),
        },
        assignedUserId: S(
          'Owner/admin: give the new vendor leads to this member (agents always get their own)',
        ),
        importAs: S('vendor (default) | lead — a supplier can also be a buyer'),
        tags: A('Extra tags for every new lead'),
        callTask: B('Also add a "Call" task for each new record'),
      },
      ['vendors'],
    ),
    WRITE,
  ),
];
