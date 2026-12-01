import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, asc, desc, eq, inArray, lt, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { captureDatasetRows, captureDatasets } from '../../../core/database/schema/capture_runs.js';
import { browserLookupJobs, type BrowserLookupJob } from '../../../core/database/schema/browser_hands.js';
import { DeviceAccessService, isOwnerAdminRole } from './device-access.service.js';
import {
  cleanSourceUrl,
  cleanSources,
  estimateLookup,
  lookupGate,
  lookupMergeValues,
  lookupQuery,
  nextLookupAt,
  normalizeIndianPhone,
  sourceSearchUrl,
  type LookupEstimate,
} from './device-lookup.util.js';
import { DeviceNudgeService } from './device-nudge.service.js';
import { DeviceRegistryService } from './device-registry.service.js';
import {
  LOOKUP_LEASE_MS,
  LOOKUP_SOURCE_KEYS,
  type LookupPauseReason,
  type LookupSourceKey,
} from './device.constants.js';
import type { ActorKind } from '../contracts.js';
import { LOOKUP_SOURCES } from './site-rules.util.js';

const COLUMN_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const LOOKUP_HOSTS = [...new Set(LOOKUP_SOURCES.map((s) => s.split('/')[0].toLowerCase()))];

/** Jobs that still have rows to do (an estimate is shown for these). */
const LIVE_STATUSES: ReadonlySet<string> = new Set(['awaiting_start', 'running', 'paused']);

/** Pauses only the person's own tap may end (resume). */
const PERSON_HELD_PAUSES: ReadonlySet<string> = new Set(['person', 'challenge']);

export interface LookupActor {
  organizationId: string;
  userId: string;
  role: string;
  kind: ActorKind;
}

export interface LookupJobView {
  jobId: string;
  userId: string;
  datasetId: string;
  datasetKey: string | null;
  nameColumn: string;
  cityColumn: string | null;
  extraColumns: string[];
  sources: string[];
  status: string;
  pauseReason: string | null;
  perDay: number;
  minGapSec: number;
  limitRows: number | null;
  doneCount: number;
  foundCount: number;
  failedCount: number;
  nextAt: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** start_phone_lookup and get_phone_lookup_jobs: pace and time for the rows still to do (null once the job has ended). */
  estimate?: LookupEstimate | null;
}

export type LookupNext =
  | { state: 'lookup'; jobId: string; rowId: string; query: string; source: LookupSourceKey; url: string; leaseUntil: string }
  | { state: 'wait'; jobId: string; waitSec: number }
  | { state: 'paused'; jobId: string; reason: LookupPauseReason }
  | { state: 'done' | 'stopped' | 'not_running'; jobId: string };

/**
 * Phone lookup jobs (WS8 plan §9). A job is created `awaiting_start` (MCP start_phone_lookup, the web
 * Lookup tab or the panel) and runs only after the person's own Start. The extension's 1-minute alarm
 * asks /lookup/next, reads one fixed search page and posts /lookup/result. The phone is merged into
 * the data set row with its source page; a miss writes phone_lookup = not_found.
 */
@Injectable()
export class DeviceLookupService {
  private readonly logger = new Logger(DeviceLookupService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    private readonly access: DeviceAccessService,
    private readonly registry: DeviceRegistryService,
    private readonly nudges: DeviceNudgeService,
  ) {}

  /** Jitter source (a spec may replace it). */
  random: () => number = Math.random;

  private get db() {
    return this.database.db;
  }

