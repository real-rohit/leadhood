import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { AiTuneupFindings } from '../../core/database/schema/ai_tuneup.js';

export type { AiTuneupFindings as TuneupFindings } from '../../core/database/schema/ai_tuneup.js';

/** Who is calling: web user (JWT) or an MCP agent (API key). */
export interface TuneupActor {
  userId: string | null;
  /** Membership role as the guard resolved it (super admin "View tenant" arrives as owner). */
  role: string;
  via: 'web' | 'mcp';
  /** MCP only: the key that made the call; the server reads its audit rows for mcpCalls. */
  apiKeyId?: string | null;
}

export type TuneupWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** organizations.settings.aiTuneup */
export interface AiTuneupSettings {
  enabled: boolean;
  /** ISO weekday, 1 = Monday. */
  weekday: TuneupWeekday;
  /** 0-23 in the org timezone. */
  hour: number;
  /** Explicit user-id list replaces the default owners + admins (never merged). */
  recipients: 'owners_admins' | string[];
  whatsapp: boolean;
  notifierInstanceId?: string | null;
  reminder: boolean;
  /** ISO date (Monday) of the org's first run; rotation = weeks since anchor mod 4. */
  anchorWeekStart?: string | null;
}

/** A tool the agent may call for one task. costly = spends the org's AI budget. */
export interface TuneupToolRef {
  name: string;
  costly?: boolean;
  write?: boolean;
}

export interface TuneupChoice {
  key: string;
  label: string;
}

export interface TuneupOwnerPart {
  /** i18n key suffix the web uses: webTuneup.task.<key>.question */
  questionKey: string;
  /** English question text for MCP. */
  question: string;
  choices: TuneupChoice[];
  perItem?: boolean;
  maxItems?: number;
}

/**
 * Everything a check may read. Only SQL over scalar columns / existing cached services.
 * Never ai_usage_logs.metadata, never an LLM call.
 */
export interface TuneupCheckContext {
  orgId: string;
  tz: string;
  /** Monday 00:00 org time, as a UTC instant. */
  weekStart: Date;
  now: Date;
  db: PostgresJsDatabase<any>;
  /** organizations.settings of this org (aiSettings, pausedReplyIgnoreWords, ...). */
  orgSettings: Record<string, any>;
  /** R2 scalar columns that exist on ai_usage_logs right now. */
  usageColumns: Set<string>;
  /** Existing cached aggregation (AiCoreService.getMonitoringStats), 7d window. */
  monitoringStats?: () => Promise<{
    totalCost: number;
    promptTokens: number;
    cachedTokens: number;
    /** Failed calls (metadata.failed = true) in the window. */
    errors?: number;
    breakdown: Array<{ operation: string; count: number; totalTokens: number; errors?: number }>;
  }>;
  /** AiCoreService.getSpendCapStatus */
  spendCap?: () => Promise<{ dailySpendCapUsd: number | null; spentTodayUsd: number; pausedAt: string | null }>;
  /** AiCoreService.getRuleImprovementSettings().maxCoreRules */
  maxCoreRules?: () => Promise<number>;
  /** The latest nightly health snapshot (for nightly tasks). */
  nightly?: Record<string, unknown> | null;
  /** Credits per USD of AI cost: summaries show AI money in credits only (0 = unknown). */
  creditsPerUsd?: number;
}

export interface TuneupTaskDef {
  key: string;
  kind: 'always_on' | 'rotating';
  /** 0 = every week. */
  week: 0 | 1 | 2 | 3 | 4;
  position: number;
  /** Printed on the card; sum per week <= 30. */
  estimatedMinutes: number;
  title: string;
  why: string;
  ownerPart: TuneupOwnerPart | null;
  /** The only tools the agent may call for this task. */
  mcpTools: TuneupToolRef[];
  /** Agent steps, in order. */
  steps: string[];
  autoCloseWhen: string;
  /** true = computed only by the nightly scheduler, never on page open. */
  nightly?: boolean;
  check: (ctx: TuneupCheckContext) => Promise<AiTuneupFindings>;
}
