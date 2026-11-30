/**
 * WS-E seams to work built on parallel branches. Each is optional so this branch compiles and runs
 * alone; the integrator binds them in assistant.module.ts once the branches meet:
 *
 *   { provide: ASSISTANT_TODAY_LINE_SOURCE, useExisting: AssistantQueueService }      // WS-B
 *   { provide: ASSISTANT_PREP_SOURCE, useExisting: AssistantCompanionService }        // WS-B
 *   { provide: ASSISTANT_BUDGET, useExisting: AssistantBudgetService }                // WS-A
 *
 * WS-C (`AssistantWatchService.takeFirstRunDigest / scheduleOn`) and WS-K
 * (`AssistantDirectivesService.tick`) add methods to services this branch already injects, so they
 * are read duck-typed and need no binding. Model calls go through `aiCore.generateForService`.
 */
import type { AssistantBlock, AssistantLanguage, TodayLine } from './assistant.types.js';

export type WorkdayViewer = { organizationId: string; userId: string; role: string; permissions?: string[] };

/** WS-B `AssistantQueueService.todayLine` — the shared Top 3 scorer (Redis 10 min). */
export const ASSISTANT_TODAY_LINE_SOURCE = 'ASSISTANT_TODAY_LINE_SOURCE';
export interface TodayLineSource {
  todayLine(viewer: WorkdayViewer): Promise<TodayLine>;
}

/** WS-B `AssistantCompanionService.run(viewer, 'call_prep', { leadId })` — the rule prep block from the pack. */
export const ASSISTANT_PREP_SOURCE = 'ASSISTANT_PREP_SOURCE';
export interface PrepSource {
  run(
    viewer: WorkdayViewer,
    name: string,
    args: Record<string, unknown>,
    opts?: { lang?: AssistantLanguage; surface?: string; now?: Date },
  ): Promise<{ result: unknown; blocks: AssistantBlock[] } | null>;
}

/** WS-A `AssistantBudgetService.assertAllowed(orgId, userId, op)` — throws when the member / org is over budget. */
export const ASSISTANT_BUDGET = 'ASSISTANT_BUDGET';
export interface BudgetGate {
  assertAllowed(orgId: string, userId: string, operationType?: string): Promise<void>;
}

/** WS-C additions to AssistantWatchService (read duck-typed). */
export type WatchExtras = {
  takeFirstRunDigest?: (orgId: string, userId: string) => Promise<{ line: string; count: number; at: string } | null>;
  scheduleOn?: (orgId: string, userId: string, key: string) => Promise<boolean>;
};

/** WS-K addition to AssistantDirectivesService (read duck-typed). */
export type DirectiveExtras = {
  tick?: (orgId: string, now?: Date) => Promise<void>;
};

/** A member's schedule switch (WS-C overrides / WS-L registry); true when the branch is not merged yet. */
export async function scheduleEffective(watch: unknown, orgId: string, userId: string, key: string): Promise<boolean> {
  const fn = (watch as WatchExtras | null)?.scheduleOn;
  if (typeof fn !== 'function') return true;
  try {
    return (await fn.call(watch, orgId, userId, key)) !== false;
  } catch {
    return true;
  }
}

/** Member app keys WS-E reads (WS-F adds them to member-app-config with validators). */
export type MemberWorkdayFlags = {
  /** aiAgentCoaching, default false: the weekly coaching digest. */
  coaching: boolean;
  /** aiAgentSkipPrepUntil: "Skip prep today" (ISO). */
  skipPrepUntil: string | null;
};

export function memberWorkdayFlags(app: unknown): MemberWorkdayFlags {
  const a = (app && typeof app === 'object' && !Array.isArray(app) ? app : {}) as Record<string, unknown>;
  const until = typeof a.aiAgentSkipPrepUntil === 'string' && !Number.isNaN(Date.parse(a.aiAgentSkipPrepUntil)) ? a.aiAgentSkipPrepUntil : null;
  return { coaching: a.aiAgentCoaching === true, skipPrepUntil: until };
}

/** True while "Skip prep today" holds. */
export function prepSkipped(flags: MemberWorkdayFlags, now = new Date()): boolean {
  return !!flags.skipPrepUntil && Date.parse(flags.skipPrepUntil) > now.getTime();
}
