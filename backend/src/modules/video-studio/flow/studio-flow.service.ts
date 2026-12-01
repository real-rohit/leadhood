import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { studioFlowJobs, studioProjects } from '../../../core/database/schema/video_studio.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import { makeClipTempDir } from '../providers/video-provider.http.js';
import type { StudioFlowSettings } from '../studio.types.js';
import { STUDIO_FLOW_DEVICE, type StudioFlowDevice, type StudioFlowDevicePort } from './studio-flow-device.port.js';
import {
  appendLog,
  batchCard,
  capRoom,
  cleanErrorCode,
  cleanProgress,
  cleanPrompt,
  flowAspect,
  flowExtensionOk,
  flowModeFor,
  flowSeconds,
  flowSettingsOf,
  FLOW_COUNTED_STATUSES,
  FLOW_ERROR_TEXT,
  FLOW_JOB_TTL_MS,
  FLOW_LEASE_MS,
  FLOW_MAX_RESULT_BYTES,
  FLOW_MIN_EXT_VERSION,
  FLOW_OPEN_STATUSES,
  indiaDayStart,
  refsForMode,
  refsOf,
  studioFlowUsable,
  webJobView,
  type FlowErrorCode,
  type FlowJobKind,
  type FlowMode,
  type FlowRef,
} from './studio-flow.util.js';

export type StudioFlowJobRow = typeof studioFlowJobs.$inferSelect;

/** Who calls from Chrome (DeviceAuthGuard's context). */
export interface FlowDeviceCaller {
  organizationId: string;
  userId: string;
  deviceId: string;
  extVersion: string;
}

export interface FlowEnqueueInput {
  /** The member whose Chrome makes it. */
  userId: string;
  projectId?: string | null;
  assetId?: string | null;
  kind?: FlowJobKind;
  mode?: FlowMode | null;
  model: string;
  aspect?: string | null;
  seconds?: number | null;
  prompt: string;
  refs?: FlowRef[];
}

/** A batch made within this time for the same person and video joins the open confirm card. */
const BATCH_JOIN_MS = 15 * 60_000;
const VIDEO_MIME: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
const IMAGE_MIME: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

/** A refusal the extension shows as a card (code = an i18n key on the panel). */
export class FlowOffError extends ForbiddenException {
  constructor(readonly code: 'flow_off' | 'version_too_old' | 'no_device', message: string) {
    super({ error: 'flow_off', code, message });
  }
}

/**
 * Google Flow jobs for Video Studio (provider `flow`). The B-roll (FlowVideoProvider) and the
 * MCP / web add jobs; the member's Chrome (Leadhood Capture, signed /api/device/flow/* routes)
 * shows each batch as a confirm card, then pulls one job at a time, reports every step and
 * uploads the file. When a job ends, the B-roll clip it belongs to is finished at once
 * (StudioBrollService.poll), so a clip that waited hours for its OK still lands on the timeline.
 */
