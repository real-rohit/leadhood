/**
 * "What can the agent do?" — the browsable list on the AI Agent side panel, grouped by area.
 * Every item is something the agent's own tools do (backend assistant-tools.ts: UI tools,
 * companion cards, core CRM tools). Titles and example prompts live in
 * i18n/app/webAgentPanel.ts as `webAgentPanel.cap.<area>.<item>` and `….prompt`; "Try it" puts
 * the prompt (in the reader's language) into the composer, it never sends on its own.
 */
export type CapabilityArea =
  | 'day'
  | 'leads'
  | 'chats'
  | 'calls'
  | 'quotes'
  | 'tasks'
  | 'memory'
  | 'team';

/** Who sees the item: everyone, only people who can direct the team, only members with a boss. */
export type CapabilityAudience = 'all' | 'director' | 'member' | 'employees';

export type Capability = {
  area: CapabilityArea;
  key: string;
  audience: CapabilityAudience;
};

export const CAPABILITY_AREAS: CapabilityArea[] = [
  'day',
  'leads',
  'chats',
  'calls',
  'quotes',
  'tasks',
  'memory',
  'team',
];

export const CAPABILITIES: Capability[] = [
  { area: 'day', key: 'plan', audience: 'all' },
  { area: 'day', key: 'next', audience: 'all' },
  { area: 'day', key: 'autopilot', audience: 'all' },
  { area: 'leads', key: 'find', audience: 'all' },
  { area: 'leads', key: 'dossier', audience: 'all' },
  { area: 'leads', key: 'nextMove', audience: 'all' },
  { area: 'chats', key: 'draft', audience: 'all' },
  { area: 'chats', key: 'products', audience: 'all' },
  { area: 'chats', key: 'objection', audience: 'all' },
  { area: 'calls', key: 'call', audience: 'all' },
  { area: 'calls', key: 'log', audience: 'all' },
  { area: 'quotes', key: 'price', audience: 'all' },
  { area: 'quotes', key: 'quote', audience: 'all' },
  { area: 'tasks', key: 'overdue', audience: 'all' },
  { area: 'tasks', key: 'followup', audience: 'all' },
  { area: 'tasks', key: 'photo', audience: 'all' },
  { area: 'memory', key: 'remember', audience: 'all' },
  { area: 'memory', key: 'askBoss', audience: 'member' },
  { area: 'team', key: 'pulse', audience: 'director' },
  { area: 'team', key: 'instruct', audience: 'director' },
  { area: 'team', key: 'hire', audience: 'employees' },
];

export type CapabilityViewer = {
  canDirect: boolean;
  isOwner: boolean;
  canHire: boolean;
};

export function capabilityVisible(c: Capability, v: CapabilityViewer): boolean {
  if (c.audience === 'director') return v.canDirect;
  if (c.audience === 'member') return !v.isOwner;
  if (c.audience === 'employees') return v.canHire;
  return true;
}

/** Areas with at least one item this viewer may use, in display order. */
export function capabilityGroups(
  v: CapabilityViewer,
): Array<{ area: CapabilityArea; items: Capability[] }> {
  return CAPABILITY_AREAS.map((area) => ({
    area,
    items: CAPABILITIES.filter(
      (c) => c.area === area && capabilityVisible(c, v),
    ),
  })).filter((g) => g.items.length > 0);
}

export const capTitleKey = (c: Capability) =>
  `webAgentPanel.cap.${c.area}.${c.key}` as const;
export const capPromptKey = (c: Capability) =>
  `webAgentPanel.cap.${c.area}.${c.key}.prompt` as const;
export const capAreaKey = (a: CapabilityArea) =>
  `webAgentPanel.area.${a}` as const;
