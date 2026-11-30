/**
 * Meta pixel on hosted pages over MCP (package M5). Same SitePixelService and roles as the REST API
 * (sites/pixel): reads for owner / admin / manager, changes for owner / admin. Dispatched by
 * McpSitePixelExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };

export const MCP_SITE_PIXEL_TOOLS: McpToolDef[] = [
  {
    name: 'get_site_pixel_settings',
    scope: 'meta.read',
    description:
      "Meta pixel on the business's hosted pages (website and landing pages, catalog pages, pitches): settings (enabled, datasetId, consentMode ask / no_ask / off, pageKinds site / catalog / pitch, bannerLanguage, serverCopy), the datasets the Meta connection offers (datasetOptions; freeTextDataset true only when it offers none), the pixel id pages use (effectiveDatasetId), and leadDedupeWarning (the pixel differs from the Conversions API dataset, so the website Lead cannot be counted once). Proforma and order pages never load the pixel. Off by default. Owner, admin or manager.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_site_pixel_settings',
    scope: 'meta.write',
    description:
      'Change the Meta pixel settings for hosted pages. Only the fields given change. enabled (business-level on / off), datasetId (one of datasetOptions from get_site_pixel_settings; null = the Conversions API dataset), consentMode (ask = banner first and the pixel loads only after the visitor allows it; no_ask = loads without a banner, only where the business confirms that is allowed for its visitors: needs confirmNoAsk true and the owner\'s own confirmation; off = never load the browser pixel), pageKinds ({ site, catalog, pitch }: true / false; proforma and order are refused), bannerLanguage (auto = visitor\'s browser, or english, hindi, hinglish, russian, chinese, vietnamese, arabic, turkish, spanish, portuguese, french, indonesian), serverCopy (also send PageView / ViewContent / Contact from the server with the same event id). Show the change to the owner and save only after they say yes. Owner or admin.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        datasetId: { type: ['string', 'null'], description: 'Dataset (pixel) id from datasetOptions, or null' },
        consentMode: { type: 'string', enum: ['ask', 'no_ask', 'off'] },
        confirmNoAsk: {
          type: 'boolean',
          description: 'true only when the owner confirmed that loading without asking is allowed for their visitors',
        },
        pageKinds: {
          type: 'object',
          properties: { site: { type: 'boolean' }, catalog: { type: 'boolean' }, pitch: { type: 'boolean' } },
        },
        bannerLanguage: { type: 'string' },
        serverCopy: { type: 'boolean' },
      },
      required: [],
    },
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'get_site_pixel_health',
    scope: 'meta.read',
    description:
      "Website pixel status from Leadhood's own counts (no Meta token needed): pages where the pixel fired in the last <hours> (default 24, max 168), browser events per event name (PageView, ViewContent, Contact, Lead), how many reached Meta from the server with the same event id (server; for Lead: the CRM's own Conversions API Lead), pending, failed, skipped, the deduplication rate (share of browser events also sent by the server, so Meta counts them once) and the last server error. Owner, admin or manager.",
    inputSchema: {
      type: 'object',
      properties: { hours: { type: 'number', description: '1 to 168 (default 24)' } },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'check_site_pixel_pages',
    scope: 'meta.read',
    description:
      "Check my pages: every public page of the business (published website, public catalogs, live pitches) with whether the pixel loads there (loads, consentMode) or why not (switched_off, kind_not_covered, consent_off, no_dataset), and how many pixel events were seen there in the last day. Changes nothing. Owner, admin or manager.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
];
