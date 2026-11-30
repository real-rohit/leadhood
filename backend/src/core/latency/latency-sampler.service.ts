import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import axios, { type AxiosInstance } from 'axios';
import {
  classifyUpstreamHost,
  httpRequestPath,
  normalizeHttpRoute,
  percentile,
  shouldSkipHttpSample,
  stripQuery,
} from './latency-route.util.js';

export type LatencyKind = 'http' | 'upstream';

type Sample = {
  t: number;
  kind: LatencyKind;
  key: string;
  status: number;
  ms: number;
};

export type LatencyRouteRow = {
  key: string;
  kind: LatencyKind;
  count: number;
  errors: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
};

export type LatencyBucket = {
  t: number;
  count: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  slowestKey: string;
  slowestMs: number;
};

export type LatencySlowHit = {
  t: number;
  kind: LatencyKind;
  key: string;
  status: number;
  ms: number;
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
  timeline: LatencyBucket[];
  slow: LatencySlowHit[];
};

const CAP = 8000;
const WINDOW_MS = 15 * 60 * 1000;
const BUCKET_MS = 60 * 1000;
const SLOW_MS = 1000;
const SLOW_KEEP = 40;
const HOOK_FLAG = '__aicrmLatencyHooked';

/**
 * Process-local ring buffer. Record is O(1) and never touches Postgres/Redis.
 * Metrics reset on process restart — that is intentional (no disk tax).
 */
@Injectable()
export class LatencySampler implements OnModuleInit {
  private readonly buf: Array<Sample | undefined> = new Array(CAP);
  private next = 0;
  private count = 0;
  private readonly startedAt = Date.now();
  private httpHooked = false;

  constructor(@Optional() private readonly adapterHost?: HttpAdapterHost) {}

  onModuleInit() {
    this.hookAxios(axios, 'axios');
    this.hookFastify();
  }

  isHttpHooked() {
    return this.httpHooked;
  }

  hookAxios(instance: AxiosInstance, fallbackSource: string) {
    const flagged = instance as AxiosInstance & { [HOOK_FLAG]?: boolean };
    if (flagged[HOOK_FLAG]) return;
    flagged[HOOK_FLAG] = true;

    instance.interceptors.request.use((config) => {
      (config as { __latStart?: number }).__latStart = Date.now();
      return config;
    });
    instance.interceptors.response.use(
      (res) => {
        this.recordAxios(res.config, res.status, fallbackSource);
        return res;
      },
      (err) => {
        const cfg = err?.config;
        const status = err?.response?.status || 0;
        if (cfg) this.recordAxios(cfg, status, fallbackSource);
        return Promise.reject(err);
      },
    );
  }

  recordHttp(method: string, url: string, status: number, ms: number) {
    if (shouldSkipHttpSample(url, method)) return;
    const route = normalizeHttpRoute(url);
    this.push({
      t: Date.now(),
      kind: 'http',
      key: `${method.toUpperCase()} ${route}`,
      status,
      ms,
    });
  }

  recordUpstream(source: string, label: string, status: number, ms: number) {
    this.push({
      t: Date.now(),
      kind: 'upstream',
      key: `${source} ${label}`,
      status,
      ms,
    });
  }