@Injectable()
export class StudioFlowService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StudioFlowService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticks = 0;

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly moduleRef: ModuleRef,
    @Optional() @Inject(STUDIO_FLOW_DEVICE) private readonly devices?: StudioFlowDevicePort,
  ) {}

  private get db() {
    return this.database.db;
  }

  /**
   * Every 10 minutes: unconfirmed / quiet jobs end (their B-roll slot gets its product photo);
   * once a day jobs older than 90 days go. Off with DISABLE_BACKGROUND_WORKERS and in tests.
   */
  onModuleInit(): void {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.ticks += 1;
      void this.expireAll().catch((err) => this.logger.warn(`Flow expiry failed: ${String(err)}`));
      if (this.ticks % 144 === 0) void this.prune().catch(() => 0);
    }, 10 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ================================================================ switches

  async orgSettings(organizationId: string): Promise<Record<string, unknown>> {
    try {
      return await orgSettingsCached(this.db, organizationId);
    } catch {
      return {};
    }
  }

  async usable(organizationId: string): Promise<{ usable: boolean; settings: StudioFlowSettings }> {
    const raw = await this.orgSettings(organizationId);
    return { usable: studioFlowUsable(raw), settings: flowSettingsOf(raw) };
  }

  /** The member's Chrome that can run Flow jobs (paired, 1.10.0+), or null. */
  async deviceFor(organizationId: string, userId: string | null | undefined): Promise<StudioFlowDevice | null> {
    if (!userId || !this.devices) return null;
    const d = await this.devices.deviceFor(organizationId, userId).catch(() => null);
    return d && flowExtensionOk(d.extVersion) ? d : null;
  }

  /** Flow can take a job for this member now (switches on and a Chrome paired). */
  async availableFor(organizationId: string, userId: string | null | undefined, opts: { online?: boolean } = {}) {
    const { usable } = await this.usable(organizationId);
    if (!usable) return false;
    const d = await this.deviceFor(organizationId, userId);
    return !!d && (!opts.online || d.online);
  }

  // ================================================================ add jobs

  /**
   * Adds one job waiting for the person's OK in Chrome. Jobs for the same person and video made
   * within 15 minutes share a batch (one confirm card for the whole AI edit).
   */
  async enqueue(organizationId: string, input: FlowEnqueueInput): Promise<StudioFlowJobRow> {
    const { usable } = await this.usable(organizationId);
    if (!usable) throw new FlowOffError('flow_off', 'Google Flow is turned off for this organization (Studio settings).');
    const device = await this.deviceFor(organizationId, input.userId);
    if (!device) {
      throw new FlowOffError(
        'no_device',
        `Connect this browser in the Leadhood Capture extension (${FLOW_MIN_EXT_VERSION} or newer) to make clips in Google Flow.`,
      );
    }
    const prompt = cleanPrompt(input.prompt);
    if (!prompt) throw new BadRequestException('A prompt is needed for Google Flow.');
    const kind: FlowJobKind = input.kind === 'image' ? 'image' : 'video';
    const mode = flowModeFor({ kind, refs: input.refs, wanted: input.mode ?? null });
    const refs = refsForMode(mode, input.refs ?? []);
    const projectId = isUuid(input.projectId) ? input.projectId : null;
    const now = new Date();

    const [open] = await this.db
      .select({ batchId: studioFlowJobs.batchId })
      .from(studioFlowJobs)
      .where(
        and(
          eq(studioFlowJobs.organizationId, organizationId),
          eq(studioFlowJobs.userId, input.userId),
          eq(studioFlowJobs.status, 'awaiting_confirm'),
          projectId ? eq(studioFlowJobs.projectId, projectId) : sql`${studioFlowJobs.projectId} IS NULL`,
          gte(studioFlowJobs.createdAt, new Date(now.getTime() - BATCH_JOIN_MS)),
        ),
      )
      .orderBy(desc(studioFlowJobs.createdAt))
      .limit(1);

    const [row] = await this.db
      .insert(studioFlowJobs)
      .values({
        organizationId,
        userId: input.userId,
        deviceId: device.id,
        projectId,
        assetId: isUuid(input.assetId) ? input.assetId : null,
        batchId: open?.batchId ?? randomUUID(),
        kind,
        mode,
        model: String(input.model || '').slice(0, 60),
        aspect: flowAspect(input.aspect),
        seconds: kind === 'image' ? 0 : flowSeconds(input.seconds),
        prompt,
        refs,
        status: 'awaiting_confirm',
        log: appendLog([], { step: 'queued', text: `Waiting for your OK in Chrome (${device.name}).` }, now),
        expiresAt: new Date(now.getTime() + FLOW_JOB_TTL_MS),
      })
      .returning();
    await this.devices?.nudge(device.id);
    this.logger.log(`Flow job ${row.id} (${kind}/${mode}) for user ${input.userId} on device ${device.id}`);
    return row;
  }

  async get(organizationId: string, jobId: string): Promise<StudioFlowJobRow | null> {
    if (!isUuid(jobId)) return null;
    const [row] = await this.db
      .select()
      .from(studioFlowJobs)
      .where(and(eq(studioFlowJobs.id, jobId), eq(studioFlowJobs.organizationId, organizationId)))
      .limit(1);
    return row ?? null;
  }

  /** Stops an open job (web, MCP, a replaced B-roll slot). Only its owner or an owner / admin. */
  async cancel(
    organizationId: string,
    jobId: string,
    by: { userId: string; admin: boolean; reason?: string },
  ): Promise<StudioFlowJobRow> {
    const job = await this.get(organizationId, jobId);
    if (!job) throw new NotFoundException('Flow job not found.');
    if (job.userId !== by.userId && !by.admin) throw new ForbiddenException('Only the person whose Chrome makes it, or an owner / admin, can stop it.');
    if (!(FLOW_OPEN_STATUSES as readonly string[]).includes(job.status)) return job;
    const row = await this.end(job, 'cancelled', 'stopped', by.reason || 'Stopped from Leadhood.');
    if (job.deviceId) await this.devices?.nudge(job.deviceId);
    return row ?? job;
  }

  // ================================================================ status (web, MCP)

  async status(organizationId: string, userId: string) {
    await this.expireDue(organizationId);
    const { usable, settings } = await this.usable(organizationId);
    const device = this.devices ? await this.devices.deviceFor(organizationId, userId).catch(() => null) : null;
    const usedToday = await this.usedToday(organizationId, userId);
    const jobs = await this.db
      .select()
      .from(studioFlowJobs)
      .where(and(eq(studioFlowJobs.organizationId, organizationId), eq(studioFlowJobs.userId, userId)))
      .orderBy(desc(studioFlowJobs.createdAt))
      .limit(30);
    return {
      usable,
      settings,
      minExtVersion: FLOW_MIN_EXT_VERSION,
      device: device
        ? {
            id: device.id,
            name: device.name,
            online: device.online,
            extVersion: device.extVersion,
            extensionOk: flowExtensionOk(device.extVersion),
            lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
          }
        : null,
      usedToday,
      dailyCap: settings.dailyCap,
      leftToday: Math.max(0, settings.dailyCap - usedToday),
      waitingForOk: jobs.filter((j) => j.status === 'awaiting_confirm').length,
      running: jobs.filter((j) => j.status === 'running' || j.status === 'queued').length,
      jobs: jobs.map(webJobView),
      notice:
        'Google Flow runs in your own Chrome with your own Google account and Google AI plan credits. Leadhood never sees or stores your Google password. Google may change Flow or limit automated use at any time.',
    };
  }

  async listJobs(organizationId: string, opts: { userId?: string | null; limit?: number; status?: string | null } = {}) {
    const rows = await this.db
      .select()
      .from(studioFlowJobs)
      .where(
        and(
          eq(studioFlowJobs.organizationId, organizationId),
          ...(opts.userId ? [eq(studioFlowJobs.userId, opts.userId)] : []),
          ...(opts.status ? [eq(studioFlowJobs.status, opts.status)] : []),
        ),
      )
      .orderBy(desc(studioFlowJobs.createdAt))
      .limit(Math.max(1, Math.min(100, Math.round(opts.limit ?? 30))));
    return rows.map(webJobView);
  }

  // ================================================================ Chrome side

  /**
   * What the panel needs: batches waiting for the OK, and the next job to make (leased to this
   * device; at most one job runs per device). A job already running here comes back again
   * (the worker restarted), with its attempt counted once more.
   */
  async pull(caller: FlowDeviceCaller) {
    this.assertExtension(caller);
    await this.expireDue(caller.organizationId);
    const { usable, settings } = await this.usable(caller.organizationId);
    const usedToday = await this.usedToday(caller.organizationId, caller.userId);
    const base = {
      usable,
      dailyCap: settings.dailyCap,
      usedToday,
      thumbnails: settings.thumbnails,
      notice: FLOW_NOTICE,
    };
    if (!usable) return { ...base, batches: [], job: null };

    const waiting = await this.db
      .select()
      .from(studioFlowJobs)
      .where(
        and(
          eq(studioFlowJobs.organizationId, caller.organizationId),
          eq(studioFlowJobs.userId, caller.userId),
          eq(studioFlowJobs.status, 'awaiting_confirm'),
        ),
      )
      .orderBy(asc(studioFlowJobs.createdAt))
      .limit(60);
    const byBatch = new Map<string, StudioFlowJobRow[]>();
    for (const j of waiting) byBatch.set(j.batchId, [...(byBatch.get(j.batchId) ?? []), j]);
    const titles = await this.projectTitles([...new Set(waiting.map((j) => j.projectId).filter(isUuid))]);
    const batches = [...byBatch.values()].map((jobs) => batchCard(jobs, titles));

    const job = await this.leaseNext(caller);
    return { ...base, batches, job: job ? this.deviceJob(job) : null };
  }

  /** The person said yes in Chrome: the batch is queued, as far as today's cap allows. */
  async confirm(caller: FlowDeviceCaller, batchId: string) {
    this.assertExtension(caller);
    const jobs = await this.batchJobs(caller, batchId, ['awaiting_confirm']);
    if (!jobs.length) return { queued: 0, overCap: 0 };
    const { settings } = await this.usable(caller.organizationId);
    const room = capRoom(settings.dailyCap, await this.usedToday(caller.organizationId, caller.userId), jobs.length);
    const now = new Date();
    let queued = 0;
    for (const [i, j] of jobs.entries()) {
      if (i < room) {
        const [r] = await this.db
          .update(studioFlowJobs)
          .set({
            status: 'queued',
            deviceId: caller.deviceId,
            confirmedAt: now,
            // Confirmed work gets a fresh life: it runs one by one after this.
            expiresAt: new Date(now.getTime() + FLOW_JOB_TTL_MS),
            log: appendLog(j.log, { step: 'confirm', text: 'You said yes in Chrome.' }, now),
            updatedAt: now,
          })
          .where(and(eq(studioFlowJobs.id, j.id), eq(studioFlowJobs.status, 'awaiting_confirm')))
          .returning({ id: studioFlowJobs.id });
        if (r) queued += 1;
      } else {
        await this.end(j, 'failed', 'daily_cap');
      }
    }
    return { queued, overCap: jobs.length - room };
  }

  async decline(caller: FlowDeviceCaller, batchId: string) {
    this.assertExtension(caller);
    const jobs = await this.batchJobs(caller, batchId, ['awaiting_confirm', 'queued']);
    for (const j of jobs) await this.end(j, 'declined', 'declined');
    return { declined: jobs.length };
  }

  /** One step of the running job: a log line, and the lease is kept alive. */
  async progress(caller: FlowDeviceCaller, jobId: string, body: unknown) {
    const job = await this.runningJob(caller, jobId);
    const line = cleanProgress(body);
    if (!line) return { ok: true };
    const now = new Date();
    await this.db
      .update(studioFlowJobs)
      .set({
        step: line.step,
        log: appendLog(job.log, line, now),
        leaseUntil: new Date(now.getTime() + FLOW_LEASE_MS),
        updatedAt: now,
      })
      .where(and(eq(studioFlowJobs.id, job.id), eq(studioFlowJobs.status, 'running')));
    return { ok: true };
  }

  /** A reference photo of the running job, as bytes (the extension never needs a storage link). */
  async refFile(caller: FlowDeviceCaller, jobId: string, index: number): Promise<{ buffer: Buffer; mime: string }> {
    const job = await this.runningJob(caller, jobId);
    const ref = refsOf(job)[index];
    if (!ref) throw new NotFoundException('No such reference photo.');
    const obj = await this.storage.readObject(ref.key);
    if (!obj) throw new NotFoundException('The reference photo is missing.');
    const buffer = obj.buffer ?? (obj.path ? await fsp.readFile(obj.path) : null);
    if (!buffer?.length) throw new NotFoundException('The reference photo is missing.');
    return { buffer, mime: obj.mimeType || 'image/jpeg' };
  }

  /** The finished file of the running job (part main = clip / picture, thumbnail = a Nano Banana still). */
  async upload(caller: FlowDeviceCaller, jobId: string, body: unknown, mimeType: string, part: string) {
    const job = await this.runningJob(caller, jobId);
    if (!Buffer.isBuffer(body) || !body.length) throw new BadRequestException('Send the file as raw bytes.');
    if (body.length > FLOW_MAX_RESULT_BYTES) throw new BadRequestException('The file is too big.');
    const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
    const thumb = part === 'thumbnail';
    const table = thumb || job.kind === 'image' ? IMAGE_MIME : VIDEO_MIME;
    const ext = table[mime];
    if (!ext) throw new BadRequestException(`A ${thumb || job.kind === 'image' ? 'picture' : 'video'} file is needed, not ${mime || 'this file'}.`);
    if (!thumb && job.kind === 'video' && !looksLikeVideo(body)) throw new BadRequestException('This file is not a video.');
    const key = this.storage.buildObjectKey('studio', caller.organizationId, 'flow', `${job.id}${thumb ? '-thumb' : ''}.${ext}`);
    await this.storage.uploadBuffer(key, body, mime);
    const now = new Date();
    await this.db
      .update(studioFlowJobs)
      .set({
        ...(thumb ? { thumbKey: key } : { resultKey: key, resultMime: mime, resultBytes: body.length }),
        log: appendLog(job.log, { step: thumb ? 'thumbnail' : 'upload', text: `Sent to Leadhood (${Math.round(body.length / 1024)} KB).` }, now),
        leaseUntil: new Date(now.getTime() + FLOW_LEASE_MS),
        updatedAt: now,
      })
      .where(eq(studioFlowJobs.id, job.id));
    return { ok: true, key: thumb ? null : key };
  }

  /** The extension is done with the job: ok (the file was uploaded) or a failure code. */
  async finish(caller: FlowDeviceCaller, jobId: string, body: { ok?: unknown; code?: unknown; message?: unknown }) {
    const job = await this.runningJob(caller, jobId);
    if (body?.ok === true) {
      if (!job.resultKey) throw new BadRequestException('Upload the file before you finish the job.');
      await this.end(job, 'done', null, 'Ready in the Studio.');
    } else {
      const code = cleanErrorCode(body?.code);
      const message = String(body?.message ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
      await this.end(job, 'failed', code, message || undefined);
    }
    return { ok: true };
  }

  // ================================================================ the clip (provider poll)

  /** The finished clip of a job as a temp file the B-roll uploads (the provider's poll). */
  async resultToTempFile(job: StudioFlowJobRow): Promise<string> {
    if (!job.resultKey) throw new Error('This Flow job has no file.');
    const dir = await makeClipTempDir();
    const file = path.join(dir, `clip.${VIDEO_MIME[job.resultMime || ''] || 'mp4'}`);
    const ok = await this.storage.downloadToFile(job.resultKey, file);
    if (!ok) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw new Error('The Flow clip could not be read from storage.');
    }
    return file;
  }

  // ================================================================ upkeep

  /** Expires jobs nobody confirmed / ran in time and fails runs whose Chrome went quiet. */
  async expireDue(organizationId?: string, now = new Date()): Promise<number> {
    const scope = organizationId ? [eq(studioFlowJobs.organizationId, organizationId)] : [];
    const stale = await this.db
      .select()
      .from(studioFlowJobs)
      .where(
        and(
          ...scope,
          sql`(
            (${studioFlowJobs.status} IN ('awaiting_confirm', 'queued') AND ${studioFlowJobs.expiresAt} < ${now.toISOString()}::timestamptz)
            OR (${studioFlowJobs.status} = 'running' AND ${studioFlowJobs.leaseUntil} < ${now.toISOString()}::timestamptz)
          )`,
        ),
      )
      .limit(200);
    for (const j of stale) {
      await this.end(j, j.status === 'running' ? 'failed' : 'expired', j.status === 'running' ? 'timeout' : 'expired');
    }
    return stale.length;
  }

  // ================================================================ helpers

  private assertExtension(caller: FlowDeviceCaller) {
    if (!flowExtensionOk(caller.extVersion)) {
      throw new FlowOffError('version_too_old', `Update the Leadhood Capture extension to ${FLOW_MIN_EXT_VERSION} or newer to use Google Flow.`);
    }
  }

  private async usedToday(organizationId: string, userId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(studioFlowJobs)
      .where(
        and(
          eq(studioFlowJobs.organizationId, organizationId),
          eq(studioFlowJobs.userId, userId),
          inArray(studioFlowJobs.status, [...FLOW_COUNTED_STATUSES]),
          gte(studioFlowJobs.confirmedAt, indiaDayStart()),
        ),
      );
    return Number(r?.n ?? 0);
  }

  private async batchJobs(caller: FlowDeviceCaller, batchId: string, statuses: string[]) {
    if (!isUuid(batchId)) throw new BadRequestException('Unknown batch.');
    return this.db
      .select()
      .from(studioFlowJobs)
      .where(
        and(
          eq(studioFlowJobs.organizationId, caller.organizationId),
          eq(studioFlowJobs.userId, caller.userId),
          eq(studioFlowJobs.batchId, batchId),
          inArray(studioFlowJobs.status, statuses),
        ),
      )
      .orderBy(asc(studioFlowJobs.createdAt));
  }

  /** The job running on this device (any other job id is refused). */
  private async runningJob(caller: FlowDeviceCaller, jobId: string): Promise<StudioFlowJobRow> {
    this.assertExtension(caller);
    const job = isUuid(jobId) ? await this.get(caller.organizationId, jobId) : null;
    if (!job || job.userId !== caller.userId) throw new NotFoundException('Flow job not found.');
    if (job.status !== 'running' || job.deviceId !== caller.deviceId) {
      throw new HttpException({ error: 'flow_job_closed', status: job.status, message: 'This Flow job is not running on this Chrome any more.' }, 409);
    }
    return job;
  }

  /** At most one job runs per device: the running one again, else the oldest queued one. */
  private async leaseNext(caller: FlowDeviceCaller): Promise<StudioFlowJobRow | null> {
    const [running] = await this.db
      .select()
      .from(studioFlowJobs)
      .where(and(eq(studioFlowJobs.deviceId, caller.deviceId), eq(studioFlowJobs.status, 'running')))
      .limit(1);
    if (running) return running;
    const rows = (await this.db.execute(sql`
      UPDATE studio_flow_jobs j
         SET status = 'running',
             started_at = now(),
             lease_until = now() + ${FLOW_LEASE_MS} * interval '1 millisecond',
             attempts = j.attempts + 1,
             updated_at = now()
       WHERE j.id = (
             SELECT id FROM studio_flow_jobs
              WHERE device_id = ${caller.deviceId} AND user_id = ${caller.userId} AND status = 'queued' AND expires_at > now()
                AND NOT EXISTS (SELECT 1 FROM studio_flow_jobs r WHERE r.device_id = ${caller.deviceId} AND r.status = 'running')
              ORDER BY confirmed_at NULLS LAST, created_at
              LIMIT 1
              FOR UPDATE SKIP LOCKED)
      RETURNING j.id
    `)) as unknown as Array<{ id: string }> | { rows?: Array<{ id: string }> };
    const id = (Array.isArray(rows) ? rows : (rows.rows ?? []))[0]?.id;
    return id ? this.get(caller.organizationId, id) : null;
  }

  /** The job as the extension runs it (reference photos are fetched one by one through the API). */
  private deviceJob(job: StudioFlowJobRow) {
    return {
      id: job.id,
      batchId: job.batchId,
      kind: job.kind,
      mode: job.mode,
      model: job.model,
      aspect: job.aspect,
      seconds: job.seconds,
      prompt: job.prompt,
      refs: refsOf(job).map((r, i) => ({ index: i, role: r.role })),
      attempt: job.attempts,
      hasResult: !!job.resultKey,
    };
  }

  private async projectTitles(ids: string[]): Promise<Record<string, string>> {
    if (!ids.length) return {};
    const rows = await this.db
      .select({ id: studioProjects.id, title: studioProjects.title })
      .from(studioProjects)
      .where(inArray(studioProjects.id, ids));
    return Object.fromEntries(rows.map((r) => [r.id, r.title]));
  }

  /** Closes a job once (only from an open status) and finishes the B-roll clip it belongs to. */
  private async end(
    job: StudioFlowJobRow,
    status: 'done' | 'failed' | 'declined' | 'cancelled' | 'expired',
    code: FlowErrorCode | null,
    text?: string,
  ): Promise<StudioFlowJobRow | null> {
    const now = new Date();
    const error = status === 'done' ? null : text || (code ? FLOW_ERROR_TEXT[code] : null);
    const [row] = await this.db
      .update(studioFlowJobs)
      .set({
        status,
        error,
        errorCode: status === 'done' ? null : code,
        finishedAt: now,
        leaseUntil: null,
        log: appendLog(
          job.log,
          {
            step: status === 'done' ? 'done' : status === 'cancelled' ? 'cancel' : status === 'expired' ? 'expire' : status === 'declined' ? 'decline' : 'error',
            text: status === 'done' ? text || 'Done.' : error || status,
          },
          now,
        ),
        updatedAt: now,
      })
      .where(and(eq(studioFlowJobs.id, job.id), inArray(studioFlowJobs.status, [...FLOW_OPEN_STATUSES])))
      .returning();
    if (row?.assetId) void this.finishClip(row);
    return row ?? null;
  }

  /** The B-roll clip waiting on this job checks it now (ready, or its product photo takes over). */
  private async finishClip(job: StudioFlowJobRow): Promise<void> {
    try {
      const [{ StudioBrollService }, { VideoStudioService }] = await Promise.all([
        import('../studio-broll.service.js'),
        import('../video-studio.service.js'),
      ]);
      const broll = this.moduleRef.get(StudioBrollService, { strict: false });
      await broll.poll(job.organizationId, job.assetId!);
      if (job.projectId) {
        const studio = this.moduleRef.get(VideoStudioService, { strict: false });
        await studio.emitCurrent(job.organizationId, job.projectId).catch(() => undefined);
      }
    } catch (err) {
      this.logger.warn(`Flow job ${job.id}: B-roll clip ${job.assetId} not finished: ${String((err as Error)?.message || err)}`);
    }
  }

  /** Stale jobs of every org (the Studio cleanup cron). */
  async expireAll(): Promise<number> {
    return this.expireDue(undefined);
  }

  /** Jobs older than 90 days are removed (their files stay with the B-roll that used them). */
  async prune(now = new Date()): Promise<number> {
    const rows = await this.db
      .delete(studioFlowJobs)
      .where(lt(studioFlowJobs.createdAt, new Date(now.getTime() - 90 * 86_400_000)))
      .returning({ id: studioFlowJobs.id });
    return rows.length;
  }
}

export const FLOW_NOTICE =
  'This uses your own Google Flow account and Google AI plan credits in this Chrome. Leadhood never enters or stores your Google password. Google may change Flow or limit automated use at any time.';

/** An MP4 / MOV ("ftyp" box) or a WebM (EBML header). */
export function looksLikeVideo(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return true;
  return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
}
