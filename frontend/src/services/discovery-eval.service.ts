import { api } from '../utils/api';

/**
 * Product search tests (discovery test set, chat brain v3 D6) — REST client for
 * backend/src/modules/ai-eval/discovery (`@Controller('ai/evals/discovery')`). Reading needs
 * MANAGE_WORKFLOWS; starting or stopping a run is owner / admin only (`canRun` hides the controls).
 */

export const DISCOVERY_EVAL_QUERY_KEY = ['aiEval', 'discovery'] as const;

export const DISCOVERY_FAMILIES = [
  'named',
  'misspelt',
  'colour_type',
  'budget',
  'use',
  'style',
  'not_stocked',
  'photo',
  'voice',
  'multi_turn',
] as const;
export type DiscoveryFamily = (typeof DISCOVERY_FAMILIES)[number];

export const PHOTO_KINDS = ['slab_closeup', 'installed', 'catalog_screenshot', 'not_stone'] as const;

export type DiscoveryRunStatus = 'queued' | 'running' | 'done' | 'stopped_budget' | 'cancelled' | 'failed';

export interface DiscoveryOverview {
  golden: {
    version: string;
    sha256: string;
    createdAt: string;
    cases: number;
    catalogLots: number;
    byFamily: Record<string, number>;
    byModality: Record<string, number>;
    byExpected: Record<string, number>;
    byConfidence: Record<string, number>;
    byPhotoKind: Record<string, number>;
    verifiedByPerson: number;
  };
  engines: { id: string; label: string }[];
  families: string[];
  metrics: { version: string; scorer: string };
  limits: { maxRunBudgetUsd: number; maxDailyUsd: number };
  canRun: boolean;
}

export interface RateBlock {
  cases: number;
  top1: number | null;
  top3: number | null;
  wrongSubstitution: number | null;
  correctAbstention: number | null;
  falseAbstention: number | null;
  mustHaveViolation: number | null;
  score: number | null;
}

export interface DiscoverySummary {
  cases: number;
  scored: number;
  errors: number;
  score: number;
  overall: RateBlock;
  text: RateBlock;
  photo: RateBlock;
  voice: RateBlock;
  highConfidence: RateBlock;
  byFamily: Record<string, RateBlock>;
  byPhotoKind: Record<string, RateBlock>;
  violationsByAttribute: Record<string, number>;
  latency: { p50: number; p95: number; max: number };
  costUsd: number;
  worstFamilies: { family: string; score: number; cases: number }[];
}

export interface DiscoveryRun {
  id: string;
  engine: string;
  engineLabel: string;
  goldenVersion: string;
  metricsVersion: string;
  status: DiscoveryRunStatus;
  caseCount: number;
  budgetUsd: number;
  estimatedUsd: number | null;
  costUsd: number;
  score: number | null;
  top1Rate: number | null;
  wrongSubstitutions: number;
  summary: DiscoverySummary | null;
  note: string | null;
  error: string | null;
  startedVia: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface DiscoveryResult {
  caseId: string;
  family: string;
  modality: 'text' | 'photo' | 'voice' | null;
  photoKind: string | null;
  confidence: 'high' | 'medium' | 'low' | null;
  request: string;
  summary: string;
  expected: string;
  answer: 'match' | 'partial' | 'none' | null;
  outcome: string | null;
  returned: string[];
  score: number | null;
  checks: Record<string, number | null> | null;
  problems: string[];
  latencyMs: number;
  error: string | null;
}

export interface DiscoveryEstimate {
  engine: string;
  cases: number;
  photoCases: number;
  totalUsd: number;
  maxRunBudgetUsd: number;
}

export interface StartDiscoveryBody {
  engine?: string;
  families?: string[];
  modality?: string;
  minConfidence?: 'high' | 'medium' | 'low';
  limit?: number;
  budgetUsd?: number;
  note?: string;
}

const base = '/ai/evals/discovery';
export const DiscoveryEvalService = {
  overview: () => api.get<DiscoveryOverview>(`${base}/overview`),
  runs: () => api.get<DiscoveryRun[]>(`${base}/runs`),
  run: (id: string, opts: { family?: string; onlyFailed?: boolean } = {}) => {
    const q = new URLSearchParams();
    if (opts.family) q.set('family', opts.family);
    if (opts.onlyFailed) q.set('onlyFailed', 'true');
    const qs = q.toString();
    return api.get<DiscoveryRun & { results: DiscoveryResult[] }>(
      `${base}/runs/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`,
    );
  },
  estimate: (body: StartDiscoveryBody) => api.post<DiscoveryEstimate>(`${base}/estimate`, body),
  start: (body: StartDiscoveryBody) =>
    api.post<{ id: string; status: string; estimate: DiscoveryEstimate }>(`${base}/runs`, body),
  cancel: (id: string) => api.post<{ id: string; status: string }>(`${base}/runs/${encodeURIComponent(id)}/cancel`),
};
