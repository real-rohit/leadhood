/**
 * The configurable onboarding flow over MCP (OnboardingFlowService; design in the side-session note
 * onboarding-flow.md). Super Admin tools author, test, publish and measure the flow; the three run
 * tools are what Veda (or the owner's own AI) uses inside a workspace during setup.
 * Dispatched by McpOnboardingFlowExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const A = (description: string) => ({
  type: 'array',
  description,
  items: { type: 'string' },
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
const DESTRUCTIVE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: true,
};

const VARIANT = S(
  'Flow variant id (v_…) from get_onboarding_flow variants; leave out for the default flow',
);
const SA = 'Leadhood super admin only: ';

export const ONBOARDING_FLOW_SHAPE =
  'Flow JSON (schemaVersion 2): { intro (required: who Veda is in setup mode), tone, greeting (optional first line), goalStepId (the step that counts as success), ' +
  "steps: [{ id (lowercase_with_underscores), title, goal, instructions (Veda's prompt for the step), tone (per step), required, enabled, " +
  'when (condition: the step exists only when true), ' +
  'questions: [{ id, text, help, type: text | long_text | choice | multi_choice | number | yes_no | email | phone | url | timezone | date, options, required, when, validation: { min, max, maxLength, pattern }, writes: { tool, args } }], ' +
  'actions: [{ id, label, tool, args, when, on: step_complete | answer:<questionId> | manual }], ' +
  'statusSteps: [setup checklist ids it completes: whatsapp_connected | company_profile | business_identity | ai_salesperson | products | pipeline | followups | escalations | invite_team | ai_training | lead_sources | import_leads | operations | social_media | ai_key | mcp_connected], ' +
  'completion: { answers: [question ids], check: { tool (read-only), args, path (dot path in the result, e.g. items.length), op: exists | missing | nonEmpty | eq | neq | gt | gte | lt | lte | contains, value }, mode: all | any }, ' +
  'skip: { whenDone, industries, onlyIndustries, whenOwnerSays }, tools: [MCP tools Veda gets], settings: [labels] }], ' +
  'ui: { welcome: [{ id, title, body, imageUrl (https), cta, roles, when }], checklist: { title, subtitle, hidden: [checklist ids], order: [checklist ids] }, tour: [{ id, target (CSS selector), title, body, roles, when }] } }. ' +
  'Condition = { all: [...] } | { any: [...] } | { not: {...} } | { fact, op, value }; facts: industry, plan, subscription, role, language, tenant.ageDays, checklist.<id>, channel.whatsapp | social, answer.<questionId>, step.<stepId>; ops: eq neq in nin contains exists missing gt gte lt lte matches. ' +
  'Templates in args and text: {{answer}}, {{answers.<questionId>}}, {{org.name}}, {{org.industry}} (a value that is exactly one template keeps its type). ' +
  'UI text may be one English string or { english, hindi, hinglish, russian, chinese, vietnamese, arabic, turkish, spanish, portuguese, french, indonesian }. ' +
  'Writes and step_complete / answer actions run on their own as the owner, so tools that delete, spend money, always ask or are super-admin-only are refused there (use on: manual: Veda proposes it and the owner confirms).';

export const MCP_ONBOARDING_FLOW_TOOLS: McpToolDef[] = [
  {
    name: 'get_onboarding_flow',
    scope: 'settings.read',
    description: `${SA}the onboarding flow Veda runs with new businesses. Returns working (what the editor shows: the draft, else the published flow, else the built-in flow), draft, published, version, usesBuiltin (true = nothing published: workspaces get the built-in setup), history, variants (id, name, industries, plans, organizationIds, live), experiments (A/B tests) and meta (checklist ids, suggested tools, allTools with readOnly, the built-in flow). With organizationId: which flow that workspace gets now, why, and its progress. With version: that published version in full.`,
    inputSchema: obj({
      variantId: VARIANT,
      organizationId: S(
        'Workspace id: show which flow it gets and its progress',
        { format: 'uuid' },
      ),
      version: {
        type: 'integer',
        description: 'A published version number: return that version in full',
      },
    }),
    annotations: READ,
  },
  {
    name: 'update_onboarding_flow',
    scope: 'settings.write',
    description: `${SA}save the onboarding flow as a DRAFT (workspaces see nothing until publish_onboarding_flow). Send the whole flow: read it with get_onboarding_flow (working), change it, send it back. ${ONBOARDING_FLOW_SHAPE} Show the owner the change first. discard: true drops the draft instead.`,
    inputSchema: obj({
      flow: { type: 'object', description: 'The whole flow (see description)' },
      variantId: VARIANT,
      discard: {
        type: 'boolean',
        description: 'true = drop the draft (flow not needed)',
      },
    }),
    annotations: WRITE,
  },
  {
    name: 'preview_onboarding_flow',
    scope: 'settings.read',
    description: `${SA}test run of Veda's onboarding before it goes live. Uses flow (an edited flow, not saved), else the variant's or the default draft / published flow. Describe a sample business (industry, plan, doneSteps = checklist ids, answers = { questionId: value }) or run it AS a real workspace (asOrganizationId: its industry, plan, checklist and answers; nothing is written there). Returns prompt (exactly what Veda is told), plan (per step: todo | done | skipped | off with the reason), tools, ui (welcome / checklist / tour that business would see) and, for asOrganizationId, the flow it really gets now. With messages ([{ role: owner | agent, text }], last from the owner) Veda answers once as in the real chat (one small AI call; no tool runs, it writes [tool: …] where it would call one).`,
    inputSchema: obj({
      flow: { type: 'object', description: 'An edited flow to try (optional)' },
      variantId: VARIANT,
      asOrganizationId: S('Preview as this workspace (id from list_tenants)', {
        format: 'uuid',
      }),
      industry: S('Sample business industry, e.g. Marble & granite'),
      plan: S('Sample plan, e.g. trial, starter, growth'),
      businessName: S('Sample business name'),
      doneSteps: A(
        'Checklist steps the sample business has done (e.g. whatsapp_connected)',
      ),
      answers: {
        type: 'object',
        description: 'Sample answers: { questionId: value }',
      },
      messages: {
        type: 'array',
        description: 'Test chat so far: [{ role: "owner" | "agent", text }]',
        items: {
          type: 'object',
          properties: { role: S('owner | agent'), text: S('Message text') },
        },
      },
    }),
    annotations: READ,
  },
  {
    name: 'publish_onboarding_flow',
    scope: 'settings.write',
    description: `${SA}make the draft live as the next version (with flow: save and publish that flow in one step). From the next setup turn Veda follows it in every workspace that gets this flow, and its welcome screens, checklist and tour show. Run preview_onboarding_flow and get a yes first. note: one line for the version history.`,
    inputSchema: obj({
      variantId: VARIANT,
      note: S('What changed (version history)'),
      flow: { type: 'object', description: 'Optional: the flow to publish' },
    }),
    annotations: WRITE,
  },
  {
    name: 'restore_onboarding_flow_version',
    scope: 'settings.write',
    description: `${SA}roll back: bring an older published version back as the draft; publish: true makes it live at once as a new version (history keeps every version). Say which version first.`,
    inputSchema: obj(
      {
        version: { type: 'integer', description: 'Version number' },
        variantId: VARIANT,
        publish: { type: 'boolean', description: 'true = publish it now' },
      },
      ['version'],
    ),
    annotations: WRITE,
  },
  {
    name: 'save_onboarding_flow_variant',
    scope: 'settings.write',
    description: `${SA}create or change a per-workspace / per-industry / per-plan onboarding flow. Workspaces in organizationIds get it first; else the first variant whose industries (case-insensitive, "marble" matches "Marble & granite") and plans (each when set) match; everyone else gets the default. A new variant starts as a draft copy of the live default: edit it with update_onboarding_flow {variantId}, preview, publish. Without id a new one is made; lists replace the saved ones. Workspace ids come from list_tenants.`,
    inputSchema: obj({
      id: VARIANT,
      name: S('Variant name, e.g. Stone traders'),
      industries: A('Industries that get this flow'),
      plans: A('Plans that get this flow (e.g. trial, growth)'),
      organizationIds: A('Workspace ids that get this flow'),
    }),
    annotations: WRITE,
  },
  {
    name: 'delete_onboarding_flow_variant',
    scope: 'settings.write',
    description: `${SA}delete a per-workspace / per-industry / per-plan onboarding flow and its history (an A/B test that uses it must be deleted first). Its workspaces get the default flow again. Say which variant first and get a yes.`,
    inputSchema: obj({ id: S('Variant id (v_…)') }, ['id']),
    annotations: DESTRUCTIVE,
  },
  {
    name: 'save_onboarding_flow_experiment',
    scope: 'settings.write',
    description: `${SA}create or change an A/B test of the onboarding flow. Workspaces that would get slot (a variant id, or empty for the default flow) are split by weight into arms; each arm is a published variant (variantId) or the slot's own flow (variantId empty). A workspace always stays in its arm; results show per arm in get_onboarding_flow_analytics. One active test per flow. active: false pauses it (everyone gets the slot's flow).`,
    inputSchema: obj(
      {
        id: S('Test id (x_…) to change; leave out for a new test'),
        name: S('Test name'),
        slot: S('Variant id the test runs on; empty = the default flow'),
        active: { type: 'boolean', description: 'Running (default true)' },
        arms: {
          type: 'array',
          description:
            '2-4 arms: [{ key: "A", variantId: null | "v_…", weight: 50 }]',
          items: {
            type: 'object',
            properties: {
              key: S('Arm name'),
              variantId: S('Variant id, empty = the slot flow'),
              weight: { type: 'integer', description: '0-100' },
            },
          },
        },
      },
      ['name', 'arms'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_onboarding_flow_experiment',
    scope: 'settings.write',
    description: `${SA}end and delete an A/B test of the onboarding flow; its workspaces get the slot's own flow again. Say which test first.`,
    inputSchema: obj({ id: S('Test id (x_…)') }, ['id']),
    annotations: DESTRUCTIVE,
  },
  {
    name: 'get_onboarding_flow_analytics',
    scope: 'settings.read',
    description: `${SA}onboarding funnel of a flow (default or variantId; one version or since a date): workspaces started, completed, completion rate, median hours to complete, and per step reached / done / skipped / dropped with the drop-off rate, overall and per A/B arm.`,
    inputSchema: obj({
      variantId: VARIANT,
      version: { type: 'integer', description: 'Only this published version' },
      since: S('Only runs started since (YYYY-MM-DD)'),
    }),
    annotations: READ,
  },
  {
    name: 'export_onboarding_flow',
    scope: 'settings.read',
    description: `${SA}the onboarding flow as JSON ({ format: "ventaiq.onboarding-flow", schemaVersion, flow }): the working flow of the default or variantId, or one version, or all: true for the whole store (default, variants, A/B tests, history). Edit it and send it back with import_onboarding_flow.`,
    inputSchema: obj({
      variantId: VARIANT,
      version: { type: 'integer', description: 'A published version' },
      all: { type: 'boolean', description: 'Everything' },
    }),
    annotations: READ,
  },
  {
    name: 'import_onboarding_flow',
    scope: 'settings.write',
    description: `${SA}load a whole onboarding flow from JSON (an export_onboarding_flow result, or a bare flow object or text). It is checked like update_onboarding_flow and becomes the draft of the default or variantId; publish: true makes it live at once (note goes to history). ${ONBOARDING_FLOW_SHAPE}`,
    inputSchema: obj(
      {
        json: { description: 'The flow JSON (object or text)' },
        variantId: VARIANT,
        publish: { type: 'boolean', description: 'Publish at once' },
        note: S('Version note'),
      },
      ['json'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_onboarding_flow_run',
    scope: 'settings.read',
    description:
      "This workspace's run of the published onboarding flow: which flow it gets, each step (todo | done | skipped | off and why) with its questions (id, text, type, options, required, the saved answer), the next step and when it was completed. Errors when no flow is published (then follow the built-in setup).",
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'answer_onboarding_question',
    scope: 'settings.write',
    description:
      "Owner / admin: save the owner's answer to one onboarding question (questionId from get_onboarding_flow_run). It is checked by the question type and rules (saved: false + error when not valid: tell the owner and ask again), stored, written where the flow says (its tool, as you) and its follow-up actions run. Use the owner's own words; never send keys or passwords.",
    inputSchema: obj(
      {
        questionId: S('Question id'),
        value: {
          description:
            'The answer (text, number, yes/no, or a list for multi choice)',
        },
      },
      ['questionId', 'value'],
    ),
    annotations: WRITE,
  },
  {
    name: 'answer_signup_question',
    scope: 'settings.write',
    description:
      'Owner / admin: save the owner\'s answer to a sign-up question they left for later ("Finish later" in the Your Business pop-up; the open ones are listed in the setup prompt and in the checklist item "Finish your business questions"). key = that question\'s key. The answer joins the sign-up answers, refreshes the AI salesperson\'s instructions while the owner has not changed them, and is added to the onboarding flow run. Use the owner\'s own words.',
    inputSchema: obj(
      {
        key: S('Key of the open sign-up question (e.g. hours, pricePolicy)'),
        answer: S("The owner's answer, in their words"),
      },
      ['key', 'answer'],
    ),
    annotations: WRITE,
  },
  {
    name: 'complete_onboarding_step',
    scope: 'settings.write',
    description:
      'Owner / admin: mark an onboarding step done (its required answers must be saved; its step actions then run as you) or skip: true when the owner says to skip it (refused for a step that cannot be skipped). Returns the actions run and the next step.',
    inputSchema: obj(
      {
        stepId: S('Step id from get_onboarding_flow_run'),
        skip: { type: 'boolean', description: 'true = the owner skips it' },
      },
      ['stepId'],
    ),
    annotations: WRITE,
  },
];