  /**
   * start_phone_lookup: makes a job that waits for the person's own Start (`begin`). Owner / admin
   * may set it up for a member's browser.
   */
  async start(
    actor: LookupActor,
    input: {
      datasetKey?: unknown;
      nameColumn?: unknown;
      cityColumn?: unknown;
      extraColumns?: unknown;
      sources?: unknown;
      limitRows?: unknown;
      userId?: unknown;
    },
  ): Promise<LookupJobView> {
    const userId = typeof input.userId === 'string' && input.userId ? input.userId : actor.userId;
    if (userId !== actor.userId && !isOwnerAdminRole(actor.role))
      throw new ForbiddenException("Only an owner or admin can set up a lookup in another member's browser.");
    const { state } = await this.access.assertUsable(actor.organizationId, userId);
    if (!state.settings.lookup.enabled) throw new ForbiddenException('Phone lookup is turned off in Settings → Browser hands.');
    const key = String(input.datasetKey ?? '').trim().toLowerCase().slice(0, 40);
    const [dataset] = await this.db
      .select()
      .from(captureDatasets)
      .where(and(eq(captureDatasets.organizationId, actor.organizationId), eq(captureDatasets.key, key)))
      .limit(1);
    if (!dataset) throw new NotFoundException('That data set was not found.');
    const cols = new Set(dataset.columns ?? []);
    const col = (v: unknown, required: boolean): string | null => {
      const s = String(v ?? '').trim();
      if (!s) {
        if (required) throw new BadRequestException('nameColumn: give the column with the names.');
        return null;
      }
      if (!COLUMN_RE.test(s) || !cols.has(s)) throw new BadRequestException(`"${s}" is not a column of this data set.`);
      return s;
    };
    const nameColumn = col(input.nameColumn, true)!;
    const cityColumn = col(input.cityColumn, false);
    const extraColumns = (Array.isArray(input.extraColumns) ? input.extraColumns : [])
      .slice(0, 3)
      .map((c) => col(c, false))
      .filter((c): c is string => !!c);
    const allowed = state.settings.lookup.sources as LookupSourceKey[];
    const sources = cleanSources(input.sources ?? allowed).filter((s) => allowed.includes(s));
    if (!sources.length) throw new BadRequestException('sources: none of these sources is allowed in Settings.');
    const limit = Number(input.limitRows);
    const [job] = await this.db
      .insert(browserLookupJobs)
      .values({
        organizationId: actor.organizationId,
        userId,
        datasetId: dataset.id,
        nameColumn,
        cityColumn,
        extraColumns,
        sources,
        status: 'awaiting_start',
        perDay: state.settings.lookup.perDay,
        minGapSec: state.settings.lookup.minGapSec,
        limitRows: Number.isFinite(limit) && limit > 0 ? Math.min(100_000, Math.round(limit)) : null,
        startedBy: null,
        requestedByKind: actor.kind,
      })
      .returning();
    await this.nudgeUser(actor.organizationId, userId, { jobId: job.id });
    const waiting = await this.rowsToLookUp(actor.organizationId, [{ datasetId: dataset.id, nameColumn }]);
    return { ...this.view(job, dataset.key), estimate: this.estimateFor(job, waiting.get(`${dataset.id}|${nameColumn}`) ?? 0, state) };
  }

  /** The person's own Start (panel / popup trusted click, or the web page): awaiting_start / paused → running. */
  async begin(
    who: { organizationId: string; userId: string; deviceId?: string | null },
    jobId: string,
  ): Promise<LookupJobView> {
    const job = await this.own(who, jobId);
    if (!['awaiting_start', 'paused'].includes(job.status)) throw new BadRequestException(`This lookup is ${job.status}.`);
    await this.access.assertUsable(who.organizationId, who.userId);
    const deviceId = who.deviceId ?? (await this.registry.liveDeviceFor(who.organizationId, who.userId))?.id ?? null;
    if (!deviceId) throw new BadRequestException('Connect this browser in the Leadhood Capture side panel first.');
    const [row] = await this.db
      .update(browserLookupJobs)
      .set({ status: 'running', pauseReason: null, deviceId, startedBy: who.userId, updatedAt: new Date() })
      .where(eq(browserLookupJobs.id, job.id))
      .returning();
    await this.nudges.nudge(deviceId, 'task:update', { lookupJobId: job.id });
    return this.view(row);
  }

  async pause(actor: LookupActor, jobId: string, reason: LookupPauseReason = 'person') {
    const job = await this.ownOrAdmin(actor, jobId);
    return this.setState(job, 'paused', reason);
  }

  /**
   * Resume: back to running (only from paused). The extension picks it up on its next alarm.
   * A lookup the person paused (or Stop all paused), or one stopped by a check-you-are-human page,
   * runs again only by that person's own tap: the side panel (personsOwnClick) or the web page
   * (kind human) on their own job. Owner / admin, MCP callers and AI employees may resume only the
   * automatic pauses (daily cap, quiet hours, device offline).
   */
  async resume(actor: LookupActor, jobId: string, opts: { personsOwnClick?: boolean } = {}) {
    const job = await this.ownOrAdmin(actor, jobId);
    if (job.status !== 'paused') throw new BadRequestException(`This lookup is ${job.status}.`);
    if (PERSON_HELD_PAUSES.has(String(job.pauseReason ?? 'person'))) {
      const own = actor.userId === job.userId && (opts.personsOwnClick === true || actor.kind === 'human');
      if (!own)
        throw new ForbiddenException(
          job.pauseReason === 'challenge'
            ? 'Only the person whose browser runs it can resume after a check-you-are-human page.'
            : 'This lookup was paused by a person. Only the person whose browser runs it can resume it, in the side panel or on the web page.',
        );
    }
    return this.setState(job, 'running', null);
  }

