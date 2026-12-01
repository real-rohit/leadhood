import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseService } from '../../core/database/database.service.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { guideVideos, type GuideVideoRow } from '../../core/database/schema/index.js';
import { isAppLanguage } from '../../shared/i18n/app-languages.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  FEATURE_KEY_RE,
  GUIDE_KEY_RE,
  MAX_POSTER_BYTES,
  MAX_VIDEO_BYTES,
  POSTER_TYPES,
  VIDEO_TYPES,
  guideObjectKey,
  isGuidePlatform,
  parseGuideVideoCreate,
  parseGuideVideoUpdate,
  parseReorder,
  parseUploadRequest,
  pickGuideLanguage,
  sortGuideVideos,
  type GuidePlatform,
} from './guide-videos.util.js';

const UPLOAD_TTL_MS = 60 * 60 * 1000;
/** Playback links outlive a long session on the page; the list is fetched again after that. */
const PLAY_TTL_S = 6 * 60 * 60;
/** Public website list cache (well inside the play-link lifetime). */
const PUBLIC_CACHE_MS = 30 * 60 * 1000;
const MAX_PUBLIC_KEYS = 12;

type UploadTicket = { uid: string; key: string; ct: string; max: number; exp: number };

export interface GuideVideoView {
  id: string;
  featureKey: string;
  platform: string;
  language: string;
  title: string;
  description: string | null;
  chapter: string;
  sortOrder: number;
  durationSeconds: number | null;
  sizeBytes: number | null;
  videoUrl: string | null;
  posterUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** GET guide-videos/public: only what a website visitor needs. */
export interface PublicGuideList {
  platform: GuidePlatform;
  language: string;
  features: {
    featureKey: string;
    language: string | null;
    fallback: boolean;
    videos: Pick<GuideVideoView, 'title' | 'description' | 'chapter' | 'durationSeconds' | 'videoUrl' | 'posterUrl'>[];
  }[];
}

/**
 * "How it works" tutorial videos, platform-wide. Members read; Super Admin (web screen or MCP)
 * uploads, edits, reorders and deletes. Files live in the bucket under guides/<platform>/.
 */
@Injectable()
export class GuideVideosService {
  private readonly logger = new Logger(GuideVideosService.name);
  private readonly publicCache = new Map<string, { exp: number; value: PublicGuideList }>();

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly platformSettings: PlatformSettingsService,
  ) {}

  /** Throws unless the user is Super Admin (MCP path; the web admin routes use SuperAdminGuard). */
  requireSuperAdmin(userId: string) {
    return this.platformSettings.requireSuperAdmin(userId);
  }

  // ---------------------------------------------------------------- members

  /**
   * Videos for one feature on one platform in the member's language, falling back to the
   * closest language that has videos (see pickGuideLanguage).
   */
  async listForFeature(featureKey: unknown, platform: unknown, language: unknown) {
    const key = typeof featureKey === 'string' ? featureKey.trim().toLowerCase() : '';
    if (!key) throw new BadRequestException('featureKey is required');
    const plat: GuidePlatform = isGuidePlatform(platform) ? platform : 'web';
    const want = isAppLanguage(language) ? language : 'english';
    const rows = await this.db.db
      .select()
      .from(guideVideos)
      .where(and(eq(guideVideos.featureKey, key), eq(guideVideos.platform, plat)));
    const served = pickGuideLanguage(
      rows.map((r) => r.language),
      language,
    );
    const picked = served ? sortGuideVideos(rows.filter((r) => r.language === served)) : [];
    return {
      featureKey: key,
      platform: plat,
      requestedLanguage: want,
      language: served,
      fallback: !!served && served !== want,
      /** Every language this feature has videos in (the player's language switch). */
      languages: [...new Set(rows.map((r) => r.language))].sort(),
      videos: await Promise.all(picked.map((r) => this.view(r))),
    };
  }

