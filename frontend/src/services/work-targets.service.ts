import { api } from '../utils/api';

export type WorkTargetMetric = 'calls' | 'tasks_completed';

export type WorkTargetPeriodType = 'day' | 'week';

export const WORK_TARGET_METRICS: WorkTargetMetric[] = [
  'calls',
  'tasks_completed',
];

export const WORK_TARGET_METRIC_LABELS: Record<WorkTargetMetric, string> = {
  calls: 'Calls logged',
  tasks_completed: 'Tasks completed',
};

export interface WorkTargetRow {
  id?: string;
  userId: string;
  userName?: string | null;
  metric: WorkTargetMetric;
  periodType: WorkTargetPeriodType;
  periodStart: string;
  targetValue: number;
  setByUserId?: string | null;
  updatedAt?: string;
}

export interface WorkTargetMetricProgress {
  metric: WorkTargetMetric;
  committed: number;
  assigned: number;
  target: number;
  actual: number;
  percent: number | null;
}

export interface WorkTargetAgentProgress {
  userId: string;
  userName: string;
  metrics: WorkTargetMetricProgress[];
  score?: number;
  workDone?: number;
}

export interface WorkTargetsProgress {
  periodType: WorkTargetPeriodType;
  periodStart: string;
  range: { from: string; to: string };
  metrics: WorkTargetMetric[];
  agents: WorkTargetAgentProgress[];
}

/** Alias used by WorkTargetsSection */
export type WorkTargetsProgressResponse = WorkTargetsProgress;

export default class WorkTargetsService {
  static async getProgress(
    periodType: WorkTargetPeriodType = 'day',
    opts?: { from?: string; userId?: string; signal?: AbortSignal },
  ): Promise<WorkTargetsProgress> {
    return api.get<WorkTargetsProgress>(
      '/work-targets/progress',
      {
        periodType,
        from: opts?.from,
        userId: opts?.userId,
      },
      { signal: opts?.signal },
    );
  }

  static async upsertMine(body: {
    periodType: WorkTargetPeriodType;
    from?: string;
    targets: { metric: WorkTargetMetric; targetValue: number }[];
  }): Promise<WorkTargetRow[]> {
    return api.put<WorkTargetRow[]>('/work-targets/me', body);
  }

  static async upsertForUser(
    userId: string,
    body: {
      periodType: WorkTargetPeriodType;
      from?: string;
      targets: { metric: WorkTargetMetric; targetValue: number }[];
    },
  ): Promise<WorkTargetRow[]> {
    return api.put<WorkTargetRow[]>(`/work-targets/${userId}`, body);
  }
}
