/**
 * AI Agent impact (owner/admin). Types are a copy of
 * backend/src/modules/assistant/assistant-impact.types.ts — keep in step.
 */
import api from '@/utils/api';

export type ImpactRange = 7 | 30;

export type ImpactActions = {
  callsLogged: number;
  messagesSent: number;
  productsSent: number;
  tasksCompleted: number;
  followupsCreated: number;
  byTool: Array<{ tool: string; count: number }>;
  total: number;
};

export type ImpactDirectives = {
  given: number;
  seen: number;
  done: number;
  medianMinutesToDone: number | null;
};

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
  switchedOnAt: string | null;
  chatTurns: number;
  activeDays: number;
  cost: number;
  /** USD by kind of AI work (older servers: absent). */
  costByOp?: Partial<Record<ImpactCostBucket, number>>;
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
  auditTaggedSince: string | null;
  members: ImpactMember[];
  total: {
    membersOn: number;
    activeMembers: number;
    chatTurns: number;
    activeDays: number;
    cost: number;
    unassignedCost: number;
    costByOp?: Partial<Record<ImpactCostBucket, number>>;
    costPerActiveMember: number | null;
    directives: ImpactDirectives & { count: number };
    actions: ImpactActions;
    editions: { written: number; opened: number };
    beforeAfter: ImpactBeforeAfter & { members: number };
  };
};

/** Work that changed something (calls, sends, tasks, follow-ups); reads are left out. */
export function workDone(a: ImpactActions): number {
  return a.callsLogged + a.messagesSent + a.productsSent + a.tasksCompleted + a.followupsCreated;
}

export const ASSISTANT_IMPACT_KEY = (days: ImpactRange) => ['assistant', 'impact', days] as const;

export const AssistantImpactService = {
  get: (days: ImpactRange) => api.get<AgentImpact>('/assistant/impact', { days }),
};

/** Kinds of AI Agent work the Impact page splits cost into (backend IMPACT_COST_BUCKETS). */
export const IMPACT_COST_BUCKETS = ['chat', 'drafts', 'assist', 'coach', 'calls', 'autopilot', 'prep', 'memory', 'instructions', 'other'] as const;
export type ImpactCostBucket = (typeof IMPACT_COST_BUCKETS)[number];