  /**
   * Public website (no sign-in): the videos of up to 12 feature keys (comma list) in the site
   * language, English fallback. Cached 30 minutes per key set + language.
   */
  async listPublic(featureKeys: unknown, platform: unknown, language: unknown): Promise<PublicGuideList> {
    const keys = [
      ...new Set(
        (typeof featureKeys === 'string' ? featureKeys : '')
          .split(',')
          .map((k) => k.trim().toLowerCase())
          .filter((k) => FEATURE_KEY_RE.test(k)),
      ),
    ].slice(0, MAX_PUBLIC_KEYS);
    if (!keys.length) throw new BadRequestException('featureKey is required');
    const plat: GuidePlatform = isGuidePlatform(platform) ? platform : 'web';
    const lang = isAppLanguage(language) ? language : 'english';
    const cacheKey = `${plat}|${lang}|${keys.join(',')}`;
    const hit = this.publicCache.get(cacheKey);
    if (hit && hit.exp > Date.now()) return hit.value;
    const features = await Promise.all(
      keys.map(async (key) => {
        const list = await this.listForFeature(key, plat, lang);
        return {
          featureKey: key,
          language: list.language,
          fallback: list.fallback,
          videos: list.videos
            .filter((v) => !!v.videoUrl)
            .map((v) => ({
              title: v.title,
              description: v.description,
              chapter: v.chapter,
              durationSeconds: v.durationSeconds,
              videoUrl: v.videoUrl,
              posterUrl: v.posterUrl,
            })),
        };
      }),
    );
    const value: PublicGuideList = { platform: plat, language: lang, features };
    if (this.publicCache.size >= 200) this.publicCache.clear();
    this.publicCache.set(cacheKey, { exp: Date.now() + PUBLIC_CACHE_MS, value });
    return value;
  }

  /** Feature keys that have at least one video on the platform (the header button shows only there). */
  async availableFeatures(platform: unknown) {
    const plat: GuidePlatform = isGuidePlatform(platform) ? platform : 'web';
    const rows = await this.db.db
      .select({
        featureKey: guideVideos.featureKey,
        count: sql<number>`count(*)::int`,
        languages: sql<string[]>`array_agg(distinct ${guideVideos.language})`,
      })
      .from(guideVideos)
      .where(eq(guideVideos.platform, plat))
      .groupBy(guideVideos.featureKey);
    return {
      platform: plat,
      features: rows.map((r) => ({
        featureKey: r.featureKey,
        count: Number(r.count),
        languages: r.languages ?? [],
      })),
    };
  }

  // ---------------------------------------------------------------- Super Admin

  async listAll(filter: { featureKey?: unknown; platform?: unknown; language?: unknown }) {
    const conds = [];
    if (typeof filter.featureKey === 'string' && filter.featureKey.trim()) {
      conds.push(eq(guideVideos.featureKey, filter.featureKey.trim().toLowerCase()));
    }
    if (isGuidePlatform(filter.platform)) conds.push(eq(guideVideos.platform, filter.platform));
    if (typeof filter.language === 'string' && filter.language.trim()) {
      conds.push(eq(guideVideos.language, filter.language.trim()));
    }
    const rows = await this.db.db
      .select()
      .from(guideVideos)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(
        asc(guideVideos.featureKey),
        asc(guideVideos.platform),
        asc(guideVideos.language),
        asc(guideVideos.sortOrder),
      )
      .limit(1000);
    return { videos: await Promise.all(rows.map((r) => this.view(r))) };
  }

  async get(id: string): Promise<GuideVideoView> {
    return this.view(await this.findRow(id));
  }

  /**
   * A one-hour upload link for a guide video (MP4 / WebM / MOV) or poster image. `uploadUrl` puts
   * the file straight into the bucket (any size up to 500 MB); `apiUploadUrl` goes through our API
   * (up to 140 MB) and works without a bucket. Then add or update the video with `storageKey`.
   */
  async createUpload(userId: string, body: unknown) {
    const req = parseUploadRequest(body);
    const key = guideObjectKey(req.platform, req.kind, req.ext);
    const max = req.kind === 'video' ? MAX_VIDEO_BYTES : MAX_POSTER_BYTES;
    const exp = Date.now() + UPLOAD_TTL_MS;
    const token = this.sign({ uid: userId, key, ct: req.contentType, max, exp });
    const apiUploadUrl = `${this.apiBase()}/guide-videos/upload?token=${encodeURIComponent(token)}`;
    const direct = await this.storage.signedUploadUrl(key, {
      contentType: req.contentType,
      expiresInSeconds: UPLOAD_TTL_MS / 1000,
    });
    const uploadUrl = direct ?? apiUploadUrl;
    const contentType = direct ? req.contentType : 'application/octet-stream';
    return {
      storageKey: key,
      kind: req.kind,
      uploadUrl,
      method: 'PUT',
      contentType,
      direct: !!direct,
      apiUploadUrl,
      apiContentType: 'application/octet-stream',
      maxBytes: direct ? max : Math.min(max, 140 * 1024 * 1024),
      expiresAt: new Date(exp).toISOString(),
      curl: `curl -fS -X PUT -H 'Content-Type: ${contentType}' --data-binary @${req.kind === 'video' ? 'guide.mp4' : 'poster.jpg'} '${uploadUrl}'`,
    };
  }

