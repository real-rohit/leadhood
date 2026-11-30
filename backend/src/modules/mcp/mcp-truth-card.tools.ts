/**
 * Product truth cards over MCP (dispatched by McpTruthCardExecutor): the structured facts of each
 * product with their standing, the review queue, the photo-reading runs and the settings. Same
 * service and rules as the web page Products → Truth cards and the product page's Truth card tab.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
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

const SCOPE_ARGS = {
  productIds: A('Only these products (ids)'),
  categoryId: S('Only this category (id)'),
  onlyMissing: B('Only lots whose photos were never read'),
  feedOnly: B('Only copy the catalog feed fields (free, no photos read)'),
  limit: N('At most this many lots'),
};

export const MCP_TRUTH_CARD_TOOLS: McpToolDef[] = [
  {
    name: 'get_truth_card_overview',
    scope: 'products.read',
    description:
      'Product truth cards: the settings (on/off, photo model, photos per lot, review threshold, use in search), how many cards are filled / need review / confirmed, the attribute list of this business with allowed values, the attribute presets, and the last photo-reading runs.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'get_product_truth_card',
    scope: 'products.read',
    description:
      'The truth card of one product: every attribute with its value, its standing in plain words (from the catalog feed / read by AI from the photos with a confidence / confirmed by a person, with who and when), what the AI read, any suggestion waiting for review, the photo kinds and the one-line index entry.',
    inputSchema: obj({ productId: S('Product id') }, ['productId']),
    annotations: READ,
  },
  {
    name: 'get_truth_card_index',
    scope: 'products.read',
    description:
      'The compact catalog index: one line per active product with a truth card (name | family | colour | pattern | price | stock). Use it to scan the whole catalog.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'filter_products_by_truth_card',
    scope: 'products.read',
    description:
      'Hard filters over truth cards (exact, no similarity): facets such as {"stone_type": "marble", "base_colour": ["white", "cream"]}, priceMax / priceMin, inStock, measures such as {"thickness_mm": {"min": 18}}. Only confirmed, feed or confident values count. Returns product ids with their index line.',
    inputSchema: obj({
      facets: { type: 'object', description: 'Attribute key → value or list of values (any of them)' },
      priceMax: N('Highest price'),
      priceMin: N('Lowest price'),
      includePriceOnRequest: B('Also return price-on-request lots when a price range is given'),
      inStock: B('Only lots in stock (true) or out of stock (false)'),
      measures: { type: 'object', description: 'Number attribute key → { min, max }' },
      categoryId: S('Only this category'),
      limit: N('Max results (default 100, max 500)'),
    }),
    annotations: READ,
  },
  {
    name: 'set_product_truth_value',
    scope: 'products.write',
    description:
      'Correct one fact on a product truth card. Owner / admin: the value is confirmed at once and the AI never overwrites it. Anyone else: it is saved as a suggestion for the owner or an admin to confirm. The value must be in the attribute\'s allowed list (see get_product_truth_card). Show the change and ask before you call this.',
    inputSchema: obj(
      {
        productId: S('Product id'),
        key: S('Attribute key, e.g. base_colour'),
        value: { description: 'New value: text, number, true/false, or a list for multi-value attributes; null clears it' },
        note: S('Why (optional, shown to the reviewer)'),
      },
      ['productId', 'key', 'value'],
    ),
    annotations: WRITE,
  },
  {
    name: 'confirm_product_truth_values',
    scope: 'products.write',
    description:
      'Owner / admin only: confirm truth-card values as they are (items of productId + key), or take the waiting suggestion with useSuggestion=true. A confirmed value is never overwritten by the AI. Show the list and ask before you call this.',
    inputSchema: obj(
      {
        items: A('Values to confirm', {
          type: 'object',
          properties: { productId: S('Product id'), key: S('Attribute key'), useSuggestion: B('Take the suggested value instead') },
          required: ['productId', 'key'],
        }),
      },
      ['items'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_truth_card_review_queue',
    scope: 'products.read',
    description:
      'Truth-card values waiting for a person: low-confidence AI reads, conflicts (feed and photos disagree, or the feed differs from a confirmed value) and staff suggestions. Each item has the product, attribute, current value, the AI read with confidence and the suggestion.',
    inputSchema: obj({
      reason: S('low_confidence | conflict | staff_suggestion'),
      key: S('Only this attribute key'),
      limit: N('Max items (default 50, max 200)'),
      offset: N('Skip this many'),
    }),
    annotations: READ,
  },
  {
    name: 'bulk_confirm_truth_values',
    scope: 'products.write',
    description:
      'Owner / admin only: confirm every low-confidence AI value in the review queue at or above minConfidence (optionally only some products or attribute keys). Conflicts and staff suggestions are skipped (they need a look one by one). Show how many would be confirmed and ask first.',
    inputSchema: obj({
      minConfidence: N('Only values the AI was at least this sure of (0-1)'),
      productIds: A('Only these products'),
      keys: A('Only these attribute keys'),
    }),
    annotations: WRITE,
  },
  {
    name: 'dismiss_truth_review',
    scope: 'products.write',
    description:
      'Owner / admin only: close a review item without changing the value (the same suggestion is not raised again). Ask first.',
    inputSchema: obj({ productId: S('Product id'), key: S('Attribute key') }, ['productId', 'key']),
    annotations: WRITE,
  },
  {
    name: 'estimate_truth_card_extraction',
    scope: 'products.read',
    description:
      'What a photo-reading run would do and cost before starting it: lots, photos, model, estimated USD. Spends nothing.',
    inputSchema: obj(SCOPE_ARGS),
    annotations: READ,
  },
  {
    name: 'start_truth_card_extraction',
    scope: 'products.write',
    description:
      'Owner / admin only: fill truth cards. Copies the catalog feed fields and reads every photo of each lot with the photo model (real AI money, stops at budgetUsd, max 15). dryRun=true only shows the plan and what the feed gives, writes nothing. Truth cards must be switched on. Call estimate_truth_card_extraction first, show the cost, get a yes, then call with confirm=true.',
    inputSchema: obj({
      ...SCOPE_ARGS,
      dryRun: B('Only the plan; nothing written, no AI'),
      budgetUsd: N('Stop when the run has spent this much, USD (default from settings, max 15)'),
      confirm: B('true after the person said yes to the cost'),
    }),
    annotations: WRITE,
  },
  {
    name: 'get_truth_card_extraction',
    scope: 'products.read',
    description:
      'Photo-reading runs: without id the latest runs; with id one run (status running | paused | done | cancelled | failed, lots done, spent USD, why it paused, values set and sent to review).',
    inputSchema: obj({ id: S('Run id (optional)') }),
    annotations: READ,
  },
  {
    name: 'control_truth_card_extraction',
    scope: 'products.write',
    description:
      'Owner / admin only: pause, resume or cancel a photo-reading run. Resume continues from the lot it stopped at. Ask first.',
    inputSchema: obj({ id: S('Run id'), action: S('pause | resume | cancel') }, ['id', 'action']),
    annotations: WRITE,
  },
  {
    name: 'update_truth_card_settings',
    scope: 'products.write',
    description:
      'Owner / admin only: truth-card settings. enabled (photo reading may run), extractionModel (a Gemini photo model; empty = the business photo-reading model), maxPhotosPerLot (1-10), reviewBelow (0.3-0.95: AI values below go to review), useInSearchText (product search text built from the card), defaultBudgetUsd. Only the fields given change. Show the change and ask first.',
    inputSchema: obj({
      enabled: B('Photo reading may run'),
      extractionModel: S('Gemini model id, or empty for the photo-reading model'),
      maxPhotosPerLot: N('Photos read per lot (1-10)'),
      reviewBelow: N('Review threshold (0.3-0.95)'),
      useInSearchText: B('Build product search text from the card'),
      defaultBudgetUsd: N('Default run budget, USD (0.5-15)'),
    }),
    annotations: WRITE,
  },
  {
    name: 'update_truth_card_attributes',
    scope: 'products.write',
    description:
      'Owner / admin only: add an attribute preset (preset: natural_stone | general; existing attributes are kept), or change one attribute by id (label, allowedValues, synonyms, unit, visionHint, useAsFilter, useInSearchText, useInIndex, isActive). Show the change and ask first.',
    inputSchema: obj({
      preset: S('natural_stone | general'),
      id: S('Attribute id to change (from get_truth_card_overview)'),
      label: S('New label'),
      allowedValues: A('Allowed values (lower case)'),
      synonyms: { type: 'object', description: 'Other spelling → allowed value' },
      unit: S('Unit'),
      visionHint: S('Hint for the photo reader'),
      useAsFilter: B('Usable as a hard filter'),
      useInSearchText: B('Part of the product search text'),
      useInIndex: B('Shown in the one-line index'),
      isActive: B('Attribute in use'),
    }),
    annotations: WRITE,
  },
];
