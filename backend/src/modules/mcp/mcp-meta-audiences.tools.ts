/**
 * Meta audiences over MCP (package M2). Same service and rules as the REST API (meta-ads.controller.ts:
 * audiences, audiences/dry-run, audiences/sync, audiences/exclude-in-ad-sets): reading for every member
 * of the org, changes for owner / admin. Dispatched by McpMetaAudiencesExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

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
const SEND = {
  openWorldHint: true,
  readOnlyHint: false,
  destructiveHint: false,
};
const b = (description: string) => ({ type: 'boolean', description });
const n = (description: string) => ({ type: 'number', description });

export const MCP_META_AUDIENCES_TOOLS: McpToolDef[] = [
  {
    name: 'get_meta_audiences',
    scope: 'meta.read',
    description:
      "Leadhood → Meta audiences: the switch as saved (switchState on / off / never_set: never_set means the owner never switched it on, so nothing is sent), settings, and every audience with its rule, kind (seed / exclusion / lookalike), state (off, too_small = under the minimum so nothing is sent, ready, active, error), people the rule picks, people on Meta, Meta's size estimate (approxLower / approxUpper) and matchRate (Meta's estimate ÷ people sent, not an exact number), rows Meta received / could not read in the last upload, the ad sets using it, last sync and error; plus the last runs. Run dry_run_meta_audiences for fresh counts.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'dry_run_meta_audiences',
    scope: 'meta.read',
    description:
      "Counts only, nothing goes to Meta (works while audiences are off): for each audience (buyers, buyers with value, qualified, visitors, per product family / customer type when on, the exclusion list, lookalikes) how many people the rule picks, the minimum (100 for a seed, Meta's lookalike minimum), whether it is too small yet, how many would be added and removed on Meta, which identifiers they carry (phone, email, first / last name, city, country counts), the lookalike action (create / recreate / none, with the reason) and countries; people kept out of every list (opted out, blocked, vendors, own team numbers, test leads) and the exclusion parts. Owner or admin.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_meta_audiences',
    scope: 'meta.write',
    description:
      'Owner / admin: change audience settings; keys left out stay. enabled = the daily sync (off = nothing is ever sent). Seeds: seedBuyers, seedBuyersValue (value-based: each buyer carries what they bought), seedQualified, seedVisitors, seedProductFamilies, seedCustomerTypes; buyerDays / qualifiedDays 30-1095; wonLeadsAreBuyers; valueIncludesEstimated. Lookalikes: lookalikeBuyersValue, lookalikeBuyers, lookalikeQualified, lookalikeRatio 0.01-0.10, lookalikeCountries (ISO codes, empty = from where the business sells), recreateChangePct 20-100. Exclusions: excludeCustomers, excludeLostDays (0 = off), excludeJunk, excludeChattedDays (0 = off). syncMethod auto | incremental | replace. Show the change to the owner before saving; switching on starts sending hashed customer data to Meta every day.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: b('Daily sync on / off'),
        seedBuyers: b('Buyers seed'),
        seedBuyersValue: b('Buyers with value (value-based) seed'),
        seedQualified: b('Qualified leads seed'),
        seedVisitors: b('Visitors seed'),
        seedProductFamilies: b(
          'One buyers seed per product family (100+ people each)',
        ),
        seedCustomerTypes: b(
          'One qualified seed per customer type (100+ people each)',
        ),
        buyerDays: n('A sale in the last N days makes a buyer, 30-1095'),
        qualifiedDays: n('Qualified / visit in the last N days, 30-1095'),
        wonLeadsAreBuyers: b(
          'Won leads without a sales record count as buyers',
        ),
        valueIncludesEstimated: b(
          'Estimated sale amounts count in the buyer value',
        ),
        lookalikeBuyersValue: b('Value-based lookalike from buyers with value'),
        lookalikeBuyers: b('Lookalike from buyers'),
        lookalikeQualified: b('Lookalike from qualified leads'),
        lookalikeRatio: n('0.01 to 0.10'),
        lookalikeCountries: {
          type: 'array',
          items: { type: 'string' },
          description: 'ISO country codes, at most 5; empty = from the data',
        },
        recreateChangePct: n(
          'Make an unused lookalike again when this % of its seed changed, 20-100',
        ),
        excludeCustomers: b('Exclude existing customers'),
        excludeLostDays: n('Exclude people lost in the last N days, 0 = off'),
        excludeJunk: b('Exclude junk / not interested / disqualified'),
        excludeChattedDays: n(
          'Exclude people who chatted in the last N days, 0 = off',
        ),
        syncMethod: {
          type: 'string',
          description: 'auto (default) | incremental | replace',
        },
      },
      required: [],
    },
    annotations: WRITE,
  },
  {
    name: 'sync_meta_audiences',
    scope: 'meta.write',
    description:
      'Owner / admin: send the audience changes to Meta now (hashed identifiers only; adds and removes only the difference). Refused while audiences are switched off. Run dry_run_meta_audiences first, show the owner the counts and call this only after they say yes (confirm: true).',
    inputSchema: {
      type: 'object',
      properties: { confirm: b('Must be true') },
      required: ['confirm'],
    },
    annotations: SEND,
  },
  {
    name: 'exclude_meta_audience_in_ad_sets',
    scope: 'meta.write',
    description:
      'Owner / admin: add the exclusion audience to every ACTIVE ad set in the ad account. Meta may restart learning for those ad sets: confirm with the owner first.',
    inputSchema: {
      type: 'object',
      properties: { confirm: b('Must be true') },
      required: ['confirm'],
    },
    annotations: SEND,
  },
  {
    name: 'get_meta_campaign_audiences',
    scope: 'meta.read',
    description:
      'Audiences a new Meta campaign can use: each live seed / lookalike with key, name, Meta id, people and Meta size; the exclusion audience id (put it on every campaign so customers, lost, junk and chatting people are skipped); lookalike countries and whether they must go on the ad set (Graph v27+).',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
];
