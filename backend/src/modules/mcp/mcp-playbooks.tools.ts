/**
 * Setup helpers ("onboarding playbooks", docs/extension/build-plan.md Phase 3): server-side step lists
 * with done-checks for WhatsApp (QR, Meta popup, own Meta app), the Gemini and Claude keys, the team,
 * Instagram / Facebook Page and YouTube, plus guide-only tours. Same as Browser hands → Setup helpers and
 * the "Do it with Leadhood Agent" buttons. Dispatched by McpPlaybooksExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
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

export const PLAYBOOK_KEY_ENUM = [
  'evolution_qr',
  'gemini_key',
  'team_members',
  'meta_embedded',
  'ig_fb_page',
  'youtube',
  'meta_own_app',
  'claude_key',
  'ads_manager_guide',
  'fb_feed_guide',
];

export const MCP_PLAYBOOK_TOOLS: McpToolDef[] = [
  {
    name: 'list_browser_playbooks',
    scope: 'settings.read',
    description:
      'Setup helpers you may run (in order of value): key, title, surface (phone = app and web, no extension; desktop = the Leadhood Capture browser helper), guideOnly (only highlights), steps (humanOnly = sign_in / pay / otp / captcha / scan_qr / consent: the person does it), available (desktop ones need the browser helper) and the last run of each (status, current step). Start one with start_browser_playbook.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'start_browser_playbook',
    scope: 'settings.write',
    description:
      "Start a setup helper, or resume the workspace's open run of it from the last step Leadhood sees done (on any device). Returns the run: every step with status (done / current / todo / skipped), what the current step needs (fields, a link to open, or a hand-over: the person signs in, pays, types a code, scans the QR or gives consent) and any approvals asked. A desktop helper also asks the person's browser helper to start (they press Start in the side panel). Tell the user the current step in plain words; then use do_browser_playbook_step.",
    inputSchema: obj(
      {
        key: S('Which helper (list_browser_playbooks)', {
          enum: PLAYBOOK_KEY_ENUM,
        }),
        userId: S(
          'Desktop helpers: whose browser (owner/admin for a member; default yours)',
        ),
      },
      ['key'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_browser_playbook',
    scope: 'settings.read',
    description:
      'One setup helper run as it is now (every done-check runs again): steps and status, the current step, approvals and their decisions, invite links, the browser-helper task. Give runId, or key for the open run of that helper.',
    inputSchema: obj({
      runId: S('Run id (from start_browser_playbook)'),
      key: S('Or the helper key: its open run', { enum: PLAYBOOK_KEY_ENUM }),
    }),
    annotations: READ,
  },
  {
    name: 'do_browser_playbook_step',
    scope: 'settings.write',
    description:
      "Do one step of a setup helper. op run = run the step's action with input (e.g. {name} for a WhatsApp number, {members:[{email, role, name}]} for the team, {plan, interval} for an upgrade); op done = the person says they did their step (it turns done only when Leadhood sees it, e.g. the number is linked); op skip = skip an optional step. Inviting members, member pages and plan upgrades from an AI become owner approvals (the owner approves in Leadhood). API keys, tokens and client secrets are never accepted here: the person types them on the Leadhood page or app, and the AI never sees them. Show the user what you will do first and run it only after they say yes.",
    inputSchema: obj(
      {
        runId: S('Run id'),
        stepId: S('Step id (from the run)'),
        op: S('run | done | skip', { enum: ['run', 'done', 'skip'] }),
        input: {
          type: 'object',
          description: "The step's fields (never a secret)",
        },
      },
      ['runId', 'stepId', 'op'],
    ),
    annotations: WRITE,
  },
  {
    name: 'stop_browser_playbook',
    scope: 'settings.write',
    description:
      'Stop an open setup helper run (nothing already done is undone). Starting it again begins a new run that skips what is already done.',
    inputSchema: obj({ runId: S('Run id') }, ['runId']),
    annotations: WRITE,
  },
];
