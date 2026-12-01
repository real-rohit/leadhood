/**
 * AI Agent refusals over MCP (dispatched by McpAgentRefusalsExecutor): the super admin "Agent
 * refusals" page's data. Leadhood super admins only; every workspace.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const CATEGORY_HELP =
  'no_capability (it said it cannot) | tool_error (a tool failed) | no_tool_match (tool search found nothing) | no_answer (only "Done") | round_limit (ran out of tool rounds) | not_allowed (a tool was refused for this member) | partial_data (answered but said the data is incomplete)';

export const MCP_AGENT_REFUSALS_TOOLS: McpToolDef[] = [
  {
    name: 'list_agent_refusals',
    scope: 'settings.read',
    description: `Leadhood super admin only: AI Agent (Veda) turns where it refused, could not do the job or gave no answer, across every workspace, so the team can add the missing tool or fix the prompt. grouped=true (default) returns similar asks grouped (fingerprint, count, workspaces, last seen, a sample ask and reply, categories, missing-tool guess, status new | planned | fixed | wont_do, note) plus counts by category; grouped=false returns the rows newest first (workspace, member, ask, reply, category, reason, tools used). Categories: ${CATEGORY_HELP}.`,
    inputSchema: obj({
      grouped: B('Group similar asks (default true)'),
      organizationId: S('Only this workspace'),
      category: S('Only this category'),
      status: S('new | planned | fixed | wont_do'),
      from: S('From day YYYY-MM-DD (UTC)'),
      to: S('To day YYYY-MM-DD (UTC, inclusive)'),
      fingerprint: S('Only this group (rows of one group)'),
      limit: N('Max rows / groups (default 100)'),
    }),
    annotations: READ,
  },
  {
    name: 'update_agent_refusal_status',
    scope: 'settings.write',
    description:
      'Leadhood super admin only: set the team status of one or more refusal groups (fingerprints from list_agent_refusals): new | planned | fixed | wont_do, with an optional note (what was done or why not). A Fixed group that comes back turns New again. Show the change and get a yes first.',
    inputSchema: obj(
      {
        fingerprints: { type: 'array', items: { type: 'string' }, description: 'Group fingerprints' },
        status: S('new | planned | fixed | wont_do', { enum: ['new', 'planned', 'fixed', 'wont_do'] }),
        note: S('Short note (optional; leave out to keep the old note)'),
      },
      ['fingerprints', 'status'],
    ),
    annotations: WRITE,
  },
];