  snapshot(): LatencySnapshot {
    const now = Date.now();
    const cutoff = now - WINDOW_MS;
    const httpMs: number[] = [];
    const byKey = new Map<string, { kind: LatencyKind; ms: number[]; errors: number }>();
    const buckets = new Map<
      number,
      { ms: number[]; slowestKey: string; slowestMs: number }
    >();
    const slow: LatencySlowHit[] = [];

    this.forEachLive((s) => {
      if (s.t < cutoff) return;
      if (s.kind === 'http') httpMs.push(s.ms);
      let group = byKey.get(s.key);
      if (!group) {
        group = { kind: s.kind, ms: [], errors: 0 };
        byKey.set(s.key, group);
      }
      group.ms.push(s.ms);
      if (s.status >= 500 || s.status === 0) group.errors += 1;
      const bucket = Math.floor(s.t / BUCKET_MS) * BUCKET_MS;
      let slot = buckets.get(bucket);
      if (!slot) {
        slot = { ms: [], slowestKey: '', slowestMs: 0 };
        buckets.set(bucket, slot);
      }
      slot.ms.push(s.ms);
      if (s.ms > slot.slowestMs) {
        slot.slowestMs = s.ms;
        slot.slowestKey = s.key;
      }
      if (s.ms >= SLOW_MS) {
        slow.push({
          t: s.t,
          kind: s.kind,
          key: s.key,
          status: s.status,
          ms: s.ms,
        });
      }
    });

    const rows: LatencyRouteRow[] = [];
    for (const [key, g] of byKey) {
      g.ms.sort((a, b) => a - b);
      const sum = g.ms.reduce((n, x) => n + x, 0);
      rows.push({
        key,
        kind: g.kind,
        count: g.ms.length,
        errors: g.errors,
        avgMs: g.ms.length ? Math.round(sum / g.ms.length) : 0,
        p50Ms: percentile(g.ms, 50),
        p95Ms: percentile(g.ms, 95),
        maxMs: g.ms[g.ms.length - 1] || 0,
      });
    }
    rows.sort((a, b) => b.p95Ms - a.p95Ms || b.count - a.count);

    httpMs.sort((a, b) => a - b);
    const errors = rows
      .filter((r) => r.kind === 'http')
      .reduce((n, r) => n + r.errors, 0);
    const httpCount = rows
      .filter((r) => r.kind === 'http')
      .reduce((n, r) => n + r.count, 0);

    const timeline: LatencyBucket[] = [];
    const startBucket = Math.floor(cutoff / BUCKET_MS) * BUCKET_MS;
    for (let t = startBucket; t <= now; t += BUCKET_MS) {
      const slot = buckets.get(t);
      const vals = slot?.ms ? [...slot.ms].sort((a, b) => a - b) : [];
      timeline.push({
        t,
        count: vals.length,
        p50Ms: percentile(vals, 50),
        p95Ms: percentile(vals, 95),
        maxMs: vals[vals.length - 1] || 0,
        slowestKey: slot?.slowestKey || '',
        slowestMs: slot?.slowestMs || 0,
      });
    }

    slow.sort((a, b) => b.t - a.t);

    return {
      windowMs: WINDOW_MS,
      sampleCount: httpCount + rows.filter((r) => r.kind === 'upstream').reduce((n, r) => n + r.count, 0),
      sinceRestart: now - this.startedAt < WINDOW_MS,
      overall: {
        count: httpCount,
        errorRate: httpCount ? Math.round((errors / httpCount) * 1000) / 10 : 0,
        p50Ms: percentile(httpMs, 50),
        p95Ms: percentile(httpMs, 95),
        maxMs: httpMs[httpMs.length - 1] || 0,
      },
      routes: rows.filter((r) => r.kind === 'http').slice(0, 40),
      upstream: rows.filter((r) => r.kind === 'upstream').slice(0, 20),
      timeline,
      slow: slow.slice(0, SLOW_KEEP),
    };
  }

  private recordAxios(
    config: { url?: string; baseURL?: string; method?: string; __latStart?: number },
    status: number,
    fallbackSource: string,
  ) {
    const start = config.__latStart;
    if (!start) return;
    const ms = Date.now() - start;
    const raw = `${config.baseURL || ''}${config.url || ''}`;
    if (shouldSkipHttpSample(raw, config.method)) return;
    let source = fallbackSource;
    try {
      const absolute = raw.startsWith('http')
        ? raw
        : config.baseURL
          ? new URL(config.url || '', config.baseURL).toString()
          : raw;
      if (absolute.startsWith('http')) source = classifyUpstreamHost(absolute);
    } catch {
      /* keep fallback */
    }
    const path = normalizeHttpRoute(stripQuery(config.url || raw || '/'));
    const method = (config.method || 'GET').toUpperCase();
    this.recordUpstream(source, `${method} ${path}`, status, ms);
  }

  private hookFastify() {
    const instance = this.adapterHost?.httpAdapter?.getInstance?.() as
      | {
          addHook: (
            name: string,
            fn: (
              req: unknown,
              reply: unknown,
              done: () => void,
            ) => void,
          ) => void;
        }
      | undefined;
    if (!instance || typeof instance.addHook !== 'function') return;
    const flagged = instance as { [HOOK_FLAG]?: boolean };
    if (flagged[HOOK_FLAG]) {
      this.httpHooked = true;
      return;
    }
    flagged[HOOK_FLAG] = true;
    instance.addHook('onResponse', (req, reply, done) => {
      try {
        const request = req as {
          method?: string;
          url?: string;
          originalUrl?: string;
          routerPath?: string;
          routeOptions?: { url?: string };
          raw?: { url?: string; originalUrl?: string };
        };
        const res = reply as { statusCode?: number; elapsedTime?: number };
        const ms = Number(res.elapsedTime);
        this.recordHttp(
          String(request.method || 'GET'),
          httpRequestPath(request),
          Number(res.statusCode || 0),
          Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0,
        );
      } catch {
        /* never break a response for metrics */
      }
      done();
    });
    this.httpHooked = true;
  }

  private push(sample: Sample) {
    this.buf[this.next] = sample;
    this.next = (this.next + 1) % CAP;
    if (this.count < CAP) this.count += 1;
  }

  private forEachLive(fn: (s: Sample) => void) {
    const start = this.count < CAP ? 0 : this.next;
    for (let i = 0; i < this.count; i++) {
      const s = this.buf[(start + i) % CAP];
      if (s) fn(s);
    }
  }
}
