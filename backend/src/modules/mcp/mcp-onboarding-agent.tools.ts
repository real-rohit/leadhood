/**
 * Agent-led onboarding over MCP (docs/agent-memory/CONTRACT.md "Onboarding agent"): the same session,
 * rules and writes as the onboarding chat panel. Gated by the agentLedOnboarding org module.
 * Dispatched by McpOnboardingAgentExecutor.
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

const VIEW =
  'Returns the session: currentStep, steps (id, title, done, editable fields with saved values; workspaces created after 2026-11-18 also get stage = basics (from the sign-up answers) | today | this_week | later and minutes, the same groups as the setup checklist screen — walk them group by group), pendingConfirm (a change waiting for a yes: step, field, before, after), reply (the agent line, text + i18n key), transcript (last 40 turns) and changes (last 20, with undone).';

export const MCP_ONBOARDING_AGENT_TOOLS: McpToolDef[] = [
  {
    name: 'get_onboarding_session',
    scope: 'settings.read',
    description: `The caller's onboarding chat session (agent-led onboarding). ${VIEW} Editable answers: company_profile.companyName, company_profile.timezone, business_identity.industry / description / targetAudience / toneOfVoice / agentIdentityName / agentPersona. Other steps are set up on their own page: move to them or skip them.`,
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'send_onboarding_message',
    scope: 'settings.write',
    description: `Send the owner's own words to the onboarding agent, as if typed in the chat panel (any language). The agent reads it (one small AI call), then saves new answers, asks for a yes before changing a saved one, moves between steps ("go back to …"), skips or undoes. Unclear text gets a short question with options and no change. Never send API keys or passwords: they are refused and the key step opens instead. Show the user what you will send first. ${VIEW}`,
    inputSchema: obj(
      { text: S('What the owner said, in their words (max 2000 characters)') },
      ['text'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_onboarding_answer',
    scope: 'settings.write',
    description: `Set one onboarding answer directly (no AI call). A new value saves straight away; a change to a saved value comes back as pendingConfirm (before → after): show it to the user and call confirm_onboarding_change only after they say yes. ${VIEW}`,
    inputSchema: obj(
      {
        step: S('Step id', { enum: ['company_profile', 'business_identity'] }),
        field: S('Field key', {
          enum: [
            'companyName',
            'timezone',
            'industry',
            'description',
            'targetAudience',
            'toneOfVoice',
            'agentIdentityName',
            'agentPersona',
          ],
        }),
        value: S('New value (timezone as an IANA name like Asia/Kolkata)'),
      },
      ['step', 'field', 'value'],
    ),
    annotations: WRITE,
  },
  {
    name: 'goto_onboarding_step',
    scope: 'settings.read',
    description: `Move the onboarding session to a step (same as "go back to …"). Only the current step changes; no answer is lost. ${VIEW}`,
    inputSchema: obj({ step: S('Step id from get_onboarding_session') }, [
      'step',
    ]),
    annotations: { ...WRITE, idempotentHint: true },
  },
  {
    name: 'confirm_onboarding_change',
    scope: 'settings.write',
    description: `Answer the change waiting in pendingConfirm: confirm=true saves it (logged, undoable), confirm=false keeps the old value. Show the user the before → after and call this only with their answer. ${VIEW}`,
    inputSchema: obj(
      {
        confirm: {
          type: 'boolean',
          description: 'true = save the change, false = keep the old value',
        },
      },
      ['confirm'],
    ),
    annotations: WRITE,
  },
  {
    name: 'undo_onboarding_change',
    scope: 'settings.write',
    description: `Undo the last onboarding change (or the one given by changeId, from changes): the old value is written back the same way. Tell the user which change you will undo first. ${VIEW}`,
    inputSchema: obj({
      changeId: S(
        'Change id from get_onboarding_session changes (default: the last change)',
        { format: 'uuid' },
      ),
    }),
    annotations: WRITE,
  },
];
