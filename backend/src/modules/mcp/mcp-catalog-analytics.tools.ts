/**
 * Catalogue analytics tools — who opened a catalogue, what they looked at, which products customers like.
 * Dispatched by McpCatalogAnalyticsExecutor (mcp-catalog-analytics.executor.ts). Same data and permissions as the web screens.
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
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const DAYS = N('Look back this many days (1–365). Leave out for all time.');

export const MCP_CATALOG_ANALYTICS_TOOLS: McpToolDef[] = [
  {
    name: 'get_catalog_analytics',
    scope: 'catalogs.read',
    description:
      'Stats of one catalogue: links sent / opened (open rate), visits, unique visitors, leads reached, average time, shares, prints, a products table (visits that saw each product, average time, opens, media views — including products nobody saw), top searches and categories, and recent visits (lead or Anonymous, sender, top products). Managers and owners only.',
    inputSchema: obj({ catalogId: S('Catalogue UUID'), days: DAYS }, ['catalogId']),
    annotations: READ,
  },
  {
    name: 'get_lead_catalog_views',
    scope: 'leads.read',
    description:
      'A lead\'s catalogue visits (from tracked links): when, how long, which products they looked at, what they searched, whether the link was opened on another device, and the products they liked most. Use before calling a lead.',
    inputSchema: obj({ leadId: S('Lead UUID') }, ['leadId']),
    annotations: READ,
  },
  {
    name: 'create_catalog_share_link',
    scope: 'inbox.write',
    description:
      'Make a tracked catalogue link for one customer (source "mcp"). Opens through it show on the lead\'s timeline. Give conversationId (the lead is the chat\'s active lead) or leadId. The catalogue must be public and active. This only makes the link; send it with the usual message tools.',
    inputSchema: obj(
      { catalogId: S('Catalogue UUID'), conversationId: S('Conversation UUID'), leadId: S('Lead UUID (when there is no conversation)') },
      ['catalogId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_product_interest',
    scope: 'catalogs.read',
    description:
      'Which products customers like, across catalogues. sort: score (most liked, default, plus searched-but-missing terms), rising (growth vs the previous period), skipped (seen often, rarely opened — check photo or price), ignored (in a catalogue but almost never seen — move it up). Each product: interest score, rank, trend %, view rate, average time, opens, media views, leads. Managers and owners only.',
    inputSchema: obj({
      days: DAYS,
      productId: S('One product instead of a list: its score, rank, trend, per-catalogue split and the leads who looked at it most'),
      catalogId: S('Only this catalogue'),
      sort: { type: 'string', enum: ['score', 'rising', 'skipped', 'ignored'], description: 'List to return (default score)' },
    }),
    annotations: READ,
  },
  {
    name: 'get_catalog_overview',
    scope: 'catalogs.read',
    description:
      'Org-wide catalogue KPIs: links sent / opened, visits, leads reached, average time, shares, prints; visits per day; a catalogue table (open rate, visits, top product); an agent table (links sent, open rate — whose sends get opened); recent visits. Managers and owners only.',
    inputSchema: obj({
      days: DAYS,
      catalogId: S('Only this catalogue'),
      senderId: S('Only links sent by this user'),
      trackedOnly: B('true = only visits from a known lead'),
    }),
    annotations: READ,
  },
];
