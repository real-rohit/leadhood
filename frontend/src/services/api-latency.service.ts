import api from '@/utils/api';

export type LatencyRouteRow = {
  key: string;
  kind: 'http' | 'upstream';
  count: number;
  errors: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
};

export type LatencySnapshot = {
  windowMs: number;
  sampleCount: number;
  sinceRestart: boolean;
  overall: {
    count: number;
    errorRate: number;
    p50Ms: number;
    p95Ms: number;
    maxMs: number;
  };
  routes: LatencyRouteRow[];
  upstream: LatencyRouteRow[];
  timeline: {
    t: number;
    count: number;
    p50Ms: number;
    p95Ms: number;
    maxMs?: number;
    slowestKey?: string;
    slowestMs?: number;
  }[];
  slow: {
    t: number;
    kind: 'http' | 'upstream';
    key: string;
    status: number;
    ms: number;
  }[];
};

export const apiLatencyService = {
  getSnapshot: () => api.get<LatencySnapshot>('/ops/api-latency'),
};
