import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import type { EpisodeViewer } from './contracts.js';
import { CustomersLikeYouService } from './customers-like-you.service.js';
import {
  EpisodeBuilderService,
  type BuildResult,
} from './episode-builder.service.js';
import {
  EpisodeSettingsService,
  assertCanManageEpisodes,
} from './episode-settings.service.js';
import { withOrg } from './episodes-db.util.js';
import { visibleLead } from './lead-access.util.js';

const rows = <T = any>(r: unknown): T[] =>
  Array.isArray(r) ? (r as T[]) : (((r as any)?.rows ?? []) as T[]);

export type EpisodeView = {
  id: string;
  conversationId: string;
  startedAt: string;
  endedAt: string;
  messageCount: number;
  closeReason: 'outcome' | 'quiet';
  outcome: string;
  outcomeReason: string | null;
  outcomeAt: string | null;
  whoHandled: string;
  situation: Record<string, unknown>;
  objections: string[];
  moves: { actor: string; move: string }[];
  chose: Record<string, unknown>;
  quality: Record<string, unknown>;
  summary: string;
  agentVersionId: string | null;
  firstEventId: string | null;
  lastEventId: string | null;
};

const MAX_MANUAL_BUILD = 500;

/** Read side for the web and MCP, plus the owner's "build now" (runs in the background). */
@Injectable()
export class EpisodesService {
  private readonly logger = new Logger(EpisodesService.name);
  /** Last manual build per org (in this process). */
  private readonly runs = new Map<
    string,
    {
      startedAt: string;
      finishedAt: string | null;
      result: BuildResult | null;
      error: string | null;
    }
  >();

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: EpisodeSettingsService,
    private readonly builder: EpisodeBuilderService,
    private readonly likeYou: CustomersLikeYouService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** A lead's episodes, newest first (lead page visibility). */
  async forLead(
    v: EpisodeViewer,
    leadId: string,
    limit = 20,
  ): Promise<{ leadId: string; items: EpisodeView[] }> {
    await visibleLead(this.db, v, leadId);
    const n = Math.min(100, Math.max(1, Math.round(Number(limit) || 20)));
    const r = await withOrg(this.db, v.organizationId, (tx) =>
      tx.execute(sql`
        SELECT id, conversation_id, started_at, ended_at, message_count, close_reason, outcome, outcome_reason, outcome_at,
               who_handled, situation, objections, moves, chose, quality, summary, agent_version_id, first_event_id, last_event_id
          FROM episodes WHERE organization_id = ${v.organizationId} AND lead_id = ${leadId}
         ORDER BY ended_at DESC LIMIT ${n}`),
    ).then(rows);
    const iso = (d: unknown) =>
      d ? new Date(d as string).toISOString() : null;
    return {
      leadId,
      items: r.map((e: any) => ({
        id: e.id,
        conversationId: e.conversation_id,
        startedAt: iso(e.started_at)!,
        endedAt: iso(e.ended_at)!,
        messageCount: e.message_count,
        closeReason: e.close_reason,
        outcome: e.outcome,
        outcomeReason: e.outcome_reason ?? null,
        outcomeAt: iso(e.outcome_at),
        whoHandled: e.who_handled,
        situation: e.situation ?? {},
        objections: e.objections ?? [],
        moves: e.moves ?? [],
        chose: e.chose ?? {},
        quality: e.quality ?? {},
        summary: e.summary ?? '',
        agentVersionId: e.agent_version_id ?? null,
        firstEventId: e.first_event_id ?? null,
        lastEventId: e.last_event_id ?? null,
      })),
    };
  }

  async customersLikeYou(v: EpisodeViewer, leadId: string) {
    await visibleLead(this.db, v, leadId);
    return this.likeYou.forLead(v.organizationId, leadId);
  }

