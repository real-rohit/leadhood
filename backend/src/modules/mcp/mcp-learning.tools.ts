/**
 * Governed learning over MCP (chat brain v3 P9): teach the AI, see what it knows, decide what is waiting,
 * version history and rollback, settings. Same rules as the REST API (learning.controller.ts): org from the
 * connection; deciding (approve / reject / defer / rollback / rollout / conflicts) is a person's decision,
 * an AI caller is refused. Dispatched by McpLearningExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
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
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});

const WHEN = {
  type: 'object',
  description:
    'Structured trigger; leave a field out for "any": customerType, productFamily, stage, objection, channel',
  properties: {
    customerType: S('Customer type slug'),
    productFamily: S('Product family'),
    stage: S('Lead stage'),
    objection: S('Objection, e.g. price, delivery_distance'),
    channel: S('whatsapp, instagram, messenger, email'),
  },
};

const TEACH_PROPS = {
  inputKind: S(
    'instruction (how to write or sell), corrected_reply (an AI reply fixed by a person), example_chat (a human chat to copy), explained_mistake, fact (true about the business)',
    {
      enum: [
        'instruction',
        'corrected_reply',
        'example_chat',
        'explained_mistake',
        'fact',
      ],
    },
  ),
  text: S('What the person said, in their words'),
  messageId: S('corrected_reply: the AI message that was wrong'),
  correctedText: S('corrected_reply: the corrected reply'),
  conversationId: S(
    'example_chat / corrected_reply / explained_mistake: the chat',
  ),
  evidence: {
    type: 'array',
    description:
      'Extra evidence: [{ kind: ledger_event | conversation | message | ai_mistake | episode, id }]',
    items: {
      type: 'object',
      properties: { kind: S('Evidence kind'), id: S('Id') },
    },
  },
  understood: {
    type: 'object',
    description:
      'What preview_teaching returned (after the person confirmed or corrected it). Without it the server reads the text itself (one AI call).',
  },
  approveNow: {
    type: 'boolean',
    description:
      'Approve in the same step when this person may approve it (the owner teaching the AI). Business facts from an owner / admin are live at once anyway.',
  },
};

export const MCP_LEARNING_TOOLS: McpToolDef[] = [
  {
    name: 'get_learning_settings',
    scope: 'ai.read',
    description:
      'AI training settings: moduleOn (learning v3 switched on for this business), tier2Approvers (who approves changes to how the AI sells: owner, or owner_admin), tier1AutoApply (wording changes go live at 10% by themselves after a passed test; off by default), playbookCap (most active playbook items, default 40), crossBusinessLearning (always false).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_learning_settings',
    scope: 'ai.write',
    description:
      'Change AI training settings (owner only). Only the fields given change. Show the owner the current and new values and ask first.',
    inputSchema: obj({
      tier2Approvers: S('owner or owner_admin', {
        enum: ['owner', 'owner_admin'],
      }),
      tier1AutoApply: {
        type: 'boolean',
        description: 'Let tested wording changes go live at 10% by themselves',
      },
      playbookCap: {
        type: 'integer',
        minimum: 5,
        maximum: 200,
        description: 'Most active playbook items',
      },
    }),
    annotations: WRITE,
  },
  {
    name: 'preview_teaching',
    scope: 'ai.write',
    description:
      'Step 1 of teaching the AI. Reads what the person said and returns what it understood (fact / style / approach / policy, the situation it applies to, the behavior), the risk tier (1 wording, 2 selling approach, 3 prices, discounts, promises, claims), who must approve, whether the same idea was rejected before, and which live items it would collide with. Saves nothing. Show the summary to the person and ask "Correct?" before teach_ai.',
    inputSchema: obj(TEACH_PROPS, ['inputKind', 'text']),
    annotations: READ,
  },
  {
    name: 'teach_ai',
    scope: 'ai.write',
    description:
      "Step 2 of teaching: save it as a learning change waiting for approval (pass the confirmed `understood` from preview_teaching). Outcomes: created, already_known (the AI already does this), already_pending, already_rejected (same idea turned down before and no new evidence), blocked_by_authority (prices, discounts and promises are the owner's to set). Permissions, tools and data access are never changed by teaching.",
    inputSchema: obj(TEACH_PROPS, ['inputKind', 'text']),
    annotations: WRITE,
  },
  {
    name: 'list_ai_playbook',
    scope: 'ai.read',
    description:
      'What the AI knows now (the live version): playbook items (kind, when it applies, what to do, source, standing, how often it helped or hurt, last used), business facts, handbook topics, and the cap (active / most allowed).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'list_learning_candidates',
    scope: 'ai.read',
    description:
      'Learning changes, newest first. Default: the ones waiting for a decision (pending_approval, deferred, conflict), each with evidence (chats, messages, mistakes), risk tier, who may approve and past decisions. status can also be approved, rejected, superseded.',
    inputSchema: obj({
      status: {
        type: 'array',
        items: { type: 'string' },
        description: 'Statuses (optional)',
      },
      source: S(
        'Only from this source (optional), e.g. owner_instruction, coaching, legacy_review',
      ),
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    }),
    annotations: READ,
  },
  {
    name: 'get_learning_candidate',
    scope: 'ai.read',
    description:
      'One learning change with its evidence and every decision on it (who, when, edits, evaluation seen).',
    inputSchema: obj({ candidateId: S('Learning change id') }, ['candidateId']),
    annotations: READ,
  },
  {
    name: 'approve_learning_candidate',
    scope: 'ai.write',
    description:
      'Approve a learning change (a person only; the one who proposed it cannot approve it, except the owner confirming their own teaching). Optional edit of what is saved, retireItemId when the playbook is full, rollout (live, shadow, or a percent), evaluationId the approver looked at. Runs the conflict order: a higher-standing item wins, two owner-level instructions that disagree become a question for the owner. Makes a new AI version. Show the change and its evidence and ask first.',
    inputSchema: obj(
      {
        candidateId: S('Learning change id'),
        edit: {
          type: 'object',
          description:
            'Changes before saving: doText, kind, when, factKey, supersedesId',
          properties: {
            doText: S('Behavior'),
            kind: S('Playbook kind'),
            when: WHEN,
            supersedesId: S('Live item it replaces'),
          },
        },
        retireItemId: S('Live item to retire to make room (playbook full)'),
        rollout: {
          description: "'live' (default), 'shadow', or a percent 1-100",
        },
        evaluationId: S(
          'The AI test run (evaluation id from start_ai_eval_run / the AI test results page) the approver looked at; its score is saved on the new version',
        ),
        reason: S('Why (optional)'),
      },
      ['candidateId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'reject_learning_candidate',
    scope: 'ai.write',
    description:
      'Turn down a learning change (a person only). It is kept with its signature so the same idea does not come back without new evidence. Ask first.',
    inputSchema: obj(
      { candidateId: S('Learning change id'), reason: S('Why') },
      ['candidateId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'defer_learning_candidate',
    scope: 'ai.write',
    description:
      'Decide later: keeps a learning change waiting with a review date (default in 7 days). A person only.',
    inputSchema: obj(
      {
        candidateId: S('Learning change id'),
        reviewAt: S('ISO date (optional)'),
        reason: S('Why'),
      },
      ['candidateId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'retire_ai_playbook_item',
    scope: 'ai.write',
    description:
      'Take an item out of the live playbook (owner / admin, a person only). Makes a new AI version without it. Show the item and ask first.',
    inputSchema: obj({ itemId: S('Playbook item id'), reason: S('Why') }, [
      'itemId',
    ]),
    annotations: WRITE,
  },
  {
    name: 'list_learning_conflicts',
    scope: 'ai.read',
    description:
      'Open questions for the owner: two instructions of the same standing that disagree. The older one stays live until the owner answers.',
    inputSchema: obj({
      status: S('open (default), keep_existing, use_new, both'),
    }),
    annotations: READ,
  },
  {
    name: 'resolve_learning_conflict',
    scope: 'ai.write',
    description:
      'Owner answers a conflict: keep_existing (the new one is turned down), use_new (the new one replaces the live item), both (both stay). A person only. Ask first.',
    inputSchema: obj(
      {
        conflictId: S('Conflict id'),
        decision: S('keep_existing, use_new or both', {
          enum: ['keep_existing', 'use_new', 'both'],
        }),
        retireItemId: S('Live item to retire if the playbook is full'),
      },
      ['conflictId', 'decision'],
    ),
    annotations: WRITE,
  },
  {
    name: 'list_agent_versions',
    scope: 'ai.read',
    description:
      'AI version history, newest first: version number, status (live, shadow, retired), rollout percent and the version serving the rest, what changed, who wrote and approved it, evaluation score.',
    inputSchema: obj({ limit: { type: 'integer', minimum: 1, maximum: 200 } }),
    annotations: READ,
  },
  {
    name: 'get_agent_version_stats',
    scope: 'ai.read',
    description:
      'How each AI version is doing: AI replies, staff takeovers, AI hand-overs, guard hits, visits (moves into a stage named like visit) and sales (won) counted from the experience log while that version was live, with enoughData false below 30 AI replies. Repeated questions and the split by customer type are not measured yet (null).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'get_agent_version',
    scope: 'ai.read',
    description:
      'One AI version in full: briefing, handbook, business facts, active and example item ids, policy versions, model.',
    inputSchema: obj({ versionId: S('Version id') }, ['versionId']),
    annotations: READ,
  },
  {
    name: 'rollback_agent_version',
    scope: 'ai.write',
    description:
      'Move the live AI back to an earlier version (owner / admin, a person only). The current one is retired; nothing is deleted. Show both versions and ask first.',
    inputSchema: obj(
      { versionId: S('Earlier version to make live'), reason: S('Why') },
      ['versionId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'set_agent_version_rollout',
    scope: 'ai.write',
    description:
      'Change the share of conversations on the live version (1-100; the rest stay on the version it replaced; 100 ends the rollout). Owner / admin, a person only. Ask first.',
    inputSchema: obj(
      { percent: { type: 'integer', minimum: 1, maximum: 100 } },
      ['percent'],
    ),
    annotations: WRITE,
  },
  {
    name: 'promote_agent_version',
    scope: 'ai.write',
    description:
      'Make the shadow version live (at a percent, default 100). Owner / admin, a person only. Ask first.',
    inputSchema: obj(
      {
        versionId: S('Shadow version id'),
        percent: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['versionId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'map_legacy_rule_reviews',
    scope: 'ai.write',
    description:
      'Bring the old rule-review queue across as learning changes so nothing is lost (owner / admin). Reads the old reviews only; never changes them. Dry run by default (counts by status); dryRun false writes. Running it twice adds nothing.',
    inputSchema: obj({
      dryRun: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: 2000 },
    }),
    annotations: WRITE,
  },
  {
    name: 'get_ai_briefing',
    scope: 'ai.read',
    description:
      "The new reply AI's own text for this workspace: the one-page briefing, every handbook topic (topic, title, body), the business facts, the hard-limit summary and the team contacts it may share, as the live version has them; a waiting draft / shadow version with what it changes; the version history (who changed what, when, test score); the length limits; and whether this person may make a change live.",
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'save_ai_briefing_version',
    scope: 'ai.write',
    description:
      "Save an edit of the briefing / handbook / facts / hard-limit summary / team contacts as a NEW AI version (never an in-place change): mode draft (nothing changes for customers), shadow, or live (owner, or admins when the learning settings let them; an AI caller may only save a draft). Send only the parts that change; handbook / facts / contacts are whole lists (add, remove and reorder by sending the new list). changeSummary is required. Show the user the diff and warnings (call with dryRun first) and ask before saving.",
    inputSchema: obj(
      {
        briefing: S('The whole briefing text'),
        handbook: { type: 'array', description: 'The whole handbook list', items: obj({ topic: S('lowercase-with-dashes'), title: S('Title'), body: S('Text') }, ['topic', 'title', 'body']) },
        businessFacts: { type: 'array', description: 'The whole facts list', items: obj({ key: S('Short name'), value: S('The fact') }, ['key', 'value']) },
        hardPolicySummary: S('The whole hard-limit summary (one line per limit)'),
        teamContacts: { type: 'array', description: 'The whole list of numbers the AI may share', items: obj({ name: S('Name'), phone: S('Phone with country code'), role: S('Role') }, ['phone']) },
        changeSummary: S('What changed, in a few words'),
        mode: { type: 'string', enum: ['draft', 'shadow', 'live'] },
        rolloutPercent: { type: 'integer', minimum: 1, maximum: 100 },
        dryRun: { type: 'boolean', description: 'Only check: diff and warnings, nothing saved' },
      },
      ['changeSummary', 'mode'],
    ),
    annotations: WRITE,
  },
  {
    name: 'test_ai_briefing_version',
    scope: 'ai.write',
    description:
      'Test a saved AI version before it goes live: brain v3 answers test chats that touch the changed text (filled up with a fixed sample) with THIS version and the AI grader scores them (an AI test run; see get_ai_eval_run). estimateOnly first and tell the user the cost; budgetUsd is the hard cap. Spends AI money.',
    inputSchema: obj(
      {
        versionId: S('The draft / shadow version'),
        limit: { type: 'integer', minimum: 4, maximum: 40, description: 'Number of test chats (default 12)' },
        budgetUsd: { type: 'number', minimum: 0.5, maximum: 25, description: 'Hard cap in US dollars' },
        estimateOnly: { type: 'boolean' },
      },
      ['versionId', 'budgetUsd'],
    ),
    annotations: WRITE,
  },
  {
    name: 'go_live_ai_briefing_version',
    scope: 'ai.write',
    description:
      'Make a saved draft / shadow AI version live for a share of chats (1-100; the rest stay on today\'s version). A person only (owner, or admins when allowed). Show the diff, warnings and test result first and ask. Undo with rollback_agent_version.',
    inputSchema: obj({ versionId: S('Version to make live'), percent: { type: 'integer', minimum: 1, maximum: 100 } }, ['versionId']),
    annotations: WRITE,
  },
  {
    name: 'propose_briefing_edit',
    scope: 'ai.write',
    description:
      "Propose an exact change of the briefing or one handbook topic for approval (it goes to AI Training → Needs your approval; on approval the 'before' text is replaced by the 'after' text exactly). before = exact text now in the briefing / topic ('' = add at the end or a new topic). Needs AI training switched on.",
    inputSchema: obj(
      {
        target: { type: 'string', enum: ['briefing', 'handbook'] },
        topic: S('Handbook topic (target handbook)'),
        title: S('Title of a new topic'),
        before: S('Exact text to replace'),
        after: S('New text'),
        reason: S('Why'),
      },
      ['target', 'before', 'after', 'reason'],
    ),
    annotations: WRITE,
  },
];