  /** The API-side upload link (no JWT; the signed token is the auth). */
  async receiveUpload(token: string, buffer: Buffer) {
    const ticket = this.verify(token);
    await this.platformSettings.requireSuperAdmin(ticket.uid);
    if (!buffer.length) throw new BadRequestException('The file is empty');
    if (buffer.length > ticket.max) throw new BadRequestException('The file is too large');
    await this.storage.uploadBuffer(ticket.key, buffer, ticket.ct);
    return { storageKey: ticket.key, sizeBytes: buffer.length, contentType: ticket.ct };
  }

  async create(userId: string, body: unknown): Promise<GuideVideoView> {
    const input = parseGuideVideoCreate(body);
    const video = await this.resolveFile('video', input.platform, input.videoKey, input.videoUrl);
    const poster =
      input.posterKey || input.posterUrl
        ? await this.resolveFile('poster', input.platform, input.posterKey ?? undefined, input.posterUrl)
        : null;
    let sortOrder = input.sortOrder;
    if (!sortOrder) {
      const [last] = await this.db.db
        .select({ max: sql<number>`coalesce(max(${guideVideos.sortOrder}), 0)::int` })
        .from(guideVideos)
        .where(
          and(
            eq(guideVideos.featureKey, input.featureKey),
            eq(guideVideos.platform, input.platform),
            eq(guideVideos.language, input.language),
          ),
        );
      sortOrder = Number(last?.max ?? 0) + 10;
    }
    const [row] = await this.db.db
      .insert(guideVideos)
      .values({
        featureKey: input.featureKey,
        platform: input.platform,
        language: input.language,
        title: input.title,
        description: input.description,
        chapter: input.chapter,
        sortOrder,
        videoKey: video.key,
        posterKey: poster?.key ?? null,
        durationSeconds: input.durationSeconds,
        sizeBytes: video.sizeBytes,
        createdById: userId,
      })
      .returning();
    return this.view(row);
  }

  async update(id: string, body: unknown): Promise<GuideVideoView> {
    const row = await this.findRow(id);
    const input = parseGuideVideoUpdate(body);
    const platform = input.platform ?? (row.platform as GuidePlatform);
    const patch: Partial<typeof guideVideos.$inferInsert> = { updatedAt: new Date() };
    for (const f of ['featureKey', 'platform', 'language', 'title', 'description', 'chapter', 'sortOrder', 'durationSeconds'] as const) {
      if (input[f] !== undefined) (patch as Record<string, unknown>)[f] = input[f];
    }
    const oldKeys: string[] = [];
    if (input.videoKey || input.videoUrl) {
      const video = await this.resolveFile('video', platform, input.videoKey, input.videoUrl);
      if (video.key !== row.videoKey) oldKeys.push(row.videoKey);
      patch.videoKey = video.key;
      patch.sizeBytes = video.sizeBytes;
    }
    if (input.posterKey || input.posterUrl) {
      const poster = await this.resolveFile('poster', platform, input.posterKey ?? undefined, input.posterUrl);
      if (row.posterKey && poster.key !== row.posterKey) oldKeys.push(row.posterKey);
      patch.posterKey = poster.key;
    } else if (input.posterKey === null && row.posterKey) {
      oldKeys.push(row.posterKey);
      patch.posterKey = null;
    }
    const [updated] = await this.db.db
      .update(guideVideos)
      .set(patch)
      .where(eq(guideVideos.id, id))
      .returning();
    await this.deleteFilesIfUnused(oldKeys);
    return this.view(updated);
  }

  async reorder(body: unknown) {
    const items = parseReorder(body);
    const ids = items.map((i) => i.id);
    const found = await this.db.db
      .select({ id: guideVideos.id })
      .from(guideVideos)
      .where(inArray(guideVideos.id, ids));
    if (found.length !== new Set(ids).size) throw new NotFoundException('Guide video not found');
    await this.db.db.transaction(async (tx) => {
      for (const it of items) {
        await tx
          .update(guideVideos)
          .set({ sortOrder: it.sortOrder, updatedAt: new Date() })
          .where(eq(guideVideos.id, it.id));
      }
    });
    return { ok: true, updated: items.length };
  }

  async remove(id: string) {
    const row = await this.findRow(id);
    await this.db.db.delete(guideVideos).where(eq(guideVideos.id, id));
    await this.deleteFilesIfUnused([row.videoKey, row.posterKey].filter((k): k is string => !!k));
    return { ok: true, deleted: { id: row.id, title: row.title, featureKey: row.featureKey, language: row.language } };
  }

  // ---------------------------------------------------------------- helpers

  private async findRow(id: string): Promise<GuideVideoRow> {
    if (!/^[0-9a-f-]{36}$/i.test(id || '')) throw new NotFoundException('Guide video not found');
    const [row] = await this.db.db.select().from(guideVideos).where(eq(guideVideos.id, id)).limit(1);
    if (!row) throw new NotFoundException('Guide video not found');
    return row;
  }