  async cancel(actor: LookupActor, jobId: string) {
    const job = await this.ownOrAdmin(actor, jobId);
    if (['done', 'stopped', 'failed'].includes(job.status)) return this.view(job);
    return this.setState(job, 'stopped', null);
  }

  async list(actor: LookupActor, filter: { status?: unknown; userId?: unknown } = {}): Promise<LookupJobView[]> {
    const userId = isOwnerAdminRole(actor.role)
      ? typeof filter.userId === 'string' && filter.userId
        ? filter.userId
        : null
      : actor.userId;
    const rows = await this.db
      .select({ job: browserLookupJobs, key: captureDatasets.key })
      .from(browserLookupJobs)
      .leftJoin(captureDatasets, eq(captureDatasets.id, browserLookupJobs.datasetId))
      .where(
        and(
          eq(browserLookupJobs.organizationId, actor.organizationId),
          ...(userId ? [eq(browserLookupJobs.userId, userId)] : []),
          ...(typeof filter.status === 'string' && filter.status ? [eq(browserLookupJobs.status, filter.status)] : []),
        ),
      )
      .orderBy(desc(browserLookupJobs.createdAt))
      .limit(100);
    const live = rows.filter((r) => LIVE_STATUSES.has(r.job.status));
    if (!live.length) return rows.map((r) => ({ ...this.view(r.job, r.key), estimate: null }));
    const [org, waiting] = await Promise.all([
      this.access.orgState(actor.organizationId),
      this.rowsToLookUp(actor.organizationId, live.map((r) => ({ datasetId: r.job.datasetId, nameColumn: r.job.nameColumn }))),
    ]);
    return rows.map((r) => ({
      ...this.view(r.job, r.key),
      estimate: LIVE_STATUSES.has(r.job.status)
        ? this.estimateFor(r.job, waiting.get(`${r.job.datasetId}|${r.job.nameColumn}`) ?? 0, org)
        : null,
    }));
  }

