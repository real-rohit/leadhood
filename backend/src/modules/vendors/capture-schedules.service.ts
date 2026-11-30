import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import * as cheerio from 'cheerio';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { captureDatasetRows, captureDatasets, captureSources } from '../../core/database/schema/capture_runs.js';
import {
  captureScheduleRuns,
  captureSchedules,
  type CaptureSchedule,
  type CaptureScheduleRun,
} from '../../core/database/schema/capture_schedules.js';
import { checkableUrl, safeFetch } from '../website-check/safe-fetch.util.js';
import {
  applyDetailRecipe,
  applyListRecipe,
  datasetKeyColumns,
  detailLinksFromRows,
  validateRecipe,
  type CaptureRecipe,
} from './capture-recipe.util.js';
import { CaptureDatasetsService, MAX_DETAIL_PER_SAVE, MAX_ROWS_PER_SAVE } from './capture-datasets.service.js';
import { CaptureSourcesService } from './capture-sources.service.js';
import {
  CAPTURE_SCHEDULE_DEVICE,
  type CaptureScheduleDevicePort,
  type ScheduleDeviceResult,
} from './capture-schedule-device.port.js';
import {
  MAX_SCHEDULES_PER_ORG,
  RUN_EXPIRY_MS,
  SERVER_DETAIL_PER_RUN,
  afterQuietHours,
  brokenReason,
  inQuietHours,
  istParts,
  mergeScheduleFields,
  mergeScheduleSettings,
  nextRun,
  resolveScheduleSettings,
  siteOfUrl,
  type ScheduleFields,
  type ScheduleInput,
  type ScheduleSettings,
} from './capture-schedule.util.js';
import { vendorWorkersDisabled } from './vendor-suite.types.js';

export const CAPTURE_SCHEDULES_QUEUE = 'capture-schedules';
export const CAPTURE_SCHEDULES_TICK_JOB = 'capture-schedules-tick';

const MANAGER_ROLES = new Set(['owner', 'admin', 'super_admin', 'manager']);
const OWNER_ROLES = new Set(['owner', 'admin', 'super_admin']);
const OPEN_STATUSES = ['queued', 'waiting_device', 'running'] as const;
const TICK_BATCH = 20;

const fieldsOf = (s: CaptureSchedule): ScheduleFields => ({
  name: s.name,
  kind: s.kind as ScheduleFields['kind'],
  recipeKey: s.recipeKey,
  datasetKey: s.datasetKey,
  urls: s.urls ?? [],
  maxPages: s.maxPages,
  via: s.via as ScheduleFields['via'],
  every: s.every as ScheduleFields['every'],
  atTime: s.atTime,
  everyHours: s.everyHours,
  active: s.active,
});

export interface SaveScheduleOpts {
  /** The change comes from a person on the web page (only there may via=server be chosen). */
  fromWeb?: boolean;
}

/**
 * Capture schedules (docs/extension/build-plan.md Phase 4): saved recipes replayed daily into data
 * sets. No AI reads pages here; the only AI use is the one repair try when a reader breaks. Rows never
 * become leads on their own (D6): the Morning Brief offers "Add N rows with a phone to leads" through
 * Approve. Nothing runs from the tick while settings.captureSchedules.scheduleOn is off, and the tick
 * itself is a queued job, so it never runs with DISABLE_BACKGROUND_WORKERS=true.
 */
@Injectable()
export class CaptureSchedulesService implements OnModuleInit {
  private readonly logger = new Logger(CaptureSchedulesService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly datasets: CaptureDatasetsService,
    private readonly sources: CaptureSourcesService,
    @Optional() private readonly redis?: RedisService,
    @Optional() @InjectQueue(CAPTURE_SCHEDULES_QUEUE) private readonly queue?: Queue,
    @Optional() @Inject(CAPTURE_SCHEDULE_DEVICE) private readonly device?: CaptureScheduleDevicePort,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async onModuleInit() {
    if (vendorWorkersDisabled() || !this.queue) return;
    await this.queue
      .add(CAPTURE_SCHEDULES_TICK_JOB, {}, { jobId: CAPTURE_SCHEDULES_TICK_JOB, repeat: { every: 5 * 60_000 }, removeOnComplete: true, removeOnFail: 50 })
      .catch((err) => this.logger.warn(`capture schedule tick not scheduled: ${String(err?.message || err)}`));
  }

  private assertManager(role: string) {
    if (!MANAGER_ROLES.has(role)) throw new ForbiddenException('Only an owner, admin or manager can change capture schedules.');
  }

  // ───────────────────────── settings ─────────────────────────

  async getSettings(organizationId: string): Promise<ScheduleSettings> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveScheduleSettings((org?.settings as Record<string, unknown> | null)?.captureSchedules);
  }

