/**
 * Move chooser over MCP (chat brain v3, P13; dispatched by McpMoveChooserExecutor). Same services and
 * owner / admin rules as the REST API (/learning/move-chooser). Changes are a person's decision.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const IDS = (description: string) => ({
  type: 'array',
  items: { type: 'string' },
  description,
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

export const MCP_MOVE_CHOOSER_TOOLS: McpToolDef[] = [
  {
    name: 'get_move_chooser_settings',
    scope: 'ai.read',
    description:
      'Move chooser settings: on / off (off by default; works only while AI training is on), exploration limit (percent of chats that may get an approach other than the current best, default 10), half-life of old evidence in days, minimum chats per approach before a narrower customer group is used, pause threshold for hard-limit failures / hand-overs, fast and slow result windows.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_move_chooser_settings',
    scope: 'ai.write',
    description:
      'Owner / admin, a person only: switch the move chooser on or off or change its numbers. Show the change and get a yes first.',
    inputSchema: obj({
      enabled: B('Move chooser on / off'),
      explorationCapPercent: N('Exploration limit, percent of chats (0-50)'),
      halfLifeDays: N(
        'Old evidence loses half its weight after this many days (7-365)',
      ),
      minPerArm: N(
        'Chats with a result each approach needs in a customer group (5-500)',
      ),
      pauseAfterHarms: N(
        'Hard-limit failures or hand-overs in 30 days that pause an approach (1-50)',
      ),
      fastWindowHours: N('Fast result window in hours (6-168)'),
      slowWindowDays: N('Slow result window in days (3-120)'),
    }),
    annotations: WRITE,
  },
  {
    name: 'list_move_alternatives',
    scope: 'ai.read',
    description:
      'Groups of approved playbook items marked as alternatives of one another (A / B / C), with each item text, whether it is paused for review, and the default approach.',
    inputSchema: obj({
      status: S('active | archived | promoted (omit for all)'),
    }),
    annotations: READ,
  },
  {
    name: 'group_move_alternatives',
    scope: 'ai.write',
    description:
      'Owner / admin, a person only: mark 2-6 approved playbook items (same kind, same situation) as alternatives so the chooser tests which works better. Show the items (list_ai_playbook) and get a yes first. Nothing is grouped automatically.',
    inputSchema: obj(
      {
        name: S('Short name, e.g. "Answer to rate batao"'),
        note: S('Optional note'),
        itemIds: IDS('Playbook item ids (2-6)'),
        defaultItemId: S(
          'The approach used while there is no evidence (default: the first)',
        ),
      },
      ['name', 'itemIds'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_move_alternatives',
    scope: 'ai.write',
    description:
      'Owner / admin, a person only: rename a group, add or remove alternatives, change the default, or archive the group (the chooser stops; every item stays in the playbook). Show the change and get a yes first.',
    inputSchema: obj(
      {
        groupId: S('Group id'),
        name: S('New name'),
        note: S('New note'),
        addItemIds: IDS('Playbook item ids to add'),
        removeItemIds: IDS('Playbook item ids to remove'),
        defaultItemId: S('New default approach'),
        archive: B('true = stop choosing in this group'),
      },
      ['groupId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_move_chooser_report',
    scope: 'ai.read',
    description:
      'Per group and customer group: chats per approach, fast results (reply, answer, photo, agreed call / visit) and slow results (visit, quote, sale, with value) with 95% intervals, hard-limit failures / hand-overs, explored share, and a plain verdict only when the data supports one (otherwise "Not enough data yet"). A difference is a measured result, not proof of why.',
    inputSchema: obj({ groupId: S('One group (omit for all)') }),
    annotations: READ,
  },
  {
    name: 'resume_move_alternative',
    scope: 'ai.write',
    description:
      'Owner / admin, a person only: let an approach that was paused for review (too many hard-limit failures or hand-overs) be served again. Show why it was paused and get a yes first.',
    inputSchema: obj({ groupId: S('Group id'), itemId: S('Paused item id') }, [
      'groupId',
      'itemId',
    ]),
    annotations: WRITE,
  },
  {
    name: 'promote_move_alternative',
    scope: 'ai.write',
    description:
      'Owner / admin, a person only: keep the winning approach and retire the other alternatives from the playbook (makes a new agent version). Show the report and the items that will be retired, and get a yes first.',
    inputSchema: obj(
      {
        groupId: S('Group id'),
        winnerItemId: S('The item to keep'),
        reason: S('Why (kept with the retirement)'),
        confirm: B('true after the person said yes'),
      },
      ['groupId', 'winnerItemId'],
    ),
    annotations: { ...WRITE, destructiveHint: true },
  },
  {
    name: 'recompute_move_chooser_results',
    scope: 'ai.write',
    description:
      'Owner / admin: recompute the move chooser results now (normally hourly). Reads chats and outcomes only; sends nothing to customers and costs nothing.',
    inputSchema: obj({}),
    annotations: WRITE,
  },
];
