/**
 * Meta 360 C7 — ad AI tools: what the AI tells ad leads (ad context + per-ad playbooks), speed to
 * lead, and the hot / warm / cold ad lead score. Dispatched by McpAdAiExecutor (mcp-ad-ai.executor.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: false, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const RANGE = {
  from: S('Start date YYYY-MM-DD (default: 30 days before `to`)'),
  to: S('End date YYYY-MM-DD (default: today)'),
};

export const MCP_AD_AI_TOOLS: McpToolDef[] = [
  tool(
    'get_ad_ai_settings',
    'meta.read',
    'Ad AI settings for Meta ad leads: adContextInReplies (the AI is told which campaign / ad / lead form the lead came from and what they answered, so the first reply continues the ad instead of a generic greeting), usePlaybooks (the AI also reads the playbook attached to that campaign / ad set / ad), scoring (hot / warm / cold ad lead score on/off), hotThreshold and warmThreshold (score 1-100). The Conversions API "HighIntent" event for hot leads is in get_meta_capi_status (sendHighIntent).',
    obj({}),
    READ,
  ),
  tool(
    'update_ad_ai_settings',
    'meta.write',
    'Owner/admin: change the Ad AI settings. Fields left out stay as they are. warmThreshold must be lower than hotThreshold. Show the current settings (get_ad_ai_settings) and the change before saving.',
    obj({
      adContextInReplies: B('Tell the AI which ad / lead form the lead came from'),
      usePlaybooks: B('Let the AI read the playbook attached to the lead\'s campaign / ad set / ad'),
      scoring: B('Score ad leads hot / warm / cold'),
      hotThreshold: N('Score at or above this is hot (1-100, default 60)'),
      warmThreshold: N('Score at or above this is warm (1-100, default 30)'),
    }),
    WRITE,
  ),
  tool(
    'get_ad_speed_to_lead',
    'meta.read',
    'Speed to lead for Meta ad leads in a date range — whole account (summary) and per campaign (byCampaign), ad set (byAdset) and ad (byAd): leads, replied, waiting (older than 15 minutes with no reply yet), aiFirst / humanFirst (who sent the first reply), medianFirstReplySeconds, avgFirstReplySeconds, within5MinPct, qualified + avgHoursToQualified, visited + avgDaysToVisit, orders + avgDaysToOrder, and hot / warm / cold lead counts. Use it to find ads whose leads wait too long or never turn into visits and orders.',
    obj(RANGE),
    READ,
  ),
  tool(
    'get_ad_lead_scores',
    'meta.read',
    'Scored Meta ad leads, hottest first: score (0-100), band (hot / warm / cold), reasons (why, with points — form answers, quantity / city / budget, reply speed, engagement, price ask, buying signals, stage, proforma), the campaign / ad the lead came from, stage and owner. counts = how many hot / warm / cold. Filter by band, date range (ad lead date), campaignId or adId.',
    obj({
      band: S('hot | warm | cold (default: all)'),
      limit: N('Max leads, 1-100 (default 25)'),
      ...RANGE,
      campaignId: S('Meta campaign id'),
      adId: S('Meta ad id'),
    }),
    READ,
  ),
  tool(
    'refresh_ad_lead_scores',
    'meta.write',
    'Owner/admin: work out the ad lead scores again for the ad leads of the last `days` days (default 14, max 90; at most `limit` leads, default 200, max 500). Scores also refresh on their own after each chat turn, stage move and hourly ads sync. A lead that becomes hot for the first time triggers the ad_hot_lead routing rules and, when turned on, the Conversions API HighIntent event.',
    obj({ days: N('Days back, 1-90 (default 14)'), limit: N('Max leads, 1-500 (default 200)') }),
    WRITE,
  ),
  tool(
    'get_lead_ad_context',
    'meta.read',
    'For one lead: did it come from a Meta ad, and what the AI is told about it — ad (channel, campaign, ad, what the ad said, lead form answers), the playbook that applies (ad, else ad set, else campaign), promptBlock (the exact text added to the AI reply prompt; empty when ad context is turned off) and the lead\'s ad lead score with reasons.',
    obj({ leadId: S('Lead id') }, ['leadId']),
    READ,
  ),
  tool(
    'list_ad_playbooks',
    'meta.read',
    'Per-ad sales playbooks: what the owner wants the AI to say to leads from one campaign, ad set or ad (product, offer, priceRange, playbook text, enabled). targets = campaigns / ad sets / ads seen in the last 90 days with their lead counts, to pick the objectId from. A lead uses its ad\'s playbook, else its ad set\'s, else its campaign\'s.',
    obj({}),
    READ,
  ),
  tool(
    'save_ad_playbook',
    'meta.write',
    'Owner/admin: create or update the playbook of one campaign, ad set or ad (one per level + objectId; saving again updates it). Give at least one of product, offer, priceRange, playbook. Fields left out stay; null or "" clears a text. The AI uses the offer and price range as written for leads from that ad, and the org rules, banned words and reply checks still apply — write only what may be promised. Show the text to the user before saving.',
    obj(
      {
        level: S('campaign | adset | ad'),
        objectId: S('Meta campaign / ad set / ad id (from list_ad_playbooks targets or get_meta_ads_dashboard)'),
        objectName: S('Name shown in the list (default: the name Meta gave)'),
        product: S('What the ad sells, e.g. "Italian marble slabs 18 mm" (max 300 characters)'),
        offer: S('The offer the ad promises, e.g. "Free site visit and samples this month" (max 1000)'),
        priceRange: S('Price range the AI may say, e.g. "Rs 180-260 per sq ft" (max 300)'),
        playbook: S('How to sell to these leads: how to open, what to ask first, what to push (max 3000)'),
        enabled: B('Off = kept but not used'),
      },
      ['level', 'objectId'],
    ),
    WRITE,
  ),
  tool(
    'delete_ad_playbook',
    'meta.write',
    'Owner/admin: delete one ad playbook (id from list_ad_playbooks). Leads from that ad go back to the ad set / campaign playbook or none. Show the playbook and ask the user first. Needs confirm=true.',
    obj({ playbookId: S('Playbook id'), confirm: B('Must be true') }, ['playbookId']),
    DESTRUCTIVE,
  ),
];
