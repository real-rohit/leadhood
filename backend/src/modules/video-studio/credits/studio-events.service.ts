import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, gte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { studioEvents } from '../../../core/database/schema/studio_credits.js';
import {
  STUDIO_FUNNEL,
  percentile,
  type StudioEventName,
} from './studio-credits.util.js';

export interface StudioEventInput {
  organizationId: string;
  userId?: string | null;
  projectId?: string | null;
  event: StudioEventName;
  step?: string | null;
  errorCode?: string | null;
  props?: Record<string, unknown>;
}

export interface StudioAnalytics {
  days: number;
  funnel: Array<{ stage: (typeof STUDIO_FUNNEL)[number]; projects: number }>;
  timeToFirstVideo: { p50Ms: number | null; p90Ms: number | null; samples: number };
  failuresByCode: Array<{ errorCode: string; count: number }>;
  estimateVsActual: {
    runs: number;
    estimateCredits: number;
    actualCredits: number;
    gapPct: number | null;
    p50GapPct: number | null;
  };
  refunds: { count: number; credits: number };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Video Studio product analytics (FR-31): one row per event in studio_events. Writing an event
 * never fails the work it describes. The Super Admin section reads analytics().
 */
@Injectable()
export class StudioEventsService {
  private readonly logger = new Logger(StudioEventsService.name);

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /** The WhatsApp share card (studio-whatsapp.service) emits 'studio.event'; store it here. */
  @OnEvent('studio.event', { async: true })
  async onStudioEvent(e: { type?: string; organizationId?: string; projectId?: string; userId?: string | null; method?: string }): Promise<void> {
    if (e?.type !== 'whatsapp_share' || !e.organizationId) return;
    await this.track({
      organizationId: e.organizationId,
      projectId: e.projectId ?? null,
      userId: e.userId ?? null,
      event: 'whatsapp_share',
      props: { method: e.method ?? null },
    });
  }

  async track(input: StudioEventInput): Promise<void> {
    try {
      await this.db.insert(studioEvents).values({
        organizationId: input.organizationId,
        userId: input.userId ?? null,
        projectId: input.projectId ?? null,
        event: input.event,
        step: input.step ? String(input.step).slice(0, 40) : null,
        errorCode: input.errorCode ? String(input.errorCode).slice(0, 60) : null,
        props: input.props ?? {},
      });
    } catch (err) {
      this.logger.warn(`Studio event ${input.event} not saved: ${(err as Error).message}`);
    }
  }

  /** first_video_rendered once per project: ms since the project was made. */
  async firstVideoRendered(organizationId: string, projectId: string, userId: string | null, projectCreatedAt: Date) {
    try {
      const [seen] = await this.db
        .select({ id: studioEvents.id })
        .from(studioEvents)
        .where(and(eq(studioEvents.projectId, projectId), eq(studioEvents.event, 'first_video_rendered')))
        .limit(1);
      if (seen) return;
      await this.track({
        organizationId,
        userId,
        projectId,
        event: 'first_video_rendered',
        props: { ms: Math.max(0, Date.now() - new Date(projectCreatedAt).getTime()) },
      });
    } catch (err) {
      this.logger.warn(`first_video_rendered not saved: ${(err as Error).message}`);
    }
  }

  /** Super Admin: funnel, time to first video, failures by code, estimate vs actual (all orgs). */
  async analytics(days = 30): Promise<StudioAnalytics> {
    const d = Math.min(365, Math.max(1, Math.round(days) || 30));
    const since = new Date(Date.now() - d * 24 * 3600 * 1000);
    const recent = gte(studioEvents.ts, since);
    const count = (events: string[]) =>
      sql<number>`count(distinct ${studioEvents.projectId}) filter (where ${studioEvents.event} in (${sql.join(
        events.map((e) => sql`${e}`),
        sql`, `,
      )}))::int`;
    const [f] = await this.db
      .select({
        created: count(['project_created', 'step_opened']),
        script: count(['script_done']),
        confirmed: count(['run_confirmed']),
        rendered: count(['first_video_rendered']),
        shared: count(['whatsapp_share']),
      })
      .from(studioEvents)
      .where(recent);
    const firsts = await this.db
      .select({ ms: sql<number>`(${studioEvents.props}->>'ms')::float8` })
      .from(studioEvents)
      .where(and(recent, eq(studioEvents.event, 'first_video_rendered')))
      .limit(5000);
    const ms = firsts.map((r) => Number(r.ms)).filter((x) => Number.isFinite(x));
    const failures = await this.db
      .select({
        errorCode: sql<string>`coalesce(${studioEvents.errorCode}, 'unknown')`,
        count: sql<number>`count(*)::int`,
      })
      .from(studioEvents)
      .where(and(recent, eq(studioEvents.event, 'run_failed')))
      .groupBy(sql`1`)
      .orderBy(sql`2 desc`)
      .limit(20);
    const gaps = await this.db
      .select({
        est: sql<number>`(${studioEvents.props}->>'estimateCredits')::float8`,
        act: sql<number>`(${studioEvents.props}->>'actualCredits')::float8`,
      })
      .from(studioEvents)
      .where(and(recent, eq(studioEvents.event, 'estimate_vs_actual')))
      .limit(5000);
    const est = gaps.reduce((s, g) => s + (Number(g.est) || 0), 0);
    const act = gaps.reduce((s, g) => s + (Number(g.act) || 0), 0);
    const perRun = gaps
      .filter((g) => Number(g.est) > 0)
      .map((g) => ((Number(g.act) - Number(g.est)) / Number(g.est)) * 100);
    const [r] = await this.db
      .select({
        count: sql<number>`count(*)::int`,
        credits: sql<number>`coalesce(sum((${studioEvents.props}->>'credits')::float8), 0)`,
      })
      .from(studioEvents)
      .where(and(recent, eq(studioEvents.event, 'refund')));
    const p50Gap = percentile(perRun, 0.5);
    return {
      days: d,
      funnel: STUDIO_FUNNEL.map((stage) => ({ stage, projects: Number((f as Record<string, number>)?.[stage]) || 0 })),
      timeToFirstVideo: { p50Ms: percentile(ms, 0.5), p90Ms: percentile(ms, 0.9), samples: ms.length },
      failuresByCode: failures.map((x) => ({ errorCode: x.errorCode, count: Number(x.count) || 0 })),
      estimateVsActual: {
        runs: gaps.length,
        estimateCredits: round2(est),
        actualCredits: round2(act),
        gapPct: est > 0 ? round2(((act - est) / est) * 100) : null,
        p50GapPct: p50Gap === null ? null : round2(p50Gap),
      },
      refunds: { count: Number(r?.count) || 0, credits: round2(Number(r?.credits) || 0) },
    };
  }
}
