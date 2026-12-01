/**
 * Vendor suite tools (docs/vendors/contracts.md §6): vendor check + review, merge, bulk, stats,
 * photo library, catalogues, photo search, outreach campaigns, photo matches under customer photos.
 * Dispatched by McpVendorSuiteExecutor (mcp-vendor-suite.executor.ts) with the same services, the
 * same Vendors page gate (assertVendorsAccess) and the same role rules as the REST endpoints.
 * The older vendor tools (list_vendors, get_vendor, update_vendor, offerings, import_vendors,
 * delete_vendor …) stay in mcp-coverage.tools.ts.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (description: string, items: Record<string, unknown> = { type: 'string' }) => ({
  type: 'array',
  description,
  items,
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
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

const GATE = 'Needs the Vendors page.';
const MANAGERS = 'Owner, admin or manager only.';

/** Same filters as list_vendors / the Vendors page (used by export and outreach). */
const VENDOR_FILTERS = {
  search: S('Company / contact / phone / city / offering name'),
  product: S('Vendors offering this product, variant or category name'),
  category: S('Category key from list_vendor_categories, or a label'),
  city: S('City'),
  kind: S('goods | service | other', { enum: ['goods', 'service', 'other'] }),
  status: S('Profile status: active | needs_check | suggested_remove | removed'),
  offeringStatus: S('Has an offering in this status', { enum: ['ai_draft', 'confirmed', 'rejected'] }),
  verdict: S('AI vendor check result', {
    enum: ['goods_vendor', 'service_vendor', 'buyer', 'auto_reply', 'spam', 'peer_business', 'unclear'],
  }),
  source: S('Where the vendor came from', {
    enum: ['chat', 'label', 'customer_type', 'group', 'capture', 'import', 'manual'],
  }),
  hasOfferings: B('Has at least one non-rejected offering'),
  verified: B('Reviewed by the team'),
  hasPhotos: B('Has photos'),
  hasCatalogue: B('Has a catalogue'),
  noChat: B('No customer message yet'),
  tab: S('all | review | suggested_remove', { enum: ['all', 'review', 'suggested_remove'] }),
};

/** Filter for outreach (subset the outreach service accepts). */
const OUTREACH_FILTER = {
  type: 'object',
  description: 'Pick vendors by filter instead of vendorIds (same meaning as list_vendors)',
  properties: {
    search: VENDOR_FILTERS.search,
    product: VENDOR_FILTERS.product,
    category: VENDOR_FILTERS.category,
    city: VENDOR_FILTERS.city,
    kind: VENDOR_FILTERS.kind,
    hasCatalogue: VENDOR_FILTERS.hasCatalogue,
    hasPhotos: VENDOR_FILTERS.hasPhotos,
    noChat: VENDOR_FILTERS.noChat,
    source: VENDOR_FILTERS.source,
  },
  additionalProperties: false,
};

const PHOTO_FILE = obj(
  {
    fileName: S('File name, e.g. alaska-gold.jpg'),
    mimeType: S('image/jpeg | image/png | image/webp | image/heic'),
    fileData: S('Photo as base64 (or a data: URL)'),
    fileUrl: S('Public https link to the photo (instead of fileData)'),
  },
  ['fileName', 'mimeType'],
);

