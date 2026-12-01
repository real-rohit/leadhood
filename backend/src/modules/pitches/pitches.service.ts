import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, ilike, isNull, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { leads } from '../../core/database/schema/leads.js';
import { pitchSessions, pitches, type Pitch, type PitchStatus } from '../../core/database/schema/pitches.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { CreatePitchDto, UpdatePitchDto } from './dto/pitch.dto.js';
import { pitchesEnabled } from './pitch-flags.js';
import {
  PITCH_SLUG_RE,
  PitchBlockError,
  cleanPitchBlocks,
  cleanPitchTheme,
  mergePitchBlocks,
  pitchSlug,
} from './pitch-blocks.js';
import { PITCH_MAX_HTML, cleanPitchBeacon, summarizePitchSessions } from './pitch-analytics.js';

const LIST_PAGE = 30;
const PUBLIC_VIEWS_PER_MIN = 60;
/** One counted open per visitor and pitch in this window. */
const VIEW_DEDUPE_S = 30 * 60;
/** The creator hears about a new open at most this often per pitch. */
const NOTIFY_GAP_MS = 6 * 60 * 60 * 1000;
/** Reading beacons per visitor IP per minute (the page sends one about every 10 s). */
const PUBLIC_TRACK_PER_MIN = 120;
/** Visits read for the analytics view. */
const ANALYTICS_MAX_VISITS = 2000;

const LIST_COLUMNS = {
  id: pitches.id,
  slug: pitches.slug,
  title: pitches.title,
  clientName: pitches.clientName,
  businessType: pitches.businessType,
  status: pitches.status,
  leadId: pitches.leadId,
  viewCount: pitches.viewCount,
  firstViewedAt: pitches.firstViewedAt,
  lastViewedAt: pitches.lastViewedAt,
  blockCount: sql<number>`jsonb_array_length(${pitches.blocks})`.mapWith(Number),
  hasHtml: sql<boolean>`${pitches.html} is not null`.mapWith(Boolean),
  createdBy: pitches.createdBy,
  createdAt: pitches.createdAt,
  updatedAt: pitches.updatedAt,
};

/** Public link of a pitch in the web app. */
export const pitchPublicUrl = (slug: string) =>
  `${(process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '')}/pitch/${slug}`;

/** Block changes for update(): merged into the saved blocks (MCP edits one block at a time). */
export type PitchBlockChanges = {
  blocks?: Record<string, unknown>[];
  removeBlockIds?: string[];
  blockOrder?: string[];
  replaceBlocks?: boolean;
};

@Injectable()
export class PitchesService {
  private readonly logger = new Logger(PitchesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── Module gate ───────────────────────────────────────────────────────────

  private async orgSettings(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return (org?.settings ?? {}) as Record<string, unknown>;
  }

  async isEnabled(orgId: string): Promise<boolean> {
    return pitchesEnabled(await this.orgSettings(orgId));
  }

  /** 403 unless the organization has the Digital pitches module turned on. */
  async assertEnabled(orgId: string): Promise<void> {
    if (!(await this.isEnabled(orgId))) {
      throw new ForbiddenException('Digital pitches are not turned on for this organization');
    }
  }

  async config(orgId: string) {
    return { enabled: await this.isEnabled(orgId) };
  }

  // ── Pitches ───────────────────────────────────────────────────────────────

  async list(orgId: string, opts: { search?: string; status?: string; cursor?: string } = {}) {
    await this.assertEnabled(orgId);
    const where = [eq(pitches.organizationId, orgId), isNull(pitches.deletedAt)];
    const q = (opts.search || '').trim();
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      where.push(or(ilike(pitches.title, like), ilike(pitches.clientName, like), ilike(pitches.businessType, like))!);
    }
    if (opts.status) {
      if (!['draft', 'live', 'archived'].includes(opts.status)) throw new BadRequestException('Bad status');
      where.push(eq(pitches.status, opts.status as PitchStatus));
    }
    if (opts.cursor) {
      const at = new Date(opts.cursor);
      if (Number.isNaN(at.getTime())) throw new BadRequestException('Bad cursor');
      where.push(lt(pitches.updatedAt, at));
    }
    const rows = await this.db.db
      .select(LIST_COLUMNS)
      .from(pitches)
      .where(and(...where))
      .orderBy(desc(pitches.updatedAt))
      .limit(LIST_PAGE + 1);
    const more = rows.length > LIST_PAGE;
    const items = rows.slice(0, LIST_PAGE).map((r) => ({ ...r, url: pitchPublicUrl(r.slug) }));
    return { items, nextCursor: more ? items[items.length - 1].updatedAt.toISOString() : null };
  }

