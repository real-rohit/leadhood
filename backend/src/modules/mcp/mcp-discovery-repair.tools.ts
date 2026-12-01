/**
 * Discovery data repair over MCP (dispatched by McpDiscoveryRepairExecutor; chat brain v3 D0):
 * the same DiscoveryRepairService and owner / admin rule as the Discovery health panel.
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

export const MCP_DISCOVERY_REPAIR_TOOLS: McpToolDef[] = [
  {
    name: 'get_discovery_data_report',
    description:
      'Search data report for Product Discovery: text vectors on the current format vs old (query-prefixed) format, other model, text changed since its vector, missing; vectors of deleted / inactive lots; colours written several ways (White / white) with the spelling to keep; lots with a blank colour; lots without a price; the confirmed colour map. Read only, no AI cost.',
    scope: 'settings.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'estimate_product_reembed',
    description:
      'Dry run of a product text re-embed: how many lots need a new text vector and why, estimated tokens and USD, dead vectors that would be purged, and minutes at the default rate. Nothing changes. Always show this to the user before start_product_reembed.',
    scope: 'settings.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'start_product_reembed',
    description:
      'Start the resumable re-embed of the product text vectors for this business (document format, current model). Costs real AI money (see estimate_product_reembed). Needs confirm: true after the user saw the estimate; without it only the estimate comes back. When it finishes, search ignores text vectors of the old format and dead vectors are purged. Owner / admin.',
    scope: 'settings.write',
    inputSchema: obj({
      confirm: B(
        'true starts the run (the user saw the estimate and said yes)',
      ),
      perMinute: N('Products per minute, 1 to 120 (default 30)'),
    }),
    annotations: WRITE,
  },
  {
    name: 'list_product_reembed_runs',
    description:
      'Re-embed runs of this business, newest first: status (running / stopping / stopped / stuck / done / failed), progress (done of total, embedded, unchanged, failed), estimated and spent USD, and the before / after report.',
    scope: 'settings.read',
    inputSchema: obj({ limit: N('How many runs (default 10, max 50)') }),
    annotations: READ,
  },
  {
    name: 'stop_product_reembed',
    description:
      'Stop a running re-embed after the current product. It can be resumed later. Owner / admin.',
    scope: 'settings.write',
    inputSchema: obj({ runId: S('Run id from list_product_reembed_runs') }, [
      'runId',
    ]),
    annotations: WRITE,
  },
  {
    name: 'resume_product_reembed',
    description:
      'Go on with a stopped, failed or stuck re-embed run from where it left off (products already done are not paid for again). Costs AI money for the rest; confirm with the user first. Owner / admin.',
    scope: 'settings.write',
    inputSchema: obj(
      {
        runId: S('Run id from list_product_reembed_runs'),
        confirm: B('true resumes (the user said yes)'),
      },
      ['runId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'purge_dead_product_vectors',
    description:
      'Delete the search vectors of deleted or inactive lots (search already ignores them). Labelled-photo vectors are kept. Without confirm only the count comes back. A lot that comes back is embedded again. Owner / admin.',
    scope: 'settings.write',
    inputSchema: obj({
      confirm: B('true deletes; without it a count comes back'),
    }),
    annotations: {
      openWorldHint: false,
      readOnlyHint: false,
      destructiveHint: true,
    },
  },
  {
    name: 'fix_product_colours',
    description:
      'Tidy colour values written several ways (White / white / WHITE). Without confirm a preview comes back (each lot before → after, and whether it comes from the catalog feed). With confirm the lots are changed and the spelling is saved, so catalog sync keeps it. keep + from pick one colour; without them every suggestion is used. Blank colours are only listed (get_discovery_data_report), never guessed. Owner / admin.',
    scope: 'settings.write',
    inputSchema: obj({
      keep: S('The spelling to keep, e.g. White'),
      from: {
        type: 'array',
        items: { type: 'string' },
        description: 'The spellings to change into keep',
      },
      confirm: B(
        'true changes the lots (the user saw the preview and said yes)',
      ),
    }),
    annotations: WRITE,
  },
];