  async updateSettings(organizationId: string, role: string, patch: Record<string, unknown>): Promise<ScheduleSettings> {
    if (!OWNER_ROLES.has(role)) throw new ForbiddenException('Only an owner or admin can change the capture schedule settings.');
    const cur = await this.getSettings(organizationId);
    const { next, error } = mergeScheduleSettings(cur, patch ?? {});
    if (!next) throw new BadRequestException(error);
    await this.db
      .update(organizations)
      .set({
        settings: sql`coalesce(${organizations.settings}, '{}'::jsonb) || jsonb_build_object('captureSchedules', ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    // Quiet hours moved: pending next runs follow them.
    if (JSON.stringify(cur.quietHours) !== JSON.stringify(next.quietHours)) await this.replanAll(organizationId, next);
    return next;
  }

  private async replanAll(organizationId: string, settings: ScheduleSettings) {
    const rows = await this.db.select().from(captureSchedules).where(eq(captureSchedules.organizationId, organizationId));
    const now = new Date();
    for (const s of rows) {
      await this.db
        .update(captureSchedules)
        .set({ nextRunAt: s.active ? nextRun(s, now, settings.quietHours) : null })
        .where(eq(captureSchedules.id, s.id));
    }
  }

  // ───────────────────────── schedules ─────────────────────────

  private view(s: CaptureSchedule, recipeLabels: Map<string, string>) {
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      recipeKey: s.recipeKey,
      recipeLabel: s.recipeKey ? recipeLabels.get(s.recipeKey) ?? null : null,
      datasetKey: s.datasetKey,
      urls: s.urls,
      maxPages: s.maxPages,
      via: s.via,
      every: s.every,
      atTime: s.atTime,
      everyHours: s.everyHours,
      active: s.active,
      userId: s.userId,
      nextRunAt: s.nextRunAt,
      lastRunAt: s.lastRunAt,
      lastRunId: s.lastRunId,
      lastStatus: s.lastStatus,
      broken: !!s.brokenAt,
      updatedAt: s.updatedAt,
    };
  }

  async list(organizationId: string) {
    const [rows, labels, settings] = await Promise.all([
      this.db.select().from(captureSchedules).where(eq(captureSchedules.organizationId, organizationId)).orderBy(asc(captureSchedules.name)),
      this.recipeLabels(organizationId),
      this.getSettings(organizationId),
    ]);
    return { settings, items: rows.map((s) => this.view(s, labels)) };
  }

  private async recipeLabels(organizationId: string) {
    const rows = await this.db
      .select({ key: captureSources.key, label: captureSources.label })
      .from(captureSources)
      .where(eq(captureSources.organizationId, organizationId));
    return new Map(rows.map((r) => [r.key, r.label]));
  }

  private async findSchedule(organizationId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException('That schedule was not found.');
    const [row] = await this.db
      .select()
      .from(captureSchedules)
      .where(and(eq(captureSchedules.organizationId, organizationId), eq(captureSchedules.id, id)))
      .limit(1);
    if (!row) throw new NotFoundException('That schedule was not found.');
    return row;
  }

  private async recipe(organizationId: string, key: string): Promise<CaptureRecipe> {
    const [row] = await this.db
      .select()
      .from(captureSources)
      .where(and(eq(captureSources.organizationId, organizationId), eq(captureSources.key, key)))
      .limit(1);
    if (!row) throw new NotFoundException(`The capture site "${key}" was not found.`);
    if (row.status !== 'active') throw new BadRequestException(`The capture site "${key}" is switched off.`);
    const { recipe } = validateRecipe(row.recipe);
    if (!recipe) throw new BadRequestException(`The recipe of "${key}" is not valid any more; save it again.`);
    return recipe;
  }

  /** Creates (no id) or changes a schedule; only the fields sent change. */
  async save(organizationId: string, userId: string, role: string, input: ScheduleInput & { id?: unknown; userId?: unknown }, opts: SaveScheduleOpts = {}) {
    this.assertManager(role);
    const id = typeof input.id === 'string' && input.id ? input.id : null;
    const existing = id ? await this.findSchedule(organizationId, id) : null;
    if (input.via === 'server' && !opts.fromWeb && existing?.via !== 'server') {
      throw new ForbiddenException('Reading pages on the Leadhood server is chosen only on the Web capture page.');
    }
    const recipeKey =
      input.recipeKey !== undefined ? (typeof input.recipeKey === 'string' ? input.recipeKey.trim().toLowerCase() : '') : (existing?.recipeKey ?? '');
    const kind = (input.kind ?? existing?.kind) as string | undefined;
    let hosts: string[] | null = null;
    if (recipeKey && kind !== 'lookup') {
      const recipe = await this.recipe(organizationId, recipeKey);
      if (kind === 'list' && !recipe.list) throw new BadRequestException(`"${recipeKey}" has no list block: a list schedule needs a list recipe.`);
      if (kind === 'detail' && !recipe.detail) throw new BadRequestException(`"${recipeKey}" has no detail block: a detail schedule needs one.`);
      hosts = recipe.hosts;
    }
    const { fields, error } = mergeScheduleFields(existing ? fieldsOf(existing) : null, input, hosts);
    if (!fields) throw new BadRequestException(error);
    if (fields.kind !== 'list' && fields.datasetKey) {
      const [ds] = await this.db
        .select({ id: captureDatasets.id })
        .from(captureDatasets)
        .where(and(eq(captureDatasets.organizationId, organizationId), eq(captureDatasets.key, fields.datasetKey)))
        .limit(1);
      if (!ds) throw new BadRequestException(`The data set "${fields.datasetKey}" was not found.`);
    }
    const runner = typeof input.userId === 'string' && input.userId ? input.userId : (existing?.userId ?? userId);
    const settings = await this.getSettings(organizationId);
    const nextRunAt = fields.active ? nextRun(fields, new Date(), settings.quietHours) : null;
    if (existing) {
      await this.db
        .update(captureSchedules)
        .set({ ...fields, userId: runner, nextRunAt, updatedAt: new Date() })
        .where(eq(captureSchedules.id, existing.id));
      return this.view(await this.findSchedule(organizationId, existing.id), await this.recipeLabels(organizationId));
    }
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(captureSchedules)
      .where(eq(captureSchedules.organizationId, organizationId));
    if (Number(n) >= MAX_SCHEDULES_PER_ORG) throw new BadRequestException(`At most ${MAX_SCHEDULES_PER_ORG} schedules.`);
    const [row] = await this.db
      .insert(captureSchedules)
      .values({ organizationId, userId: runner, ...fields, nextRunAt })
      .returning();
    return this.view(row, await this.recipeLabels(organizationId));
  }

  async setPaused(organizationId: string, role: string, id: string, paused: boolean) {
    this.assertManager(role);
    const s = await this.findSchedule(organizationId, id);
    const settings = await this.getSettings(organizationId);
    await this.db
      .update(captureSchedules)
      .set({ active: !paused, nextRunAt: paused ? null : nextRun(s, new Date(), settings.quietHours), updatedAt: new Date() })
      .where(eq(captureSchedules.id, s.id));
    return this.view(await this.findSchedule(organizationId, id), await this.recipeLabels(organizationId));
  }

  /** Deletes the schedule and its run history. The rows it saved stay in their data sets. */
  async remove(organizationId: string, role: string, id: string) {
    this.assertManager(role);
    const s = await this.findSchedule(organizationId, id);
    const open = await this.db
      .select({ id: captureScheduleRuns.id })
      .from(captureScheduleRuns)
      .where(and(eq(captureScheduleRuns.scheduleId, s.id), inArray(captureScheduleRuns.status, [...OPEN_STATUSES])));
    for (const r of open) await this.device?.cancel?.(r.id).catch(() => undefined);
    await this.db.delete(captureSchedules).where(eq(captureSchedules.id, s.id));
    return { deleted: true, id: s.id };
  }

  async runs(organizationId: string, opts: { scheduleId?: string; limit?: number; days?: number } = {}) {
    const limit = Math.min(Math.max(Number(opts.limit) || 30, 1), 100);
    const days = Math.min(Math.max(Number(opts.days) || 14, 1), 60);
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await this.db
      .select({ run: captureScheduleRuns, name: captureSchedules.name, kind: captureSchedules.kind, recipeKey: captureSchedules.recipeKey })
      .from(captureScheduleRuns)
      .innerJoin(captureSchedules, eq(captureSchedules.id, captureScheduleRuns.scheduleId))
      .where(
        and(
          eq(captureScheduleRuns.organizationId, organizationId),
          sql`${captureScheduleRuns.createdAt} >= ${since.toISOString()}::timestamptz`,
          opts.scheduleId ? eq(captureScheduleRuns.scheduleId, opts.scheduleId) : undefined,
        ),
      )
      .orderBy(desc(captureScheduleRuns.createdAt))
      .limit(limit);
    return {
      items: rows.map(({ run, name, kind, recipeKey }) => ({
        id: run.id,
        scheduleId: run.scheduleId,
        scheduleName: name,
        kind,
        recipeKey,
        trigger: run.trigger,
        via: run.via,
        status: run.status,
        datasetKey: run.datasetKey,
        pages: run.pages,
        rowsRead: run.rowsRead,
        added: run.added,
        alreadySaved: run.alreadySaved,
        detailMerged: run.detailMerged,
        emptyColumns: run.emptyColumns,
        repair: run.repair,
        note: run.note,
        error: run.error,
        createdAt: run.createdAt,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
      })),
    };
  }

  // ───────────────────────── running ─────────────────────────

  /** A person's Run now: works whatever scheduleOn says (like Test), and returns at once. */
  async runNow(organizationId: string, role: string, id: string) {
    this.assertManager(role);
    const s = await this.findSchedule(organizationId, id);
    const [open] = await this.db
      .select({ id: captureScheduleRuns.id })
      .from(captureScheduleRuns)
      .where(and(eq(captureScheduleRuns.scheduleId, s.id), inArray(captureScheduleRuns.status, [...OPEN_STATUSES])))
      .limit(1);
    if (open) throw new BadRequestException('This schedule already has a run waiting or running.');
    const run = await this.createRun(s, 'manual');
    void this.execute(s, run).catch((err) => this.logger.warn(`capture run ${run.id} failed: ${String(err?.message || err)}`));
    return { runId: run.id, status: run.status, via: run.via };
  }

  private async createRun(s: CaptureSchedule, trigger: 'schedule' | 'manual'): Promise<CaptureScheduleRun> {
    const [run] = await this.db
      .insert(captureScheduleRuns)
      .values({
        organizationId: s.organizationId,
        scheduleId: s.id,
        userId: s.userId,
        trigger,
        via: s.via,
        status: 'queued',
        datasetKey: s.datasetKey,
        expiresAt: new Date(Date.now() + RUN_EXPIRY_MS),
      })
      .returning();
    await this.db
      .update(captureSchedules)
      .set({ lastRunAt: new Date(), lastRunId: run.id, lastStatus: 'queued' })
      .where(eq(captureSchedules.id, s.id));
    return run;
  }

  /**
   * The 5-minute tick (queued job; never with DISABLE_BACKGROUND_WORKERS=true): misses runs nobody
   * picked up within 6 h, then starts the due schedules of orgs with scheduleOn. A due time inside
   * the quiet hours moves to their end.
   */
  async tick(now = new Date()): Promise<{ started: number; missed: number; moved: number }> {
    const missed = await this.expireStale(now);
    const due = await this.db
      .select({ s: captureSchedules, settings: organizations.settings })
      .from(captureSchedules)
      .innerJoin(organizations, eq(organizations.id, captureSchedules.organizationId))
      .where(
        and(
          eq(captureSchedules.active, true),
          isNotNull(captureSchedules.nextRunAt),
          lte(captureSchedules.nextRunAt, now),
          sql`(${organizations.settings} -> 'captureSchedules' ->> 'scheduleOn') = 'true'`,
        ),
      )
      .orderBy(asc(captureSchedules.nextRunAt))
      .limit(TICK_BATCH);
    let started = 0;
    let moved = 0;
    for (const { s, settings: raw } of due) {
      const settings = resolveScheduleSettings((raw as Record<string, unknown> | null)?.captureSchedules);
      if (inQuietHours(now, settings.quietHours)) {
        await this.db
          .update(captureSchedules)
          .set({ nextRunAt: afterQuietHours(now, settings.quietHours) })
          .where(eq(captureSchedules.id, s.id));
        moved++;
        continue;
      }
      // Claim: only the tick that moves next_run_at starts the run.
      const claimed = await this.db
        .update(captureSchedules)
        .set({ nextRunAt: nextRun(s, now, settings.quietHours) })
        .where(and(eq(captureSchedules.id, s.id), eq(captureSchedules.nextRunAt, s.nextRunAt as Date)))
        .returning({ id: captureSchedules.id });
      if (!claimed.length) continue;
      const [open] = await this.db
        .select({ id: captureScheduleRuns.id })
        .from(captureScheduleRuns)
        .where(and(eq(captureScheduleRuns.scheduleId, s.id), inArray(captureScheduleRuns.status, [...OPEN_STATUSES])))
        .limit(1);
      if (open) continue;
      const run = await this.createRun(s, 'schedule');
      started++;
      await this.execute(s, run).catch((err) => this.logger.warn(`capture run ${run.id} failed: ${String(err?.message || err)}`));
    }
    return { started, missed, moved };
  }

  /** Queued / waiting runs older than their 6 h expiry become missed (the brief lists them). */
  async expireStale(now = new Date()): Promise<number> {
    const rows = await this.db
      .update(captureScheduleRuns)
      .set({ status: 'missed', finishedAt: now, error: 'The browser was not online within 6 hours.' })
      .where(and(inArray(captureScheduleRuns.status, ['queued', 'waiting_device']), lte(captureScheduleRuns.expiresAt, now)))
      .returning({ id: captureScheduleRuns.id, scheduleId: captureScheduleRuns.scheduleId });
    for (const r of rows) {
      await this.device?.cancel?.(r.id).catch(() => undefined);
      await this.db
        .update(captureSchedules)
        .set({ lastStatus: 'missed' })
        .where(and(eq(captureSchedules.id, r.scheduleId), eq(captureSchedules.lastRunId, r.id)));
    }
    return rows.length;
  }

  private async setRun(run: CaptureScheduleRun, patch: Partial<CaptureScheduleRun>) {
    await this.db.update(captureScheduleRuns).set(patch).where(eq(captureScheduleRuns.id, run.id));
    if (patch.status) {
      await this.db
        .update(captureSchedules)
        .set({ lastStatus: patch.status })
        .where(and(eq(captureSchedules.id, run.scheduleId), eq(captureSchedules.lastRunId, run.id)));
    }
  }

  async execute(s: CaptureSchedule, run: CaptureScheduleRun): Promise<void> {
    if (s.via === 'server') return this.executeOnServer(s, run);
    if (!s.userId) {
      await this.setRun(run, { status: 'failed', finishedAt: new Date(), error: 'Nobody is set to run this schedule in their browser.' });
      return;
    }
    if (!this.device) {
      // WS8 device queue not on this server yet: the run waits and is missed after 6 h.
      await this.setRun(run, { status: 'waiting_device', note: 'device_queue_off' });
      return;
    }
    const pages = s.kind === 'list' ? s.urls.map((url) => ({ url })) : s.kind === 'detail' ? await this.detailPages(s) : [];
    if (s.kind === 'detail' && !pages.length) {
      await this.setRun(run, { status: 'done', startedAt: new Date(), finishedAt: new Date(), note: 'nothing_waiting' });
      return;
    }
    const out = await this.device.dispatch({
      organizationId: s.organizationId,
      userId: s.userId,
      runId: run.id,
      kind: s.kind as 'list' | 'detail' | 'lookup',
      recipeKey: s.recipeKey,
      datasetKey: s.datasetKey as string,
      pages,
      maxPages: s.maxPages,
      expiresAt: run.expiresAt,
    });
    await this.setRun(run, { status: out.state, deviceId: out.deviceId ?? null, commands: out.commands });
  }

  /** Detail pages the data set still waits for, capped by the recipe and the run size. */
  private async detailPages(s: CaptureSchedule, cap = SERVER_DETAIL_PER_RUN): Promise<Array<{ url: string; rowKey: string }>> {
    const [ds] = await this.db
      .select({ id: captureDatasets.id })
      .from(captureDatasets)
      .where(and(eq(captureDatasets.organizationId, s.organizationId), eq(captureDatasets.key, s.datasetKey as string)))
      .limit(1);
    if (!ds) return [];
    const rows = await this.db
      .select({ rowKey: captureDatasetRows.rowKey, url: captureDatasetRows.detailUrl })
      .from(captureDatasetRows)
      .where(and(eq(captureDatasetRows.datasetId, ds.id), isNull(captureDatasetRows.detailAt), isNotNull(captureDatasetRows.detailUrl)))
      .orderBy(asc(captureDatasetRows.seq))
      .limit(Math.min(cap, s.maxPages * 10));
    return rows.map((r) => ({ rowKey: r.rowKey, url: r.url as string }));
  }

  /** Counts pages against the per-site daily cap. Returns how many of `want` may be read now. */
  private async takePages(organizationId: string, site: string, want: number, cap: number): Promise<number> {
    if (!this.redis || want <= 0) return want;
    const key = `capture:sched:pages:${organizationId}:${site}:${istParts(new Date()).day}`;
    try {
      const client = this.redis.getClient();
      const used = await client.incrby(key, want);
      if (used === want) await client.expire(key, 2 * 86_400);
      const over = Math.max(0, used - cap);
      if (over) await client.decrby(key, Math.min(over, want));
      return Math.max(0, want - over);
    } catch {
      return want;
    }
  }

  private async fetchHtml(url: string): Promise<{ html: string; finalUrl: string }> {
    if (!checkableUrl(url)) throw new Error('not a public page');
    const res = await safeFetch(url, 15_000);
    if (!res.body || res.status >= 400) throw new Error(`the page did not load (${res.status || 'no answer'})`);
    return { html: res.body as string, finalUrl: res.finalUrl };
  }

  /** A public page Leadhood reads itself with the saved recipe (no AI): list pages or detail pages. */
  private async executeOnServer(s: CaptureSchedule, run: CaptureScheduleRun): Promise<void> {
    await this.setRun(run, { status: 'running', startedAt: new Date() });
    const settings = await this.getSettings(s.organizationId);
    let recipe: CaptureRecipe;
    try {
      recipe = await this.recipe(s.organizationId, s.recipeKey as string);
    } catch (err) {
      await this.setRun(run, { status: 'failed', finishedAt: new Date(), error: (err as Error).message });
      return;
    }
    if (s.kind === 'detail') return this.serverDetail(s, run, recipe, settings);
    if (s.kind !== 'list' || !recipe.list) {
      await this.setRun(run, { status: 'failed', finishedAt: new Date(), error: 'This kind runs only in the browser.' });
      return;
    }
    const list = recipe.list;
    const columns = list.columns.map((c) => c.name);
    const totals = { pages: 0, rowsRead: 0, added: 0, alreadySaved: 0 };
    const firstPageRows: number[] = [];
    let empty: Set<string> | null = null;
    let capped = false;
    const errors: string[] = [];
    for (const start of s.urls) {
      const site = siteOfUrl(start) ?? 'unknown';
      let url: string | null = start;
      for (let page = 0; url && page < s.maxPages; page++) {
        if ((await this.takePages(s.organizationId, site, 1, settings.pagesPerSitePerDay)) < 1) {
          capped = true;
          break;
        }
        let read: ReturnType<typeof applyListRecipe>;
        let html: string;
        let finalUrl: string;
        try {
          ({ html, finalUrl } = await this.fetchHtml(url));
          read = applyListRecipe(html, finalUrl, list);
        } catch (err) {
          errors.push(`${url.slice(0, 120)}: ${(err as Error).message}`);
          if (page === 0) firstPageRows.push(0);
          break;
        }
        totals.pages++;
        if (page === 0) firstPageRows.push(read.rows.length);
        const prev: Set<string> | null = empty;
        empty = prev ? new Set([...prev].filter((c: string) => read.emptyColumns.includes(c))) : new Set<string>(read.emptyColumns);
        if (read.rows.length) {
          totals.rowsRead += read.rows.length;
          const detailUrls = recipe.detail
            ? (() => {
                const links = detailLinksFromRows(read.rows, list, recipe.detail!, finalUrl, html);
                const byRow = new Map(links.map((l) => [l.rowIndex, l.url]));
                return read.rows.map((_, i) => byRow.get(i) ?? null);
              })()
            : undefined;
          for (let i = 0; i < read.rows.length; i += MAX_ROWS_PER_SAVE) {
            const saved = await this.datasets.saveRows(s.organizationId, s.userId, {
              key: s.datasetKey as string,
              label: recipe.label,
              site: recipe.key,
              url: finalUrl,
              keyColumns: datasetKeyColumns(recipe),
              rows: read.rows.slice(i, i + MAX_ROWS_PER_SAVE),
              detailUrls: detailUrls?.slice(i, i + MAX_ROWS_PER_SAVE),
            });
            totals.added += saved.added;
            totals.alreadySaved += saved.alreadySaved;
          }
        }
        // A server fetch follows only the recipe's own next link (an address). Page numbers found by
        // detectPager (postback links) need a browser: those lists run through the extension.
        url = read.hasNext && list.next ? nextHref(html, finalUrl, list.next) : null;
      }
      if (capped) break;
    }
    await this.finish(s, run, recipe, {
      ...totals,
      firstPageRows,
      emptyColumns: [...(empty ?? new Set<string>())],
      columns,
      keyColumns: list.keyColumns ?? [],
      note: capped ? 'site_page_cap' : null,
      error: errors.length && !totals.pages ? errors.join('; ').slice(0, 1000) : null,
      sampleUrl: s.urls[0],
    });
  }

  private async serverDetail(s: CaptureSchedule, run: CaptureScheduleRun, recipe: CaptureRecipe, settings: ScheduleSettings) {
    if (!recipe.detail) {
      await this.setRun(run, { status: 'failed', finishedAt: new Date(), error: 'The recipe has no detail block.' });
      return;
    }
    const pages = await this.detailPages(s);
    if (!pages.length) {
      await this.setRun(run, { status: 'done', finishedAt: new Date(), note: 'nothing_waiting' });
      return;
    }
    const site = siteOfUrl(pages[0].url) ?? 'unknown';
    const allowed = await this.takePages(s.organizationId, site, pages.length, settings.pagesPerSitePerDay);
    const items: Array<{ rowKey: string; url: string; values?: Record<string, string>; error?: string }> = [];
    let challenge = false;
    for (const p of pages.slice(0, allowed)) {
      try {
        const { html, finalUrl } = await this.fetchHtml(p.url);
        const d = applyDetailRecipe(html, finalUrl, recipe.detail);
        if (d.challenge) {
          challenge = true;
          break;
        }
        items.push({ rowKey: p.rowKey, url: finalUrl, values: d.values });
      } catch (err) {
        items.push({ rowKey: p.rowKey, url: p.url, error: (err as Error).message.slice(0, 120) });
      }
    }
    let merged = 0;
    for (let i = 0; i < items.length; i += MAX_DETAIL_PER_SAVE) {
      const r = await this.datasets.saveDetail(s.organizationId, { key: s.datasetKey as string, items: items.slice(i, i + MAX_DETAIL_PER_SAVE) });
      merged += r.merged;
    }
    const empty = recipe.detail.columns.map((c) => c.name).filter((c) => !items.some((it) => it.values?.[c]));
    await this.finish(s, run, recipe, {
      pages: items.length,
      rowsRead: items.length,
      added: 0,
      alreadySaved: 0,
      detailMerged: merged,
      firstPageRows: [items.filter((it) => it.values && Object.keys(it.values).length).length],
      emptyColumns: empty,
      columns: recipe.detail.columns.map((c) => c.name),
      keyColumns: [],
      challenge,
      note: challenge ? 'challenge' : allowed < pages.length ? 'site_page_cap' : null,
      sampleUrl: pages[0].url,
    });
  }

  /**
   * Ends a run: the row-count and column check marks a broken reader (v2 plan "Stuck and broken"),
   * which gets one repair proposal per break (never saved; the brief says "<site> reader needs fixing").
   */
  private async finish(
    s: CaptureSchedule,
    run: CaptureScheduleRun,
    recipe: CaptureRecipe,
    r: {
      pages: number;
      rowsRead: number;
      added: number;
      alreadySaved: number;
      detailMerged?: number;
      firstPageRows: number[];
      emptyColumns: string[];
      columns: string[];
      keyColumns: string[];
      challenge?: boolean;
      note?: string | null;
      error?: string | null;
      sampleUrl?: string;
    },
  ) {
    const capped = r.note === 'site_page_cap' && !r.pages;
    const broken = !r.error && !capped ? brokenReason(r) : null;
    let repair: Record<string, unknown> | null = null;
    if (broken && !s.brokenAt && r.sampleUrl) repair = await this.tryRepair(s, recipe, r.sampleUrl, r.columns);
    const status = r.error ? 'failed' : broken ? 'broken' : capped ? 'skipped' : 'done';
    await this.setRun(run, {
      status,
      finishedAt: new Date(),
      pages: r.pages,
      rowsRead: r.rowsRead,
      added: r.added,
      alreadySaved: r.alreadySaved,
      detailMerged: r.detailMerged ?? 0,
      firstPageRows: r.firstPageRows,
      emptyColumns: r.emptyColumns,
      note: broken ?? r.note ?? null,
      error: r.error ?? null,
      ...(repair ? { repair } : {}),
    });
    await this.db
      .update(captureSchedules)
      .set({ brokenAt: broken ? (s.brokenAt ?? new Date()) : status === 'done' ? null : s.brokenAt })
      .where(eq(captureSchedules.id, s.id));
  }

  /** The one repair try per break: the AI proposes a fixed recipe from the live page; nothing is saved. */
  private async tryRepair(s: CaptureSchedule, recipe: CaptureRecipe, url: string, columns: string[]): Promise<Record<string, unknown>> {
    try {
      if (recipe.list || recipe.detail) {
        const want = recipe.list ? 'list' : 'detail';
        const out = (await this.sources.propose(s.organizationId, null, 'owner', {
          want,
          url,
          fields: columns,
          ...(want === 'detail' ? { listRecipeKey: recipe.key } : {}),
        })) as Record<string, unknown>;
        const still = Array.isArray(out.stillFailing) ? (out.stillFailing as string[]) : [];
        const errors = Array.isArray(out.errors) ? (out.errors as string[]) : [];
        return { tried: true, fixed: !still.length && !errors.length, stillMissing: still.slice(0, 20), at: new Date().toISOString() };
      }
      const out = (await this.sources.proposeRepair(s.organizationId, 'owner', { key: recipe.key, url })) as Record<string, unknown>;
      const still = Array.isArray(out.stillMissing) ? (out.stillMissing as string[]) : [];
      return { tried: true, fixed: !still.length, stillMissing: still.slice(0, 20), at: new Date().toISOString() };
    } catch (err) {
      return { tried: true, fixed: false, error: String((err as Error)?.message || err).slice(0, 200), at: new Date().toISOString() };
    }
  }

  /**
   * One command's result from the person's Chrome (wired by the WS8 device adapter). Rows are saved
   * like a server run's; the run ends when its last command answered.
   */
  async saveDeviceResult(organizationId: string, result: ScheduleDeviceResult): Promise<{ saved: boolean; finished: boolean }> {
    const [run] = await this.db
      .select()
      .from(captureScheduleRuns)
      .where(
        and(
          eq(captureScheduleRuns.organizationId, organizationId),
          inArray(captureScheduleRuns.status, [...OPEN_STATUSES]),
          sql`${captureScheduleRuns.commands} @> ${JSON.stringify([result.idemKey])}::jsonb`,
        ),
      )
      .limit(1);
    if (!run) return { saved: false, finished: false };
    const s = await this.findSchedule(organizationId, run.scheduleId);
    const recipe = s.recipeKey ? await this.recipe(organizationId, s.recipeKey).catch(() => null) : null;
    let added = 0;
    let already = 0;
    let merged = 0;
    if (result.ok && s.datasetKey) {
      const rows = Array.isArray(result.rows) ? result.rows : [];
      for (let i = 0; i < rows.length; i += MAX_ROWS_PER_SAVE) {
        const saved = await this.datasets.saveRows(organizationId, s.userId, {
          key: s.datasetKey,
          label: recipe?.label,
          site: recipe?.key,
          keyColumns: recipe ? datasetKeyColumns(recipe) : undefined,
          rows: rows.slice(i, i + MAX_ROWS_PER_SAVE),
          detailUrls: result.detailUrls?.slice(i, i + MAX_ROWS_PER_SAVE),
        });
        added += saved.added;
        already += saved.alreadySaved;
      }
      const detail = Array.isArray(result.detail) ? result.detail : [];
      for (let i = 0; i < detail.length; i += MAX_DETAIL_PER_SAVE) {
        merged += (await this.datasets.saveDetail(organizationId, { key: s.datasetKey, items: detail.slice(i, i + MAX_DETAIL_PER_SAVE) })).merged;
      }
    }
    const left = (run.commands ?? []).filter((k) => k !== result.idemKey);
    const first = run.firstPageRows ?? [];
    const firstPageRows = result.ok && typeof result.firstPageRows === 'number' ? [...first, result.firstPageRows] : result.ok ? first : [...first, 0];
    const empties = result.emptyColumns ?? [];
    const emptyColumns = first.length ? (run.emptyColumns ?? []).filter((c) => empties.includes(c)) : empties;
    const patch: Partial<CaptureScheduleRun> = {
      status: 'running',
      startedAt: run.startedAt ?? new Date(),
      commands: left,
      pages: run.pages + (result.pages ?? 0),
      rowsRead: run.rowsRead + (result.rows?.length ?? result.detail?.length ?? 0),
      added: run.added + added,
      alreadySaved: run.alreadySaved + already,
      detailMerged: run.detailMerged + merged,
      firstPageRows,
      emptyColumns,
      ...(result.ok ? {} : { error: String(result.error || 'failed').slice(0, 500) }),
    };
    await this.setRun(run, patch);
    if (left.length) return { saved: true, finished: false };
    const merged2 = { ...run, ...patch } as CaptureScheduleRun;
    const list = recipe?.list;
    await this.finish(s, merged2, recipe ?? ({ key: s.recipeKey ?? '', label: s.name, hosts: [] } as unknown as CaptureRecipe), {
      pages: merged2.pages,
      rowsRead: merged2.rowsRead,
      added: merged2.added,
      alreadySaved: merged2.alreadySaved,
      detailMerged: merged2.detailMerged,
      firstPageRows,
      emptyColumns,
      columns: s.kind === 'list' ? (list?.columns.map((c) => c.name) ?? []) : (recipe?.detail?.columns.map((c) => c.name) ?? []),
      keyColumns: s.kind === 'list' ? (list?.keyColumns ?? []) : [],
      challenge: result.challenge,
      note: result.challenge ? 'challenge' : null,
      error: !merged2.pages && merged2.error ? merged2.error : null,
      sampleUrl: s.urls[0],
    });
    return { saved: true, finished: true };
  }
}

/** The next page's address from the recipe's next control (a link's href), or null. */
export function nextHref(html: string, baseUrl: string, selector: string): string | null {
  try {
    const $ = cheerio.load(html);
    const el = $(selector).first();
    const href = el.attr('href') ?? el.find('a[href]').first().attr('href');
    if (!href || href.startsWith('javascript:') || href === '#') return null;
    const u = new URL(href, baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.toString() === new URL(baseUrl).toString() ? null : u.toString();
  } catch {
    return null;
  }
}