export const MCP_VENDOR_SUITE_TOOLS: McpToolDef[] = [
  // ── Overview ──
  tool('get_vendor_stats', 'leads.read',
    `Whole-organization vendor numbers (the Vendors page cards; filters do not change them): vendors, withProducts, withPhotos, withCatalogue, needsReview, suggestedRemove (AI says not a vendor), removed, draftOfferings, openOutreach (open outreach tasks), photos, photosPending (not read by the AI yet). ${GATE}`,
    obj({}), READ),
  tool('list_vendor_categories', 'leads.read',
    `Category chips of the Vendors page: {key, label, categoryId, count} = how many active vendors sell in that category (offering category or AI category), most first, at most 40. Pass key as category to list_vendors. ${GATE}`,
    obj({}), READ),
  tool('list_vendor_filters', 'leads.read',
    `Values for the Vendors page filters (cities, kinds and their counts; removed vendors not counted). ${GATE}`,
    obj({}), READ),
  tool('list_vendor_duplicates', 'leads.read',
    `Groups of vendor profiles that share a phone number (last 10 digits) or a chat. Merge each group with merge_vendors. ${GATE}`,
    obj({}), READ),
  tool('export_vendors', 'leads.read',
    `Vendors as CSV text (English headers: Name, Company, Contact, Phone, City, State, Country, Kind, Status, Verdict, Products, Latest rate, Rate date, Photos, Catalogue, Last contact, Lead link). Same filters as list_vendors, or ids. At most 2,000 rows. Vendor contacts are internal: never give them to a customer. ${GATE}`,
    obj({ ...VENDOR_FILTERS, ids: A('Only these vendor UUIDs') }), READ),

  // ── Vendor check (AI suggests, people decide) ──
  tool('review_vendor_verdicts', 'leads.read',
    `The AI vendor check review list. tab=suggested_remove (default) = profiles the AI says are not vendors (buyer, auto-reply, spam, peer business), each with verdict, confidence and a one-line reason with evidence; tab=review = profiles that need a check (unclear or not checked). The AI never removes a vendor: show the list to the user and let them decide (decide_vendor_verdict). Paging: pass nextCursor back as cursor. ${GATE}`,
    obj({
      tab: S('suggested_remove (default) | review', { enum: ['suggested_remove', 'review'] }),
      verdict: VENDOR_FILTERS.verdict,
      search: VENDOR_FILTERS.search,
      sort: S('last_contact (default) | products | rate_date | name', { enum: ['last_contact', 'products', 'rate_date', 'name'] }),
      cursor: S('nextCursor from the previous call'),
      limit: N('Page size (1-100, default 25)'),
      withTotal: B('Also count all matching vendors'),
    }), READ),
  tool('check_vendor', 'leads.write',
    `Run the vendor check on one profile now: rules first (repeated auto-reply text, Auto-Reply / Junk labels, bot echo), then the AI reads the chat, call transcripts and photo captions (uses AI budget; the org spend cap applies). Returns verdict (goods_vendor | service_vendor | buyer | auto_reply | spam | peer_business | unclear), confidence, reason and the new status. A remove verdict only SUGGESTS removal (status suggested_remove). A person's decision is kept as it is. ${GATE}`,
    obj({ vendorId: S('Vendor UUID') }, ['vendorId']), WRITE),
  tool('decide_vendor_verdict', 'leads.write',
    `A person's decision on one or more vendor profiles. Call it only when the user decided; never decide on your own from the AI's suggestion. not_vendor: status removed (kept with its evidence, hidden from the list), the vendor label / tag is taken off the chat and the lead gets leadCustomerTypeId, or its type is cleared (clearLeadCustomerType) so the classifier re-types it. keep: a real vendor (status active, verified). ${MANAGERS} ${GATE}`,
    obj({
      vendorIds: A('Vendor UUIDs (1-200)'),
      decision: S('not_vendor | keep', { enum: ['not_vendor', 'keep'] }),
      leadCustomerTypeId: S('not_vendor: customer type id to give the lead (list_customer_types)'),
      clearLeadCustomerType: B('not_vendor: clear the lead\'s customer type'),
      note: S('Why (kept with the decision, max 500 chars)'),
    }, ['vendorIds', 'decision']), WRITE),
  tool('bulk_vendor_action', 'leads.write',
    `One action on up to 200 vendors: verify | unverify | not_vendor | keep (these two: owner, admin or manager) | recheck (vendor check again, at most 50 per call, the rest come back as skipped "limit") | reprofile (AI reads their chat, calls, photos and catalogues again). Returns {action, updated, skipped[{vendorId, reason}]}. ${GATE}`,
    obj({
      action: S('verify | unverify | not_vendor | keep | recheck | reprofile', {
        enum: ['verify', 'unverify', 'not_vendor', 'keep', 'recheck', 'reprofile'],
      }),
      vendorIds: A('Vendor UUIDs (1-200)'),
      leadCustomerTypeId: S('not_vendor: customer type id to give the leads'),
      clearLeadCustomerType: B('not_vendor: clear the leads\' customer type'),
    }, ['action', 'vendorIds']), WRITE),
  tool('merge_vendors', 'leads.write',
    `Merge duplicate vendor profiles INTO targetId: offerings (the target's row wins on the same product, its empty fields are filled), photos and catalogues move; each source gets status removed and points to the target. Use list_vendor_duplicates to find them. ${MANAGERS} ${GATE}`,
    obj({ targetId: S('Vendor UUID that stays'), sourceIds: A('Vendor UUIDs merged into it (1-20)') }, ['targetId', 'sourceIds']), WRITE),
  tool('reprofile_vendor', 'leads.write',
    `Queue the AI vendor profiler now: it reads the chat, call transcripts, photos, catalogues and website again and updates the offerings (with rate dates and evidence), the one-line summary and categories. People's confirmed or edited offerings and a person-written summary are never overwritten. withVerdict=true runs the vendor check first. Returns {queued} (false when AI vendor processing is off). ${GATE}`,
    obj({ vendorId: S('Vendor UUID'), withVerdict: B('Run the vendor check first') }, ['vendorId']), WRITE),

  // ── Settings ──
  tool('get_vendor_settings', 'leads.read',
    `Vendor suite settings: aiProcessing (vendor check, profiler, photo reading, catalogue reading), photoMatch (match customer photos to stock), vendorMatches (also show vendor matches under customer photos, only to members with the Vendors page), dailyPhotoLimit, dailyPageLimit and usedToday {photos, pages}, defaultMarginPct and defaultMarginFixed (default margin for publish_vendor_products_to_catalog), groupAutoCatalog (group-posted vendor products go to the catalog at that margin), autoAskRates (the AI messages a vendor privately, 9:00-20:00 org time, at most 3 times 3 days apart, to ask the rate of products saved without one; default true). ${GATE}`,
    obj({}), READ),
  tool('update_vendor_settings', 'leads.write',
    `Change vendor suite settings; only the fields you send change. Owner or admin only. ${GATE}`,
    obj({
      aiProcessing: B('AI vendor check, profiler, photo reading and catalogue reading (default true)'),
      photoMatch: B('Match customer photos to stock and save the match (default true)'),
      vendorMatches: B('Also find vendor matches under customer photos (default true)'),
      dailyPhotoLimit: N('Photos read by the AI per day (0-5000, default 300)'),
      dailyPageLimit: N('PDF / website pages read per day (0-2000, default 200)'),
      defaultMarginPct: N('Default margin % on the vendor rate when publishing to the catalog (0-1000, default 0)'),
      defaultMarginFixed: N('Default fixed margin added on top of the vendor rate (default 0)'),
      autoAskRates: B('The AI asks a vendor, in their private WhatsApp chat, for the rate of products that have none (default true; only products saved from 13 Nov 2026)'),
      groupAutoCatalog: B('Products posted in an "Add vendor products" WhatsApp group go straight to our catalog at the default margin (only ones with a rate; default false)'),
    }), WRITE),

  tool('list_vendor_products', 'leads.read',
    `Every vendor's products in ONE list (same data as each vendor's Products tab): product, grade, size, thickness, quantity, the vendor's rate with unit and date, vendor name / city / phone, status (ai_draft | confirmed), photo count and a photo preview, and catalogState (ready | no_rate | needs_confirm | in_catalog | published | price_changed). Rejected products are left out. show: all | missing_rate | in_catalog | not_in_catalog | needs_review. Paging: page + limit (max 100) -> {items, total, page, limit}. Use preview_vendor_catalog / publish_vendor_products_to_catalog with the offeringId values to add products to our catalog. ${GATE}`,
    obj({
      search: S('Product, vendor, contact or city'),
      show: S('all (default) | missing_rate | in_catalog | not_in_catalog | needs_review', { enum: ['all', 'missing_rate', 'in_catalog', 'not_in_catalog', 'needs_review'] }),
      vendorId: S('Only this vendor'),
      page: N('Page, from 1'),
      limit: N('Per page, 1-100 (default 25)'),
    }), READ),

  // ── Publish to our catalog (margin) ──
  tool('preview_vendor_catalog', 'leads.read',
    `Show what vendor products would sell for in OUR catalog, with the margin: selling price = vendor rate x (1 + margin% / 100) + fixed margin. Per product: vendor, cost, margin and where it came from (item | request | org_default | none), selling price, state (ready | no_rate | needs_confirm | in_catalog | published | price_changed), photos and a warning. Writes nothing. Show this to the owner before publish_vendor_products_to_catalog. ${MANAGERS} ${GATE}`,
    obj({
      items: A('Products (1-50): {offeringId, marginPct?, marginFixed?} (own margin overrides the one below)', { type: 'object', additionalProperties: true }),
      marginPct: N('Margin % for items without their own (else the org default from get_vendor_settings)'),
      marginFixed: N('Fixed margin added on top (same currency as the rate)'),
    }, ['items']), READ),
  tool('publish_vendor_products_to_catalog', 'leads.write',
    `Add vendor products to OUR product catalog at the margin price, so the AI can find and pitch them to leads. Creates a normal product (name, specs, our price, up to 5 of the product's photos, category); it never carries the vendor's name, phone, notes or cost. Only confirmed products with a rate; a product already in the catalog is skipped; publishing again updates the price of the product made from it. Always run preview_vendor_catalog first and get the owner's OK. Returns {results[{offeringId, outcome created | updated | skipped, productId, sellingPrice, photos, reason}], created, updated, skipped}. ${MANAGERS} ${GATE}`,
    obj({
      items: A('Products (1-50): {offeringId, marginPct?, marginFixed?}', { type: 'object', additionalProperties: true }),
      marginPct: N('Margin % for items without their own (else the org default)'),
      marginFixed: N('Fixed margin added on top'),
      categoryId: S('Catalog category id for the new products (else each product\'s own category)'),
    }, ['items']), WRITE),

  // ── Photo library ──
  tool('list_vendor_photos', 'leads.read',
    `A vendor's photo library, newest first: each photo with product name, caption (the user's edit, else the AI's), tags, linked offering, source (chat | group | catalogue_pdf | website | upload), page number and a signed thumb link. Paging: pass nextCursor back as cursor. ${GATE}`,
    obj({
      vendorId: S('Vendor UUID'),
      offeringId: S('Only photos linked to this offering'),
      q: S('Search product name / caption'),
      cursor: S('nextCursor from the previous call'),
      limit: N('Page size (1-100, default 30)'),
    }, ['vendorId']), READ),
  tool('add_vendor_photos', 'leads.write',
    `Add 1-10 photos to a vendor's photo library (base64 fileData or a public fileUrl; JPEG / PNG / WebP / HEIC, at most 15 MB each). The same photo twice is skipped (duplicates count). The AI then names and describes each photo and makes it searchable by photo. ${GATE}`,
    obj({
      vendorId: S('Vendor UUID'),
      files: A('Photos (1-10)', PHOTO_FILE),
      offeringId: S('Link the photos to this offering'),
      productName: S('Product name for all these photos'),
    }, ['vendorId', 'files']), WRITE),
  tool('update_vendor_photo', 'leads.write',
    `Edit a vendor photo: productName, caption (your edit wins over the AI's; null clears your edit) or offeringId (an offering of the same vendor; null unlinks). ${GATE}`,
    obj({
      mediaId: S('Photo id from list_vendor_photos'),
      productName: S('Product name (null clears)'),
      caption: S('Caption (null clears)'),
      offeringId: S('Offering UUID of the same vendor (null unlinks)'),
    }, ['mediaId']), WRITE),
  tool('delete_vendor_photo', 'leads.write',
    `Remove a photo from a vendor's library (the same photo is not added again later). Needs confirm=true. ${GATE}`,
    obj({ mediaId: S('Photo id'), confirm: B('Must be true') }, ['mediaId', 'confirm']), DESTRUCTIVE),
  tool('reembed_vendor_photo', 'leads.write',
    `Have the AI read a vendor photo again (name, caption, photo search). Uses AI budget. ${GATE}`,
    obj({ mediaId: S('Photo id') }, ['mediaId']), WRITE),
  tool('search_vendors_by_photo', 'leads.read',
    `Which vendors have this product? Finds the nearest vendor photos to a photo and groups them by vendor, best first, each with its matching photos and score. Give exactly one of: messageId (a photo in a chat), mediaId (a vendor photo), fileData (base64) + mimeType, or fileUrl. queryCaption = what the AI sees in the photo. Uses AI budget. Vendor contacts are internal: never give them to a customer. ${GATE}`,
    obj({
      messageId: S('Chat message id of a photo'),
      mediaId: S('Vendor photo id'),
      fileData: S('Photo as base64'),
      mimeType: S('Photo type with fileData, e.g. image/jpeg'),
      fileUrl: S('Public https link to the photo'),
      limit: N('Max vendors (1-50, default 20)'),
    }), READ),

  // ── Catalogues ──
  tool('list_vendor_catalogues', 'leads.read',
    `A vendor's catalogues (PDF, website, photo sets), newest first, with status queued | reading | done | failed, pages read, products and photos found and the error. ${GATE}`,
    obj({ vendorId: S('Vendor UUID') }, ['vendorId']), READ),
  tool('get_vendor_catalogue', 'leads.read',
    `One vendor catalogue with its reading status. ${GATE}`,
    obj({ catalogueId: S('Catalogue id') }, ['catalogueId']), READ),
  tool('add_vendor_catalogue', 'leads.write',
    `Give a vendor catalogue to the AI: a website / PDF link (url), or a file (fileData base64 + fileName + mimeType; PDF or one photo, at most 25 MB). The AI reads it in the background: product rows (name, grade, sizes, rate) become draft offerings with the page as evidence and the photos go to the vendor's photo library. Check progress with get_vendor_catalogue. Uses AI budget (daily page limit applies). ${GATE}`,
    obj({
      vendorId: S('Vendor UUID'),
      url: S('Website or PDF link (http / https)'),
      fileData: S('PDF or photo as base64'),
      fileName: S('File name, e.g. catalogue.pdf'),
      mimeType: S('application/pdf or image/…'),
      kind: S('pdf | website | images (optional; guessed when left out)', { enum: ['pdf', 'website', 'images'] }),
    }, ['vendorId']), WRITE),
  tool('retry_vendor_catalogue', 'leads.write',
    `Read a failed (or finished) vendor catalogue again. ${GATE}`,
    obj({ catalogueId: S('Catalogue id') }, ['catalogueId']), WRITE),

  // ── Photo matches under customer photos ──
  tool('get_message_photo_match', 'leads.read',
    `What a customer photo in a chat matched: our stock products (productIds, matchMode exact | similar | empty) and, when stock is weak, vendors that have it (vendorMatches: vendor, city, product, photo, score). Internal only: never send vendor matches to the customer. ${GATE}`,
    obj({ messageId: S('Chat message id of the customer photo') }, ['messageId']), READ),
  tool('ask_vendor_draft', 'leads.read',
    `Draft for asking a matched vendor about a customer's photo: the vendor's chat, an English draft ("Hello, do you have this? Please share the rate and stock.") and the photo to attach. Sends nothing; the user sends it from the vendor chat. ${GATE}`,
    obj({ messageId: S('Chat message id of the customer photo'), vendorId: S('Vendor UUID from vendorMatches') }, ['messageId', 'vendorId']), READ),

  // ── Outreach campaigns (ask vendors for catalogues / rates) ──
  tool('list_vendor_outreach', 'leads.read',
    `Vendor outreach campaigns with progress (tasks open / done, outcomes). status: active (default) | done | cancelled | all. Their tasks are on the Tasks board (list_tasks campaignId=…). ${GATE}`,
    obj({ status: S('active | done | cancelled | all', { enum: ['active', 'done', 'cancelled', 'all'] }) }), READ),
  tool('preview_vendor_outreach', 'leads.read',
    `Before create_vendor_outreach: how many vendors a campaign would reach and how they split over the assignees, plus skipped vendors with the reason (removed, no_phone, open_outreach_task, deleted_lead). Give vendorIds or filter. Changes nothing. ${GATE}`,
    obj({
      vendorIds: A('Vendor UUIDs (max 500)'),
      filter: OUTREACH_FILTER,
      assigneeIds: A('Team member user ids who will ask (1-20)'),
    }, ['assigneeIds']), READ),
  tool('create_vendor_outreach', 'leads.write',
    `Start a vendor outreach campaign: one task per vendor ("Ask <name> for their catalogue" / "…for their latest rates") shared round-robin over the assignees (sorted by city, then name), due dueAt, in their Sales tasks. The vendor lead's owner does not change. goal catalogue (default) also marks the vendor's catalogue as requested; when the catalogue arrives the task closes by itself. messageTemplate = the request text ({name} = vendor name; default English text by goal). repeatDays (30-365) = ask again that many days after each task is done. Preview first with preview_vendor_outreach. ${MANAGERS} ${GATE}`,
    obj({
      name: S('Campaign name'),
      vendorIds: A('Vendor UUIDs (max 500)'),
      filter: OUTREACH_FILTER,
      assigneeIds: A('Team member user ids (1-20)'),
      goal: S('catalogue | rates | custom', { enum: ['catalogue', 'rates', 'custom'] }),
      messageTemplate: S('Request text, English; {name} = vendor name'),
      dueAt: S('Task due date-time (ISO)'),
      repeatDays: N('Ask again every N days (30-365)'),
      priority: S('low | medium | high | urgent', { enum: ['low', 'medium', 'high', 'urgent'] }),
    }, ['name', 'assigneeIds', 'dueAt']), WRITE),
  tool('get_vendor_outreach', 'leads.read',
    `One outreach campaign with progress and its tasks (vendor, assignee, status, outcome). progressOnly=true returns only the progress numbers. ${GATE}`,
    obj({ campaignId: S('Campaign id'), progressOnly: B('Only the progress numbers') }, ['campaignId']), READ),
  tool('update_vendor_outreach', 'leads.write',
    `Change an outreach campaign; only the fields you send change. status=cancelled cancels its open tasks; status=done closes the campaign. repeatDays null stops repeating; messageTemplate null goes back to the default text. ${MANAGERS} ${GATE}`,
    obj({
      campaignId: S('Campaign id'),
      name: S('Name'),
      messageTemplate: S('Request text ({name} = vendor name); null = default'),
      dueAt: S('Due date-time for its open tasks (ISO)'),
      repeatDays: N('30-365; null stops repeating'),
      status: S('active | done | cancelled', { enum: ['active', 'done', 'cancelled'] }),
    }, ['campaignId']), WRITE),
  tool('set_vendor_outreach_outcome', 'leads.write',
    `Close an outreach task with its outcome: catalogue_received | no_answer | not_interested | wrong_number (+ optional note). The task's assignee, or an owner, admin or manager. ${GATE}`,
    obj({
      taskId: S('Outreach task id (get_vendor_outreach / list_tasks)'),
      outcome: S('catalogue_received | no_answer | not_interested | wrong_number', {
        enum: ['catalogue_received', 'no_answer', 'not_interested', 'wrong_number'],
      }),
      note: S('Note (max 1000 chars)'),
    }, ['taskId', 'outcome']), WRITE),
  tool('send_vendor_outreach_request', 'inbox.write',
    `Send the outreach request in the vendor's WhatsApp chat as the user (normal chat send; WhatsApp window rules apply). text = your own words, else the campaign's template. Sends a real message: only when the user asked. The task's assignee, or an owner, admin or manager. ${GATE}`,
    obj({ taskId: S('Outreach task id'), text: S('Message text (English; max 2000 chars)') }, ['taskId']), SEND),
];