  private async findRow(orgId: string, id: string): Promise<Pitch> {
    const [row] = await this.db.db
      .select()
      .from(pitches)
      .where(and(eq(pitches.id, id), eq(pitches.organizationId, orgId), isNull(pitches.deletedAt)))
      .limit(1);
    if (!row) throw new NotFoundException('Pitch not found');
    return row;
  }

  async get(orgId: string, id: string) {
    await this.assertEnabled(orgId);
    const row = await this.findRow(orgId, id);
    const [profile] = await this.db.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, orgId))
      .limit(1);
    return { ...row, from: profile?.name?.trim() || 'Leadhood', url: pitchPublicUrl(row.slug) };
  }

  private blocksOrThrow(input: unknown) {
    try {
      return cleanPitchBlocks(input);
    } catch (e) {
      if (e instanceof PitchBlockError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** A pitch's own page: trimmed, not empty, under the size cap; '' or null clears it. */
  private cleanHtml(html: string | null | undefined): string | null {
    const v = (html ?? '').trim();
    if (!v) return null;
    if (Buffer.byteLength(v, 'utf8') > PITCH_MAX_HTML) {
      throw new BadRequestException(`The HTML page is larger than ${PITCH_MAX_HTML / 1024 / 1024} MB`);
    }
    return v;
  }

  private async assertLead(orgId: string, leadId: string) {
    const [lead] = await this.db.db
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, orgId), isNull(leads.deletedAt)))
      .limit(1);
    if (!lead) throw new BadRequestException('Lead not found in this organization');
  }

  async create(orgId: string, userId: string, dto: CreatePitchDto) {
    await this.assertEnabled(orgId);
    const clientName = dto.clientName.trim();
    if (!clientName) throw new BadRequestException('clientName is required');
    const blocks = this.blocksOrThrow(dto.blocks ?? []);
    if (dto.leadId) await this.assertLead(orgId, dto.leadId);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const [row] = await this.db.db
          .insert(pitches)
          .values({
            organizationId: orgId,
            slug: pitchSlug(clientName),
            title: dto.title?.trim() || clientName,
            clientName,
            businessType: dto.businessType?.trim() || null,
            theme: cleanPitchTheme(dto.theme),
            blocks,
            html: this.cleanHtml(dto.html),
            leadId: dto.leadId ?? null,
            createdBy: userId,
            updatedBy: userId,
          })
          .returning();
        return this.get(orgId, row.id);
      } catch (e) {
        // A slug clash is very unlikely (random suffix); try a new one.
        if (String((e as { code?: string })?.code) !== '23505' || attempt === 2) throw e;
      }
    }
    throw new BadRequestException('Could not create the pitch, try again');
  }

  /**
   * Saves changes. `dto.blocks` replaces all blocks (web editor); `changes` merges block edits
   * by id (MCP). Fields left undefined are not touched.
   */
  async update(orgId: string, userId: string, id: string, dto: UpdatePitchDto, changes?: PitchBlockChanges) {
    await this.assertEnabled(orgId);
    const row = await this.findRow(orgId, id);
    const patch: Partial<typeof pitches.$inferInsert> = {};
    if (dto.clientName !== undefined) patch.clientName = dto.clientName.trim();
    if (dto.title !== undefined) patch.title = dto.title.trim();
    if (dto.businessType !== undefined) patch.businessType = dto.businessType?.trim() || null;
    if (dto.status !== undefined) patch.status = dto.status;
    if (dto.theme !== undefined) patch.theme = cleanPitchTheme({ ...row.theme, ...dto.theme });
    if (dto.leadId !== undefined) {
      if (dto.leadId) await this.assertLead(orgId, dto.leadId);
      patch.leadId = dto.leadId;
    }
    if (dto.blocks !== undefined) patch.blocks = this.blocksOrThrow(dto.blocks);
    if (dto.html !== undefined) patch.html = this.cleanHtml(dto.html);
    if (changes && (changes.blocks?.length || changes.removeBlockIds?.length || changes.blockOrder?.length || changes.replaceBlocks)) {
      const base = changes.replaceBlocks ? [] : (patch.blocks ?? row.blocks);
      patch.blocks = this.blocksOrThrow(
        mergePitchBlocks(base, changes.blocks ?? [], changes.removeBlockIds ?? [], changes.blockOrder ?? []),
      );
    }
    await this.db.db
      .update(pitches)
      .set({ ...patch, updatedBy: userId, updatedAt: new Date() })
      .where(and(eq(pitches.id, id), eq(pitches.organizationId, orgId)));
    return this.get(orgId, id);
  }

  /** A copy with a new link, as a draft with no views: the start for the next client of the same kind. */
  async duplicate(orgId: string, userId: string, id: string, clientName?: string) {
    const src = await this.get(orgId, id);
    const name = clientName?.trim();
    return this.create(orgId, userId, {
      clientName: name || src.clientName,
      title: name ? src.title.replace(src.clientName, name) : `${src.title} (copy)`,
      businessType: src.businessType ?? undefined,
      theme: src.theme,
      blocks: src.blocks,
      html: src.html ?? undefined,
    });
  }

  async remove(orgId: string, id: string) {
    await this.get(orgId, id);
    await this.db.db
      .update(pitches)
      .set({ deletedAt: new Date() })
      .where(and(eq(pitches.id, id), eq(pitches.organizationId, orgId)));
    return { ok: true };
  }

  // ── Public link ───────────────────────────────────────────────────────────

  private async publicRow(slug: string) {
    if (!PITCH_SLUG_RE.test(String(slug || ''))) throw new NotFoundException('This link is not valid');
    const [row] = await this.db.db
      .select({
        id: pitches.id,
        organizationId: pitches.organizationId,
        slug: pitches.slug,
        title: pitches.title,
        clientName: pitches.clientName,
        status: pitches.status,
        theme: pitches.theme,
        blocks: pitches.blocks,
        html: pitches.html,
        createdBy: pitches.createdBy,
        lastViewedAt: pitches.lastViewedAt,
        orgName: businessProfiles.companyName,
        orgSettings: organizations.settings,
      })
      .from(pitches)
      .innerJoin(organizations, eq(organizations.id, pitches.organizationId))
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, pitches.organizationId))
      .where(and(eq(pitches.slug, slug), isNull(pitches.deletedAt)))
      .limit(1);
    if (!row || row.status !== 'live' || !pitchesEnabled(row.orgSettings as Record<string, unknown>)) {
      throw new NotFoundException('This link is not valid');
    }
    return row;
  }

  /** A live pitch without login: only what the page shows. */
  async publicView(slug: string, ip = 'unknown') {
    if (await this.rateLimited(`pitch:rl:view:${ip}`, PUBLIC_VIEWS_PER_MIN, 60)) {
      throw new HttpException('Too many requests, try again in a minute', HttpStatus.TOO_MANY_REQUESTS);
    }
    const row = await this.publicRow(slug);
    return {
      slug: row.slug,
      title: row.title,
      clientName: row.clientName,
      from: row.orgName?.trim() || 'Leadhood',
      theme: row.theme,
      html: row.html,
      blocks: row.html ? [] : row.blocks.filter((b) => b.hidden !== true),
    };
  }

  /**
   * Counts an open of the public page (the page skips this for signed-in team members):
   * once per visitor per 30 minutes; the creator gets a notification at most every 6 hours.
   */
  async recordView(slug: string, ip = 'unknown') {
    const row = await this.publicRow(slug);
    if (!(await this.firstInWindow(`pitch:view:${row.id}:${ip}`, VIEW_DEDUPE_S))) return { ok: true };
    const now = new Date();
    await this.db.db
      .update(pitches)
      .set({
        viewCount: sql`${pitches.viewCount} + 1`,
        lastViewedAt: now,
        firstViewedAt: sql`coalesce(${pitches.firstViewedAt}, ${now.toISOString()}::timestamptz)`,
      })
      .where(eq(pitches.id, row.id));
    const quiet = !row.lastViewedAt || now.getTime() - new Date(row.lastViewedAt).getTime() > NOTIFY_GAP_MS;
    if (quiet && row.createdBy) {
      await this.notifications
        .createNotification(
          row.organizationId,
          row.createdBy,
          `${row.clientName} opened their pitch`,
          `"${row.title}" was just opened.`,
          'workflow_alert',
          { kind: 'pitch_viewed', pitchId: row.id, link: `/dashboard/pitches/${row.id}?tab=stats` },
        )
        .catch((e) => this.logger.warn(`Pitch view notification failed: ${(e as Error).message}`));
    }
    return { ok: true };
  }

  /**
   * Reading beacon from the public page: running totals for one visit (time per section, scroll,
   * clicks). The first beacon makes the visit; later ones overwrite its numbers.
   */
  async track(slug: string, ip: string, body: unknown) {
    if (await this.rateLimited(`pitch:rl:track:${ip}`, PUBLIC_TRACK_PER_MIN, 60)) return { ok: false };
    const b = cleanPitchBeacon(body);
    if (!b) throw new BadRequestException('Bad tracking data');
    const row = await this.publicRow(slug);
    const now = new Date();
    await this.db.db
      .insert(pitchSessions)
      .values({
        id: b.sessionId,
        pitchId: row.id,
        visitorId: b.visitorId,
        device: b.device,
        referrer: b.referrer,
        activeMs: b.activeMs,
        maxScroll: b.maxScroll,
        sections: b.sections,
        clicks: b.clicks,
        startedAt: now,
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: pitchSessions.id,
        // Another pitch's visit id is never overwritten; totals never go down (late beacons).
        where: sql`${pitchSessions.pitchId} = ${row.id}`,
        set: {
          activeMs: sql`greatest(${pitchSessions.activeMs}, excluded.active_ms)`,
          maxScroll: sql`greatest(${pitchSessions.maxScroll}, excluded.max_scroll)`,
          sections: sql`case when excluded.active_ms >= ${pitchSessions.activeMs} then excluded.sections else ${pitchSessions.sections} end`,
          clicks: sql`case when jsonb_array_length(excluded.clicks) >= jsonb_array_length(${pitchSessions.clicks}) then excluded.clicks else ${pitchSessions.clicks} end`,
          lastSeenAt: now,
        },
      });
    return { ok: true };
  }

  /** How visitors read a pitch: totals, time per section, clicks and the latest visits. */
  async analytics(orgId: string, id: string, days?: number) {
    await this.assertEnabled(orgId);
    const row = await this.findRow(orgId, id);
    const where = [eq(pitchSessions.pitchId, row.id)];
    const d = Number(days);
    if (Number.isFinite(d) && d > 0) where.push(gte(pitchSessions.startedAt, new Date(Date.now() - d * 86_400_000)));
    const rows = await this.db.db
      .select()
      .from(pitchSessions)
      .where(and(...where))
      .orderBy(desc(pitchSessions.startedAt))
      .limit(ANALYTICS_MAX_VISITS);
    return {
      pitchId: row.id,
      opens: row.viewCount,
      firstViewedAt: row.firstViewedAt,
      lastViewedAt: row.lastViewedAt,
      ...summarizePitchSessions(rows),
    };
  }

  /** Fixed-window counter in Redis; never blocks a visitor when Redis is down. */
  private async rateLimited(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    try {
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, windowSeconds);
      return n > limit;
    } catch {
      return false;
    }
  }

  /** true the first time a key is seen in the window (Redis down: always true). */
  private async firstInWindow(key: string, windowSeconds: number): Promise<boolean> {
    try {
      const set = await this.redis.getClient().set(key, '1', 'EX', windowSeconds, 'NX');
      return set === 'OK';
    } catch {
      return true;
    }
  }
}
