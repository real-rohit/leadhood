/**
 * Catalog knowledge over MCP (dispatched by McpCatalogKnowledgeExecutor): names the business does not
 * stock, what customers call things, and fit rules (chat brain v3, package D2). Same service and
 * permissions as the web page "What we do not stock and what customers call things".
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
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

const KIND = S(
  'entry (a name not stocked) | alias (another name or spelling) | fit_rule (which product kind suits which use)',
  {
    enum: ['entry', 'alias', 'fit_rule'],
  },
);

export const MCP_CATALOG_KNOWLEDGE_TOOLS: McpToolDef[] = [
  {
    name: 'get_catalog_knowledge',
    scope: 'products.read',
    description:
      'What we do not stock and what customers call things: names the business does not stock (what each is, how the AI answers: do_not_have | do_not_have_offer_substitute | can_source, the approved substitute products and the stated difference), aliases and spellings (alias → product, variety, category or a not-stocked name; form; source learned / person), and fit rules (product kind × use: suits | suits_with_care | not_suited, thickness note). Each row has a standing: draft | approved | rejected; only approved rows reach the AI. Also counts and whether you may approve (owner / admin).',
    inputSchema: obj({
      kind: KIND,
      status: S('Only rows with this standing: draft | approved | rejected', {
        enum: ['draft', 'approved', 'rejected'],
      }),
    }),
    annotations: READ,
  },
  {
    name: 'test_catalog_knowledge_phrase',
    scope: 'products.read',
    description:
      'Type what a customer might write and see what the AI would get: a known not-stocked name with the honest sentences ("We do not have Kota.", the approved substitute with the difference, or nothing), an alias resolution (which products or category the words mean), or nothing. Matching is exact, spelling-insensitive or sound-alike, never a guess. includeDrafts=true also shows drafts (a preview; the AI itself only ever uses approved rows).',
    inputSchema: obj(
      {
        phrase: S('The customer words, for example "kota stone ka rate"'),
        includeDrafts: B('Also match drafts (preview only). Default false'),
      },
      ['phrase'],
    ),
    annotations: READ,
  },
  {
    name: 'save_catalog_knowledge_entry',
    scope: 'products.write',
    description:
      'Add or edit a name the business does not stock. Without id: creates a draft. With id: changes only the fields you send (an approved entry edited by someone who is not owner / admin goes back to draft). answerMode: do_not_have (default: say we do not have it) | do_not_have_offer_substitute (say we do not have it, then offer the approved substitute and say the difference; needs substituteProductIds or substituteDescription) | can_source (say we do not have it and that the team can arrange it). Substitutes must be live products of this business (ids from search_products). SHOW the person the change first.',
    inputSchema: obj(
      {
        id: S('Entry id to edit; leave out to create'),
        name: S('The name customers ask for, for example "Kota"'),
        whatItIs: S('Short factual description of what it is'),
        answerMode: S(
          'do_not_have | do_not_have_offer_substitute | can_source',
          {
            enum: ['do_not_have', 'do_not_have_offer_substitute', 'can_source'],
          },
        ),
        substituteProductIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Up to 5 live product ids offered as the closest look',
        },
        substituteDescription: S(
          'Or describe the substitute by its attributes, for example "grey Indian granite"',
        ),
        difference: S('How the substitute differs from what was asked'),
      },
      [],
    ),
    annotations: WRITE,
  },
  {
    name: 'save_catalog_alias',
    scope: 'products.write',
    description:
      'Add or edit another name or spelling customers use. Without id: creates a draft. targetKind product (targetProductId) | variety (targetVarietyKey or targetVarietyName, for example "Statuario") | category (targetCategoryId from list_categories) | not_stocked (targetEntryId of a not-stocked entry). form: spelling | hinglish | sound_alike | trade_name | other. One meaning per alias. SHOW the person the change first.',
    inputSchema: obj({
      id: S('Alias id to edit; leave out to create'),
      alias: S('What customers write, for example "Bottichino"'),
      targetKind: S('product | variety | category | not_stocked', {
        enum: ['product', 'variety', 'category', 'not_stocked'],
      }),
      targetProductId: S('Product id when targetKind = product'),
      targetVarietyKey: S('Variety key when targetKind = variety'),
      targetVarietyName: S('Variety name when targetKind = variety'),
      targetCategoryId: S('Category id when targetKind = category'),
      targetEntryId: S('Not-stocked entry id when targetKind = not_stocked'),
      form: S('spelling | hinglish | sound_alike | trade_name | other', {
        enum: ['spelling', 'hinglish', 'sound_alike', 'trade_name', 'other'],
      }),
      note: S('Optional note for staff'),
    }),
    annotations: WRITE,
  },
  {
    name: 'save_catalog_fit_rule',
    scope: 'products.write',
    description:
      'Add or edit a fit rule: which product kind suits which use, for example "Polished marble" × "Kitchen counter" = suits_with_care, note "stains from lemon and oil; seal it". Without id: creates a draft. verdict: suits | suits_with_care | not_suited. SHOW the person the change first.',
    inputSchema: obj({
      id: S('Fit rule id to edit; leave out to create'),
      productKind: S(
        'Product kind, for example "Italian marble" or "Polished granite"',
      ),
      categoryId: S('Optional category id it is about'),
      useCase: S('Use, for example "Kitchen counter", "Outdoor flooring"'),
      verdict: S('suits | suits_with_care | not_suited', {
        enum: ['suits', 'suits_with_care', 'not_suited'],
      }),
      thicknessNote: S('Optional, for example "18-20 mm for flooring"'),
      notes: S('Why, and any care advice'),
    }),
    annotations: WRITE,
  },
  {
    name: 'review_catalog_knowledge',
    scope: 'products.write',
    description:
      'Owner / admin only: approve, reject, or send back to draft one entry, alias or fit rule. Approved rows change what the AI tells customers from the next message. An alias to a not-stocked name needs that entry approved first. SHOW FIRST: describe exactly what the AI will say, then call with confirm=true only after the person agrees.',
    inputSchema: obj(
      {
        kind: KIND,
        id: S('Row id from get_catalog_knowledge'),
        decision: S('approve | reject | draft', {
          enum: ['approve', 'reject', 'draft'],
        }),
        confirm: B('true after the person agreed'),
      },
      ['kind', 'id', 'decision'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_catalog_knowledge_item',
    scope: 'products.delete',
    description:
      'Delete one entry, alias or fit rule (deleting an entry also deletes its aliases). Deleting an approved row is owner / admin only. Prefer review_catalog_knowledge with decision=reject, which keeps the name from being drafted again. SHOW FIRST, then confirm=true.',
    inputSchema: obj(
      {
        kind: KIND,
        id: S('Row id from get_catalog_knowledge'),
        confirm: B('true after the person agreed'),
      },
      ['kind', 'id'],
    ),
    annotations: { ...WRITE, destructiveHint: true },
  },
  {
    name: 'draft_catalog_knowledge_from_misses',
    scope: 'products.write',
    description:
      'Turn names customers kept asking for that the catalog lacks (get_missing_demand_report; at least 2 customers or 3 asks) into draft not-stocked entries for review. Names that already have an entry or alias, in any standing, are skipped, so a rejected name never comes back. No AI cost. The same runs by itself every 6 hours.',
    inputSchema: obj({
      days: N('Look-back window in days (default 30, max 365)'),
    }),
    annotations: WRITE,
  },
];
