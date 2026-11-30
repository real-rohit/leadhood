/**
 * Meta signals over MCP (package M0): the signal health grid, "what Meta knows about this lead" and
 * the owner-started catch-up. Same services and rules as the REST API (meta-ads.controller.ts:
 * capi/health, capi/leads/:leadId, capi/catch-up): reads for owner / admin / manager, catch-up for
 * owner / admin. Settings stay in update_meta_capi_settings. Dispatched by McpMetaSignalsExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};

export const MCP_META_SIGNALS_TOOLS: McpToolDef[] = [
  {
    name: 'get_meta_signal_health',
    scope: 'meta.read',
    description:
      'Meta signal health: for each channel (lead_ads, ctwa, messenger, instagram, website) and stage (lead, qualified, visit, checkout, purchase, payment, lost, high_intent), how many ad leads were eligible in the window, how many events Meta got (sent), will get on the next run (pending), Meta refused (blocked) and could not be sent, with the reason in plain words (reasonText: too_late = recorded more than 7 days after it happened, no_click_id = ad chat without a click id, no_value = sale has no amount, not_on_channel = Meta has no such event on chat ads, …). Also: value sent per currency, lastErrorByChannel, matchStrength30Days (our estimate per channel from the identifier kinds sent: strong / good / fair / weak; "<channel>:next" = what pending events would carry), identifierKinds30Days, clickUnknown (ad chats without a click id, and how many have a sale), missingAttribution (sales on Meta-source leads with no known ad click, unlinked sales), valueChangedAfterSend (Meta has no way to update a sent event), settings (salesLedgerPurchases, saleValueMode, personAttribution, extraIdentifiers, ctwaHashedFallback, sendHighIntent). Owner, admin or manager.',
    inputSchema: {
      type: 'object',
      properties: {
        days: {
          type: 'number',
          description: 'Look-back window in days, 7 to 180 (default 90)',
        },
      },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'get_lead_meta_signals',
    scope: 'meta.read',
    description:
      'What Meta knows about one lead: the ad click its events use (own click, or another lead of the same person with the rule: merged / previous_deal / same_customer / same_phone, or click_unknown for an ad chat without a click id), every event sent with status, value, value standing and the kinds of identifiers sent (never the values), and what has not gone yet with the reason in plain words. Owner, admin or manager.',
    inputSchema: {
      type: 'object',
      properties: { leadId: { type: 'string', description: 'Lead id' } },
      required: ['leadId'],
    },
    annotations: READ,
  },
  {
    name: 'catch_up_meta_signals',
    scope: 'meta.write',
    description:
      "Owner-started catch-up: rebuilds person links, recovers click ids from stored webhooks, then sends every ad-lead event still inside Meta's 7-day window that was never sent (at most 1000 per run). Older outcomes cannot be sent (Meta refuses events older than 7 days) and are only counted. Always run with dryRun true first, show the counts (pending, alreadySent, tooLate, notSendable, blocked) and send only after the owner says yes. Owner or admin.",
    inputSchema: {
      type: 'object',
      properties: {
        dryRun: {
          type: 'boolean',
          description: 'true = counts only, nothing is sent (default true)',
        },
      },
      required: [],
    },
    annotations: {
      openWorldHint: true,
      readOnlyHint: false,
      destructiveHint: false,
    },
  },
];
