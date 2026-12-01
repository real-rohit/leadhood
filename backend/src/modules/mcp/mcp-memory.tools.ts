/**
 * Agent memory v2 over MCP (docs/agent-memory/CONTRACT.md "Memory"): the Brain page's search,
 * timeline, edit, delete, blocks and settings. Same rules as the REST API (MemoryService): owner /
 * admin see and edit every scope; everyone their own member scope; agents read trusted org facts and
 * their own leads. Gated by the agentMemoryV2 org module. Dispatched by McpMemoryExecutor.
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
const DELETE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: true,
};

const SCOPE = {
  scopeKind: S(
    'Whose memory: org (the business), member (a person; default you), employee (an AI employee), lead, vendor',
    {
      enum: ['org', 'member', 'employee', 'lead', 'vendor'],
    },
  ),
  scopeId: S(
    'User / AI employee / lead / vendor id (not needed for org; member defaults to you)',
  ),
};
const FACT_ID = { factId: S('Memory fact id', { format: 'uuid' }) };

export const MCP_MEMORY_TOOLS: McpToolDef[] = [
  {
    name: 'search_memory_facts',
    scope: 'reports.read',
    description:
      'Search what the AI remembers in one scope (by meaning and words), or list it when q is empty. asOf (ISO time) shows what was true then. Returns counts, facts (text, type, slotKey, provenance, trusted, pinned, validFrom / validTo, usedCount) and core blocks.',
    inputSchema: obj({
      ...SCOPE,
      q: S('What to look for (optional)'),
      asOf: S('ISO date-time: facts true at that moment (optional)'),
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 500,
        description: 'Max facts when listing (default 200)',
      },
    }),
    annotations: READ,
  },
  {
    name: 'get_memory_fact_timeline',
    scope: 'reports.read',
    description:
      'How a memory changed over time: the chain of facts that replaced each other ("was true until …") and the text versions of one fact. Give factId, or scopeKind / scopeId + slotKey.',
    inputSchema: obj({
      ...FACT_ID,
      ...SCOPE,
      slotKey: S('Slot, e.g. business.whatsapp_number (with scope)'),
    }),
    annotations: READ,
  },
  {
    name: 'add_memory_fact',
    scope: 'team.write',
    description:
      'Add one fact to a scope (one short sentence, max 400 characters). With slotKey, a live fact with the same slot is replaced (kept in the timeline). Owner / admin facts are trusted. Show the user the text and scope first.',
    inputSchema: obj(
      {
        ...SCOPE,
        text: S('The fact, one sentence'),
        memType: S(
          'semantic (a fact, default), episodic (something that happened), procedural (how to do something)',
          {
            enum: ['semantic', 'episodic', 'procedural'],
          },
        ),
        slotKey: S('Stable slot, e.g. business.payment_terms (optional)'),
        pinned: {
          type: 'boolean',
          description: 'Always include it in prompts',
        },
      },
      ['text'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_memory_fact',
    scope: 'team.write',
    description:
      "Edit a fact's text (a new version is kept) or pin / unpin it. Only the fields given change. A replaced fact cannot be edited; edit the newer one. Show the user before → after first.",
    inputSchema: obj(
      {
        ...FACT_ID,
        text: S('New text (optional)'),
        pinned: { type: 'boolean', description: 'Pin or unpin (optional)' },
      },
      ['factId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_memory_fact',
    scope: 'team.write',
    description:
      'Delete a fact (soft: restore_memory_fact brings it back). Show the user which fact first and ask.',
    inputSchema: obj(FACT_ID, ['factId']),
    annotations: DELETE,
  },
  {
    name: 'restore_memory_fact',
    scope: 'team.write',
    description: 'Bring back a deleted fact. Tell the user which one first.',
    inputSchema: obj(FACT_ID, ['factId']),
    annotations: WRITE,
  },
  {
    name: 'forget_memory_about',
    scope: 'team.write',
    description:
      '"Forget everything about X" in one scope: soft-deletes every live fact whose text matches (each one restorable). Without text it clears the whole scope (owner / admin, or your own member scope). Show the user what will be forgotten and ask first.',
    inputSchema: obj({
      ...SCOPE,
      text: S('Words to match, e.g. a customer or product name (optional)'),
    }),
    annotations: DELETE,
  },
  {
    name: 'get_memory_settings',
    scope: 'reports.read',
    description:
      'Memory v2 for this organization: enabled (module switch), mode (off / shadow = write only / live = prompts read it), surfaces (assistant, employee, reply, onboarding on / off), retentionDays, reflect (nightly tidy-up).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_memory_settings',
    scope: 'team.write',
    description:
      'Change memory settings (owner / admin). Only the fields given change. live makes prompts read memory: show the user the change and ask first.',
    inputSchema: obj({
      mode: S('off | shadow | live', { enum: ['off', 'shadow', 'live'] }),
      surfaces: {
        type: 'object',
        description: 'Per surface on / off, e.g. {"reply": false}',
        properties: {
          assistant: { type: 'boolean' },
          employee: { type: 'boolean' },
          reply: { type: 'boolean' },
          onboarding: { type: 'boolean' },
        },
      },
      retentionDays: {
        type: 'integer',
        minimum: 0,
        maximum: 3650,
        description:
          'Archive unused low-importance facts after this many days (0 = never)',
      },
      reflect: { type: 'boolean', description: 'Nightly tidy-up on / off' },
      customerFile: {
        type: 'boolean',
        description:
          'Customer file + buyer-mind job on / off (chat brain v3). On: chats that go quiet get one small AI read each (costs AI budget).',
      },
    }),
    annotations: WRITE,
  },
  {
    name: 'list_memory_blocks',
    scope: 'reports.read',
    description:
      'The core blocks of a scope (persona, business, working, summary): short texts always in the prompt.',
    inputSchema: obj(SCOPE),
    annotations: READ,
  },
  {
    name: 'update_memory_block',
    scope: 'team.write',
    description:
      'Rewrite one core block (persona ≤800, business ≤1500, working ≤800, summary ≤1200 characters). Org blocks: owner / admin. Show the user the new text first.',
    inputSchema: obj(
      {
        ...SCOPE,
        label: S('Block', {
          enum: ['persona', 'business', 'working', 'summary'],
        }),
        text: S('The whole new text'),
      },
      ['label', 'text'],
    ),
    annotations: WRITE,
  },
];