  /** An uploaded key (checked in the bucket) or an https link (copied into the bucket). */
  private async resolveFile(
    kind: 'video' | 'poster',
    platform: GuidePlatform,
    key: string | undefined,
    url: string | undefined,
  ): Promise<{ key: string; sizeBytes: number }> {
    if (key) {
      if (!GUIDE_KEY_RE.test(key) || !key.includes(`/${kind}-`)) {
        throw new BadRequestException('Use the storageKey returned by the guide upload link');
      }
      const stat = await this.storage.statObject(key);
      if (!stat || !stat.sizeBytes) {
        throw new BadRequestException('The file is not uploaded yet: PUT it to the upload link first');
      }
      return { key, sizeBytes: stat.sizeBytes };
    }
    if (!url) throw new BadRequestException('Give the video as videoKey (from the upload link) or videoUrl');
    const types = kind === 'video' ? VIDEO_TYPES : POSTER_TYPES;
    const extFromUrl = (url.split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase();
    const mime =
      Object.keys(types).find((t) => types[t] === extFromUrl || (extFromUrl === 'jpeg' && types[t] === 'jpg')) ??
      (kind === 'video' ? 'video/mp4' : 'image/jpeg');
    const newKey = guideObjectKey(platform, kind, types[mime]);
    try {
      const res = await this.storage.uploadFromUrl(url, newKey, mime);
      return { key: newKey, sizeBytes: res.sizeBytes ?? 0 };
    } catch (err) {
      this.logger.warn(`Guide ${kind} download failed: ${(err as Error).message}`);
      throw new BadRequestException('Could not download the file from that link');
    }
  }

  /** Remove bucket files no other guide video still points to. */
  private async deleteFilesIfUnused(keys: string[]) {
    for (const key of keys) {
      const [used] = await this.db.db
        .select({ id: guideVideos.id })
        .from(guideVideos)
        .where(sql`${guideVideos.videoKey} = ${key} or ${guideVideos.posterKey} = ${key}`)
        .limit(1);
      if (used) continue;
      try {
        await this.storage.delete(key);
      } catch (err) {
        this.logger.warn(`Could not delete guide file ${key}: ${(err as Error).message}`);
      }
    }
  }

  private async view(r: GuideVideoRow): Promise<GuideVideoView> {
    return {
      id: r.id,
      featureKey: r.featureKey,
      platform: r.platform,
      language: r.language,
      title: r.title,
      description: r.description,
      chapter: r.chapter,
      sortOrder: r.sortOrder,
      durationSeconds: r.durationSeconds,
      sizeBytes: r.sizeBytes,
      videoUrl: await this.playUrl(r.videoKey, 'video/mp4'),
      posterUrl: r.posterKey ? await this.playUrl(r.posterKey, 'image/jpeg') : null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  /** A short-lived bucket link (a `<video>` / native player cannot send our bearer token). */
  private async playUrl(key: string, fallbackType: string): Promise<string | null> {
    const contentType = this.storage.mimeTypeForKey(key) || fallbackType;
    const signed = await this.storage.signedDownloadUrl(key, {
      fileName: key.split('/').pop() || 'guide',
      contentType,
      expiresInSeconds: PLAY_TTL_S,
      inline: true,
    });
    if (signed) return signed;
    try {
      return this.storage.getPublicUrl(key);
    } catch {
      return null;
    }
  }

  private apiBase(): string {
    const base = (process.env.API_PUBLIC_URL || process.env.BACKEND_URL || 'http://localhost:4000').replace(/\/+$/, '');
    return base.endsWith('/api') ? base : `${base}/api`;
  }

  private secret(): string {
    const s = process.env.JWT_SECRET;
    if (!s) throw new Error('JWT_SECRET is not set');
    return `guide-upload:${s}`;
  }

  private sign(ticket: UploadTicket): string {
    const body = Buffer.from(JSON.stringify(ticket)).toString('base64url');
    const mac = createHmac('sha256', this.secret()).update(body).digest('base64url');
    return `${body}.${mac}`;
  }

  private verify(token: string): UploadTicket {
    const [body, mac] = (token || '').split('.');
    if (!body || !mac) throw new UnauthorizedException('Invalid link');
    const expected = Buffer.from(createHmac('sha256', this.secret()).update(body).digest('base64url'));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      throw new UnauthorizedException('Invalid link');
    }
    let ticket: UploadTicket;
    try {
      ticket = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as UploadTicket;
    } catch {
      throw new UnauthorizedException('Invalid link');
    }
    if (!ticket?.exp || Date.now() > ticket.exp) throw new UnauthorizedException('This link has expired');
    if (!GUIDE_KEY_RE.test(ticket.key)) throw new UnauthorizedException('Invalid link');
    return ticket;
  }
}
