/**
 * Leadhood Capture health: the extension reports what it read and whether a site reader broke;
 * these tools show the lights per site and the versions in use. Dispatched by McpCaptureHealthExecutor.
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

export const MCP_CAPTURE_HEALTH_TOOLS: McpToolDef[] = [
  {
    name: 'report_capture_run',
    scope: 'leads.write',
    description:
      'The Leadhood Capture extension reports one capture session: site, kind (vendor | lead | buylead | list), pages read / saved / skipped / failed, its version, and readerBroken = true when it could not find the fields it needs on a page it should understand (the site changed). Answers with the latest and minimum extension version.',
    inputSchema: obj(
      {
        site: S('stonecontact | indiamart | ...'),
        kind: S('vendor | lead | buylead | list (rows of a list page saved into a data set)'),
        extensionVersion: S('Extension version, e.g. 1.2.1'),
        read: N('Pages read'),
        saved: N('Companies or leads saved'),
        skipped: N('Skipped'),
        failed: N('Failed'),
        readerBroken: B('The reader could not read a page it should understand'),
        url: S('The page that failed'),
        error: S('What was missing'),
      },
      ['site', 'kind'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_capture_health',
    scope: 'leads.read',
    description:
      'Health of the Leadhood Capture extension over the last days (default 30): per site a light (green, red when its reader broke after the last good run, unknown), pages read and saved, last good run and last failure with the failing URL, plus each member\'s extension version and whether it is outdated or too old to capture, and the latest and minimum version.',
    inputSchema: obj({ days: N('Look back this many days (1-90, default 30)') }),
    annotations: READ,
  },
  {
    name: 'list_capture_runs',
    scope: 'leads.read',
    description:
      'The newest Leadhood Capture sessions: who ran them, site, pages read / saved / skipped / failed, version, and any reader failure.',
    inputSchema: obj({ limit: N('How many (1-200, default 50)') }),
    annotations: READ,
  },
];