  /** Org totals for the settings card: episodes by outcome, last 30 days' cost, last build. */
  async overview(v: EpisodeViewer) {
    const [settings, stats] = await Promise.all([
      this.settings.get(v.organizationId),
      withOrg(this.db, v.organizationId, async (tx) => {
        const byOutcome = rows(
          await tx.execute(
            sql`SELECT outcome, count(*)::int AS n FROM episodes WHERE organization_id = ${v.organizationId} GROUP BY outcome`,
          ),
        );
        const [last30] = rows(
          await tx.execute(sql`
            SELECT count(*)::int AS n, coalesce(sum(cost_usd), 0)::float AS cost, max(created_at) AS last_built
              FROM episodes WHERE organization_id = ${v.organizationId} AND created_at > now() - interval '30 days'`),
        );
        const [prep] = rows(
          await tx.execute(sql`
            SELECT count(*)::int AS n, coalesce(sum(cost_usd), 0)::float AS cost FROM lead_quiet_preps
             WHERE organization_id = ${v.organizationId} AND computed_at > now() - interval '30 days'`),
        );
        return { byOutcome, last30, prep };
      }),
    ]);
    return {
      settings,
      episodes: Object.fromEntries(
        stats.byOutcome.map((x: any) => [x.outcome, x.n]),
      ),
      last30Days: {
        episodesBuilt: stats.last30?.n ?? 0,
        episodeCostUsd: Number((stats.last30?.cost ?? 0).toFixed(4)),
        quietPreps: stats.prep?.n ?? 0,
        quietPrepCostUsd: Number((stats.prep?.cost ?? 0).toFixed(4)),
        lastBuiltAt: stats.last30?.last_built
          ? new Date(stats.last30.last_built).toISOString()
          : null,
      },
      lastManualRun: this.runs.get(v.organizationId) ?? null,
    };
  }

  private buildOpts(body: {
    since?: string;
    until?: string;
    maxEpisodes?: number;
  }) {
    const since = body.since ? new Date(body.since) : undefined;
    const until = body.until ? new Date(body.until) : undefined;
    if (
      (since && Number.isNaN(since.getTime())) ||
      (until && Number.isNaN(until.getTime()))
    )
      throw new BadRequestException('Dates must be ISO dates');
    if (since && until && since > until)
      throw new BadRequestException('"since" must be before "until"');
    const maxEpisodes = Math.min(
      MAX_MANUAL_BUILD,
      Math.max(1, Math.round(Number(body.maxEpisodes) || 50)),
    );
    return { since, until, maxEpisodes };
  }

  /** Dry run: how many stretches would be built and what it would cost. No model call, no write. */
  async estimate(
    v: EpisodeViewer,
    body: { since?: string; until?: string; maxEpisodes?: number },
  ) {
    assertCanManageEpisodes(v.role);
    return this.builder.run(v.organizationId, {
      ...this.buildOpts(body),
      dryRun: true,
    });
  }

  /** Owner / admin "build now" (limited by date and count). Starts in the background; see overview. */
  async buildNow(
    v: EpisodeViewer,
    body: { since?: string; until?: string; maxEpisodes?: number },
  ) {
    assertCanManageEpisodes(v.role);
    if (!(await this.settings.moduleOn(v.organizationId)))
      throw new BadRequestException(
        'Turn on Episodes and background thinking first',
      );
    const cur = this.runs.get(v.organizationId);
    if (cur && !cur.finishedAt)
      throw new ConflictException('A build is already running');
    const opts = this.buildOpts(body);
    const run = {
      startedAt: new Date().toISOString(),
      finishedAt: null as string | null,
      result: null as BuildResult | null,
      error: null as string | null,
    };
    this.runs.set(v.organizationId, run);
    void this.builder
      .run(v.organizationId, opts)
      .then((r) => (run.result = r))
      .catch((e) => {
        run.error = e instanceof Error ? e.message : String(e);
        this.logger.warn(`manual episode build failed: ${run.error}`);
      })
      .finally(() => (run.finishedAt = new Date().toISOString()));
    return {
      started: true,
      maxEpisodes: opts.maxEpisodes,
      startedAt: run.startedAt,
    };
  }
}
