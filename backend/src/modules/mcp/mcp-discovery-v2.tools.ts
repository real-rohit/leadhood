/**
 * Product search engine v2 over MCP (dispatched by McpDiscoveryV2Executor): settings, a test of one
 * request with everything the engine did, and the catalog index (chat brain v3, package D3). Same
 * service and permissions as AI Orchestration → Product Discovery → Engine v2.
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
const RERANKER = S(
  'gemini_decision (Gemini decision model) | claude (the reply-tier Claude model) | rules (no model, facts only)',
  {
    enum: ['gemini_decision', 'claude', 'rules'],
  },
);

export const MCP_DISCOVERY_V2_TOOLS: McpToolDef[] = [
  {
    name: 'get_product_search_v2_settings',
    scope: 'settings.read',
    description:
      'Product search engine v2 settings: on / off (off = the old engine answers), who judges the short list (reranker: gemini_decision | claude | rules) and the Claude model, the confidence below which nothing counts as a fit, how many lots are judged and how many go to the reply, whether price-on-request lots are shown when a budget was stated, how lots without a value for a must-have are treated, in-stock only, the catalog index for the AI prompt (on / off, size cap in tokens) and the fallback to the old engine.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_product_search_v2_settings',
    scope: 'settings.write',
    description:
      'Change product search engine v2 settings (only the fields you send). enabled=true makes the AI use engine v2 for this business when it searches products, so SHOW the person the change and ask before saving. Owner, admin or Manage settings only.',
    inputSchema: obj({
      enabled: B('Use engine v2 for the AI product search'),
      reranker: RERANKER,
      claudeModel: S(
        'Claude model for the claude reranker, e.g. claude-sonnet-5-5',
      ),
      minConfidence: N(
        '0.3 to 0.95: below this a fit does not count; nothing above it = nothing fits',
      ),
      rerankCandidates: N('Lots judged per search, 3 to 20'),
      maxLots: N('Lots handed to the reply, 1 to 6'),
      priceOnRequestWithBudget: B(
        'Show price-on-request lots when the customer gave a budget (default false)',
      ),
      unrecordedAttributes: S(
        'show_as_unrecorded (default) | exclude: lots without a value for a must-have',
        { enum: ['show_as_unrecorded', 'exclude'] },
      ),
      inStockOnly: B(
        'Only lots in stock (lots without stock information stay)',
      ),
      catalogIndexEnabled: B(
        'Put the catalog index (one line per lot) in the AI prompt',
      ),
      catalogIndexMaxTokens: N(
        'Size cap of the catalog index in tokens, 2000 to 60000',
      ),
      fallBackToOldEngine: B(
        'If engine v2 fails, use the old engine for that search',
      ),
    }),
    annotations: WRITE,
  },
  {
    name: 'test_product_search_v2',
    scope: 'products.read',
    description:
      'Run one customer request through product search engine v2 exactly like the AI would, and show everything: the requirement (must-haves and nice-to-haves, each said or inferred), the stock check (a name we do not stock, an alias), the hard filters and how many lots passed, the candidates with their signals, the verdict per lot (fits / fits except X / does not fit, with confidence), the answer type (exact match / fits with one stated difference / nothing fits / not stocked), the lots with their facts and own photos, and the question when nothing fits. Nothing is sent to anyone. A model reranker costs a fraction of a cent per test.',
    inputSchema: obj(
      {
        request: S(
          'What the customer said, e.g. "light grey marble 18 mm under 250"',
        ),
        query: S(
          'The search words the AI would pass; leave out to use the request',
        ),
        category: S('Category the AI would pass'),
        color: S('Colour the AI would pass'),
        maxPrice: N('Budget ceiling the AI would pass'),
        minPrice: N('Budget floor the AI would pass'),
        reranker: RERANKER,
        earlier: {
          type: 'array',
          description: 'Earlier chat lines, oldest first',
          items: obj(
            {
              who: S('customer | business', { enum: ['customer', 'business'] }),
              text: S('The line'),
            },
            ['who', 'text'],
          ),
        },
      },
      ['request'],
    ),
    annotations: READ,
  },
  {
    name: 'get_product_catalog_index',
    scope: 'products.read',
    description:
      'The catalog index engine v2 can put in the AI prompt: one compact line per live lot (name, type, family, colour, lightness, pattern, thickness, price, stock) from the product fact cards, its size in tokens against the cap, how many lots have no fact card yet, and whether it is on.',
    inputSchema: obj({
      includeText: B('Also return the index text (default false: counts only)'),
    }),
    annotations: READ,
  },
];
