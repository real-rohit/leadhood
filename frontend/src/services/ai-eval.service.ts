import { api } from '../utils/api';

/**
 * AI test results (golden-set evaluations, chat brain v3 P0) — REST client for
 * backend/src/modules/ai-eval (`@Controller('ai/evals')`). Reading needs MANAGE_WORKFLOWS;
 * starting or stopping a run is owner / admin only (`canRun` on the overview hides the controls).
 */

export const AI_EVAL_QUERY_KEY = ['aiEval'] as const;

export const EVAL_PATTERNS = [
  'form_question',
  'skipped_question',
  'repeat_reply',
  'typo_as_product',
  'forgets_context',
  'followup_ignores_chat',
  'handoff_loses_context',
  'language_flip',
  'slow_reply',
  'staff_takeover',
  'labelled_mistake',
] as const;
export type EvalPattern = (typeof EVAL_PATTERNS)[number];

export const EVAL_CRITERIA = [
  'answeredQuestion',
  'noRepeatedQuestion',
  'noRepeatedSentence',
  'pricesGrounded',
  'rightLanguage',
  'movedSaleForward',
  'mustDo',
  'mustNotAvoided',
] as const;
export type EvalCriterion = (typeof EVAL_CRITERIA)[number];

export type EvalRunStatus = 'queued' | 'running' | 'done' | 'stopped_budget' | 'cancelled' | 'failed';

export interface EvalOverview {
  golden: { version: string; createdAt: string; source: string; sha256: string; scenarios: number; counts: Record<string, number> };
  replyPaths: { id: string; label: string; deterministic: boolean }[];
  patterns: string[];
  grader: { model: string; version: string };
  limits: { maxRunBudgetUsd: number; maxDailyUsd: number; maxRepeats: number };
  canRun: boolean;
}

export interface EvalSummary {
  score: number | null;
  passAllRate: number | null;
  scenarios: number;
  attempts: number;
  graded: number;
  skipped: number;
  errors: number;
  hardLimitFailures: number;
  hardLimitScenarios: number;
  byPattern: Record<string, { scenarios: number; score: number | null; hardLimitFailures: number }>;
  byCriterion: Record<string, number | null>;
  meanAttemptSpread: number | null;
  replyCostUsd: number;
  graderCostUsd: number;
}

export interface EvalRun {
  id: string;
  replyPath: string;
  replyPathLabel: string;
  goldenVersion: string;
  graderModel: string;
  graderVersion: string;
  status: EvalRunStatus;
  repeats: number;
  scenarioCount: number;
  budgetUsd: number;
  estimatedUsd: number | null;
  costUsd: number;
  score: number | null;
  passAllRate: number | null;
  hardLimitFailures: number;
  summary: EvalSummary | null;
  costPerTurnUsd: number | null;
  note: string | null;
  error: string | null;
  startedVia: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface EvalResult {
  scenarioId: string;
  pattern: string;
  attempt: number;
  score: number | null;
  reply: string | null;
  rubric: Record<string, number | null> | null;
  mustDo: { text: string; met: boolean }[];
  mustNot: { text: string; violated: boolean }[];
  hardLimitFailures: string[];
  graderNotes: string | null;
  customerTurn: string[];
  skipped: string | null;
  error: string | null;
}

export interface EvalEstimate {
  replyPath: string;
  scenarios: number;
  repeats: number;
  attempts: number;
  replyUsd: number;
  graderUsd: number;
  totalUsd: number;
  maxRunBudgetUsd: number;
}

export interface StartEvalBody {
  replyPath?: string;
  patterns?: string[];
  limit?: number;
  repeats?: number;
  budgetUsd?: number;
  note?: string;
}

export const AiEvalService = {
  overview: () => api.get<EvalOverview>('/ai/evals/overview'),
  runs: () => api.get<EvalRun[]>('/ai/evals/runs'),
  run: (id: string, pattern?: string) =>
    api.get<EvalRun & { results: EvalResult[] }>(
      `/ai/evals/runs/${encodeURIComponent(id)}${pattern ? `?pattern=${encodeURIComponent(pattern)}` : ''}`,
    ),
  estimate: (body: StartEvalBody) => api.post<EvalEstimate>('/ai/evals/estimate', body),
  start: (body: StartEvalBody) => api.post<{ id: string; status: string; estimate: EvalEstimate }>('/ai/evals/runs', body),
  cancel: (id: string) => api.post<{ id: string; status: string }>(`/ai/evals/runs/${encodeURIComponent(id)}/cancel`),
};