  /** Rows a job would still look up, per data set + name column: no phone, never looked up, a name to search. */
  private async rowsToLookUp(organizationId: string, jobs: Array<{ datasetId: string; nameColumn: string }>): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const pairs = [...new Map(jobs.map((j) => [`${j.datasetId}|${j.nameColumn}`, j])).values()].slice(0, 20);
    await Promise.all(
      pairs.map(async (j) => {
        const [row] = await this.db
          .select({ n: sql<number>`count(*)::int` })
          .from(captureDatasetRows)
          .where(
            and(
              eq(captureDatasetRows.datasetId, j.datasetId),
              eq(captureDatasetRows.organizationId, organizationId),
              sql`coalesce(${captureDatasetRows.data}->>'phone', '') = ''`,
              sql`${captureDatasetRows.data}->>'phone_lookup' IS NULL`,
              sql`coalesce(${captureDatasetRows.data}->>${j.nameColumn}, '') <> ''`,
            ),
          );
        out.set(`${j.datasetId}|${j.nameColumn}`, Number(row?.n ?? 0));
      }),
    );
    return out;
  }

  private estimateFor(
    job: BrowserLookupJob,
    waiting: number,
    org: { timeZone?: string; settings: { lookup: { quietHours: { from: string; to: string } } } },
  ): LookupEstimate {
    const left = job.limitRows ? Math.max(0, job.limitRows - job.doneCount) : waiting;
    return estimateLookup({
      rows: Math.min(waiting, left),
      minGapSec: job.minGapSec,
      perDay: job.perDay,
      quietHours: org.settings.lookup.quietHours,
      timeZone: org.timeZone,
    });
  }

  /**
   * /lookup/next from the device: one row at a time (lease 3 min), outside quiet hours, after next_at,
   * under the daily cap. Picks the first source in order; the extension tries the next source by
   * posting status `try_next`.
   */
  async next(device: { id: string; organizationId: string; userId: string }, jobId: string, now = new Date()): Promise<LookupNext> {
    const job = await this.own({ organizationId: device.organizationId, userId: device.userId }, jobId);
    if (job.deviceId && job.deviceId !== device.id) return { state: 'not_running', jobId };
    if (job.status === 'paused' && job.pauseReason === 'device_offline') {
      await this.setState(job, 'running', null);
      job.status = 'running';
    }
    if (job.status === 'paused') return { state: 'paused', jobId, reason: (job.pauseReason ?? 'person') as LookupPauseReason };
    if (job.status === 'done' || job.status === 'stopped') return { state: job.status, jobId };
    if (job.status !== 'running') return { state: 'not_running', jobId };
    const org = await this.access.orgState(device.organizationId);
    if (!org.usable || !org.settings.lookup.enabled) {
      await this.setState(job, 'paused', 'person');
      return { state: 'paused', jobId, reason: 'person' };
    }
    if (job.limitRows && job.doneCount >= job.limitRows) {
      await this.setState(job, 'done', null);
      return { state: 'done', jobId };
    }
    // A still-valid lease is handed out again (the extension restarted mid-lookup).
    if (job.leasedRowId && job.leaseUntil && job.leaseUntil.getTime() > now.getTime()) {
      const leased = await this.rowFor(job, job.leasedRowId);
      if (leased) return leased;
    }
    const gate = lookupGate({
      now,
      timeZone: org.timeZone,
      quietHours: org.settings.lookup.quietHours,
      perDay: job.perDay,
      dayDate: job.dayDate,
      dayDone: job.dayDone,
      nextAt: job.nextAt,
    });
    if (!gate.run) {
      if (gate.why === 'wait') return { state: 'wait', jobId, waitSec: gate.waitSec ?? 60 };
      return { state: 'paused', jobId, reason: gate.why };
    }
    const [row] = await this.db
      .select({ id: captureDatasetRows.id, data: captureDatasetRows.data })
      .from(captureDatasetRows)
      .where(
        and(
          eq(captureDatasetRows.datasetId, job.datasetId),
          eq(captureDatasetRows.organizationId, job.organizationId),
          sql`coalesce(${captureDatasetRows.data}->>'phone', '') = ''`,
          sql`${captureDatasetRows.data}->>'phone_lookup' IS NULL`,
          sql`coalesce(${captureDatasetRows.data}->>${job.nameColumn}, '') <> ''`,
          ...(job.leasedRowId ? [ne(captureDatasetRows.id, job.leasedRowId)] : []),
        ),
      )
      .orderBy(asc(captureDatasetRows.seq))
      .limit(1);
    if (!row) {
      await this.setState(job, 'done', null);
      return { state: 'done', jobId };
    }
    const leaseUntil = new Date(now.getTime() + LOOKUP_LEASE_MS);
    const [won] = await this.db
      .update(browserLookupJobs)
      .set({ leasedRowId: row.id, leaseUntil, dayDate: gate.dayDate, dayDone: gate.dayDone, updatedAt: now })
      .where(and(eq(browserLookupJobs.id, job.id), eq(browserLookupJobs.status, 'running')))
      .returning();
    if (!won) return { state: 'not_running', jobId };
    return this.envelope(won, row.id, row.data, (job.sources as LookupSourceKey[])[0] ?? 'google');
  }

  /**
   * /lookup/result: merge the phone (with its source page) into the row, or not_found; the next
   * lookup waits min_gap_sec + rand(0..45 s). A check-you-are-human page pauses the job (`challenge`).
   */
  async result(
    device: { id: string; organizationId: string; userId: string },
    input: { jobId?: unknown; rowId?: unknown; phone?: unknown; sourceUrl?: unknown; source?: unknown; status?: unknown },
    now = new Date(),
  ) {
    const job = await this.own({ organizationId: device.organizationId, userId: device.userId }, String(input.jobId ?? ''));
    if (job.deviceId && job.deviceId !== device.id) throw new ForbiddenException('This lookup runs in another browser.');
    const rowId = String(input.rowId ?? '');
    if (!job.leasedRowId || job.leasedRowId !== rowId) return { accepted: false, reason: 'not_leased' };
    const status = String(input.status ?? '');
    if (status === 'challenge') {
      await this.db
        .update(browserLookupJobs)
        .set({ status: 'paused', pauseReason: 'challenge', leasedRowId: null, leaseUntil: null, updatedAt: now })
        .where(eq(browserLookupJobs.id, job.id));
      return { accepted: true, paused: 'challenge' };
    }
    const source = (LOOKUP_SOURCE_KEYS as readonly string[]).includes(String(input.source)) ? (String(input.source) as LookupSourceKey) : 'google';
    const sources = job.sources as LookupSourceKey[];
    if (status === 'try_next') {
      const nextSource = sources[sources.indexOf(source) + 1];
      if (nextSource) {
        const row = await this.rowFor(job, rowId, nextSource);
        return { accepted: true, next: row };
      }
    }
    const phone = status === 'failed' ? null : normalizeIndianPhone(input.phone);
    const values = lookupMergeValues({ phone, source, sourceUrl: cleanSourceUrl(input.sourceUrl, LOOKUP_HOSTS), at: now });
    if (status === 'failed') values.phone_lookup = 'failed';
    await (await this.datasets()).mergeValues(job.organizationId, job.datasetId, [{ rowId, values }]);
    const failed = status === 'failed';
    const [row] = await this.db
      .update(browserLookupJobs)
      .set({
        leasedRowId: null,
        leaseUntil: null,
        doneCount: sql`${browserLookupJobs.doneCount} + 1`,
        ...(phone ? { foundCount: sql`${browserLookupJobs.foundCount} + 1` } : {}),
        ...(failed ? { failedCount: sql`${browserLookupJobs.failedCount} + 1` } : {}),
        dayDone: sql`${browserLookupJobs.dayDone} + 1`,
        nextAt: nextLookupAt(now.getTime(), job.minGapSec, this.random),
        updatedAt: now,
      })
      .where(and(eq(browserLookupJobs.id, job.id), eq(browserLookupJobs.leasedRowId, rowId)))
      .returning();
    return { accepted: true, phone: phone ?? null, job: row ? this.view(row) : null };
  }

  /** Sweeper: expired row leases go back; jobs of revoked devices stop. */
  async sweep(now = new Date()): Promise<void> {
    await this.db
      .update(browserLookupJobs)
      .set({ leasedRowId: null, leaseUntil: null })
      .where(and(eq(browserLookupJobs.status, 'running'), lt(browserLookupJobs.leaseUntil, now)));
    await this.db.execute(sql`
      UPDATE browser_lookup_jobs j SET status = 'stopped', finished_at = now(), updated_at = now()
       WHERE j.status IN ('running','paused')
         AND j.device_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM browser_devices d WHERE d.id = j.device_id AND d.revoked_at IS NOT NULL)
    `);
  }

  /** Stop all / offline: pause every live job of an org (or of some devices). */
  async pauseFor(where: { organizationId: string; deviceIds?: string[] }, reason: LookupPauseReason): Promise<number> {
    if (where.deviceIds && !where.deviceIds.length) return 0;
    const rows = await this.db
      .update(browserLookupJobs)
      .set({ status: 'paused', pauseReason: reason, leasedRowId: null, leaseUntil: null, updatedAt: new Date() })
      .where(
        and(
          eq(browserLookupJobs.organizationId, where.organizationId),
          eq(browserLookupJobs.status, 'running'),
          ...(where.deviceIds ? [inArray(browserLookupJobs.deviceId, where.deviceIds)] : []),
        ),
      )
      .returning({ id: browserLookupJobs.id });
    return rows.length;
  }

  /** The panel's lookup line: the person's live job, if any. */
  async liveFor(device: { id: string; organizationId: string; userId: string }) {
    const [job] = await this.db
      .select()
      .from(browserLookupJobs)
      .where(
        and(
          eq(browserLookupJobs.organizationId, device.organizationId),
          eq(browserLookupJobs.userId, device.userId),
          inArray(browserLookupJobs.status, ['awaiting_start', 'running', 'paused']),
        ),
      )
      .orderBy(desc(browserLookupJobs.createdAt))
      .limit(1);
    return job ? { jobId: job.id, state: job.status, pauseReason: job.pauseReason, done: job.doneCount, found: job.foundCount } : null;
  }

  /* ───────────── helpers ───────────── */

  private async rowFor(job: BrowserLookupJob, rowId: string, source?: LookupSourceKey): Promise<LookupNext | null> {
    const [row] = await this.db
      .select({ id: captureDatasetRows.id, data: captureDatasetRows.data })
      .from(captureDatasetRows)
      .where(and(eq(captureDatasetRows.id, rowId), eq(captureDatasetRows.datasetId, job.datasetId)))
      .limit(1);
    if (!row) return null;
    return this.envelope(job, row.id, row.data, source ?? (job.sources as LookupSourceKey[])[0] ?? 'google');
  }

  private envelope(job: BrowserLookupJob, rowId: string, data: Record<string, string>, source: LookupSourceKey): LookupNext {
    const query =
      lookupQuery(data ?? {}, {
        nameColumn: job.nameColumn,
        cityColumn: job.cityColumn,
        extraColumns: (job.extraColumns ?? []) as string[],
      }) ?? '';
    return {
      state: 'lookup',
      jobId: job.id,
      rowId,
      query,
      source,
      url: sourceSearchUrl(source, query),
      leaseUntil: (job.leaseUntil ?? new Date(Date.now() + LOOKUP_LEASE_MS)).toISOString(),
    };
  }

  private async own(who: { organizationId: string; userId: string }, jobId: string): Promise<BrowserLookupJob> {
    const [job] = /^[0-9a-f-]{36}$/i.test(jobId)
      ? await this.db
          .select()
          .from(browserLookupJobs)
          .where(and(eq(browserLookupJobs.id, jobId), eq(browserLookupJobs.organizationId, who.organizationId)))
          .limit(1)
      : [];
    if (!job || job.userId !== who.userId) throw new NotFoundException('That lookup was not found.');
    return job;
  }

  private async ownOrAdmin(actor: LookupActor, jobId: string): Promise<BrowserLookupJob> {
    const [job] = /^[0-9a-f-]{36}$/i.test(jobId)
      ? await this.db
          .select()
          .from(browserLookupJobs)
          .where(and(eq(browserLookupJobs.id, jobId), eq(browserLookupJobs.organizationId, actor.organizationId)))
          .limit(1)
      : [];
    if (!job || (job.userId !== actor.userId && !isOwnerAdminRole(actor.role)))
      throw new NotFoundException('That lookup was not found.');
    return job;
  }

  private async setState(job: BrowserLookupJob, status: string, pauseReason: LookupPauseReason | null) {
    const end = status === 'done' || status === 'stopped' || status === 'failed';
    const [row] = await this.db
      .update(browserLookupJobs)
      .set({
        status,
        pauseReason,
        ...(status !== 'running' ? { leasedRowId: null, leaseUntil: null } : {}),
        ...(end ? { finishedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(browserLookupJobs.id, job.id))
      .returning();
    if (row?.deviceId) await this.nudges.nudge(row.deviceId, 'task:update', { lookupJobId: row.id });
    return this.view(row ?? job);
  }

  private async nudgeUser(organizationId: string, userId: string, data: Record<string, unknown>) {
    const devices = await this.registry.listFor(organizationId, userId).catch(() => []);
    await this.nudges.nudgeMany(devices.map((d) => d.id), 'task:update', data);
  }

  view(j: BrowserLookupJob, datasetKey: string | null = null): LookupJobView {
    return {
      jobId: j.id,
      userId: j.userId,
      datasetId: j.datasetId,
      datasetKey,
      nameColumn: j.nameColumn,
      cityColumn: j.cityColumn,
      extraColumns: (j.extraColumns ?? []) as string[],
      sources: (j.sources ?? []) as string[],
      status: j.status,
      pauseReason: j.pauseReason,
      perDay: j.perDay,
      minGapSec: j.minGapSec,
      limitRows: j.limitRows,
      doneCount: j.doneCount,
      foundCount: j.foundCount,
      failedCount: j.failedCount,
      nextAt: j.nextAt?.toISOString() ?? null,
      createdAt: j.createdAt.toISOString(),
      finishedAt: j.finishedAt?.toISOString() ?? null,
    };
  }

  /**
   * CaptureDatasetsService (vendors module), loaded lazily: its file imports LeadsService, and loading
   * it at file load would pull the leads graph into ai-employees.
   */
  private async datasets(): Promise<{
    mergeValues: (org: string, datasetId: string, items: { rowId: string; values: Record<string, unknown> }[]) => Promise<unknown>;
  }> {
    const { CaptureDatasetsService } = await import('../../vendors/capture-datasets.service.js');
    return this.moduleRef.get(CaptureDatasetsService, { strict: false });
  }
}
