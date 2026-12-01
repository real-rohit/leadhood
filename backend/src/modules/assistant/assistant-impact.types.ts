/** AI Agent impact (owner/admin): is the agent worth it? GET /assistant/impact, MCP get_agent_impact. */

export const IMPACT_RANGES = [7, 30] as const;
export type ImpactRange = (typeof IMPACT_RANGES)[number];

/** Work done through the agent (its MCP calls, confirmed actions, sends it opened). */
export type ImpactActions = {
  callsLogged: number;
  messagesSent: number;
  productsSent: number;
  tasksCompleted: number;
  followupsCreated: number;
  /** Every tool the agent ran (reads included), most used first. */
  byTool: Array<{ tool: string; count: number }>;
  total: number;
};

export type ImpactDirectives = {
  given: number;
  seen: number;
  done: number;
  /** From the instruction's start to the member marking it done. */
  medianMinutesToDone: number | null;
};

/** Per-day rates in the N days before the agent was switched on vs since. */
export type ImpactBeforeAfter = {
  callsPerDayBefore: number;
  callsPerDayAfter: number;
  tasksPerDayBefore: number;
  tasksPerDayAfter: number;
};

export type ImpactMember = {
  userId: string;
  name: string;
  role: string;
  agentOn: boolean;
  /** First message in the member's agent thread (the switch-on date). */
  switchedOnAt: string | null;
  chatTurns: number;
  activeDays: number;
  /** USD, ai_usage_logs staff_assistant*. */
  cost: number;
  /** USD by kind of AI work (chat, drafts, assist, coach, calls, autopilot, prep, memory, instructions, other). */
  costByOp: Partial<Record<ImpactCostBucket, number>>;
  directives: ImpactDirectives;
  actions: ImpactActions;
  editions: { written: number; opened: number };
  beforeAfter: (ImpactBeforeAfter & { beforeDays: number; afterDays: number }) | null;
};

export type AgentImpact = {
  days: ImpactRange;
  from: string;
  to: string;
  timezone: string;
  /** Actions before this time come from the chat log (the audit log did not name the agent yet). */
  auditTaggedSince: string | null;
  members: ImpactMember[];
  total: {
    membersOn: number;
    activeMembers: number;
    chatTurns: number;
    activeDays: number;
    cost: number;
    /** Cost not tied to a member (e.g. shared runs). Included in cost. */
    unassignedCost: number;
    costByOp: Partial<Record<ImpactCostBucket, number>>;
    costPerActiveMember: number | null;
    directives: ImpactDirectives & { count: number };
    actions: ImpactActions;
    editions: { written: number; opened: number };
    /** Team sums over members with a switch-on date. */
    beforeAfter: ImpactBeforeAfter & { members: number };
  };
};

/** Kinds of AI Agent work the Impact page splits cost into (from ai_usage_logs.operation_type). */
export const IMPACT_COST_BUCKETS = ['chat', 'drafts', 'assist', 'coach', 'calls', 'autopilot', 'prep', 'memory', 'instructions', 'other'] as const;
export type ImpactCostBucket = (typeof IMPACT_COST_BUCKETS)[number];
