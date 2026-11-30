import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { and, desc, eq, ilike, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { vastuProjects, type VastuProject } from '../../core/database/schema/vastu_projects.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { isPhotoReader, photoReadModel } from '../ai/utils/ai-model-settings.util.js';
import {
  CreateVastuProjectDto,
  MakeVastuRenderDto,
  MakeVastuRoomStoneDto,
  MakeVastuTexturesDto,
  ReadVastuObjectDto,
  ReadVastuSurroundingsDto,
  ReadVastuPlanDto,
  UpdateVastuProjectDto,
  UploadVastuImageDto,
  VastuAgentDto,
} from './dto/vastu.dto.js';
import { mapsKeys, vastuAiModel, vastuEnabled } from './vastu-flags.js';
import { FACADE_PROMPT, FACADE_SCHEMA, cleanFacade } from './vastu-facade.js';
import { AGENT_PHOTO_PROMPT, AGENT_PHOTO_SCHEMA, VASTU_AGENT_TOOLS, agentPhotoNote, cleanAgentMessages, vastuAgentSystem } from './vastu-agent.js';
import { SURROUNDINGS_SCHEMA, cleanSurroundings, surroundingsPrompt } from './vastu-surroundings.js';
import { renderPrompt, renderRetryPrompt, roomStonePrompt, stoneTexturePrompt, stoneTextureRetryPrompt, texturePrompt, textureRetryPrompt, OBJECT_PROMPT, OBJECT_SCHEMA, SHEET_SCHEMA, VASTU_FURNITURE_KINDS, ZOOM_PROMPT, ZOOM_SCHEMA, sheetPrompt } from './vastu-plan-read.js';
import { localRatesPrompt, parseLocalRates, placeFromGeocode, ratesCacheKey, type RatesPlace } from './vastu-rates.js';
import { TtlCache, decodeVastuImage, parseRoadPoints, publicVastuState, vastuImageFileName } from './vastu.util.js';
import { centreTexture, fetchPublicImage, toTexture } from './vastu-texture.util.js';
import sharp from 'sharp';
import { products } from '../../core/database/schema/products.js';
import { extractStorageKeyFromUrl } from '../../infrastructure/storage/media-url.util.js';

const LIST_PAGE = 30;
/** Share links: what a token looks like, and how many public opens one IP may make per minute. */
const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const PUBLIC_VIEWS_PER_MIN = 60;
const ROADS_CACHE = new TtlCache<unknown>(60 * 60 * 1000);
const GEOCODE_CACHE = new TtlCache<unknown>(60 * 60 * 1000);
/** Local market rates per city (7 days; Redis first, this when Redis is down) and lat/lng → place (1 day). */
const RATES_TTL_S = 7 * 24 * 60 * 60;
const RATES_CACHE = new TtlCache<unknown>(RATES_TTL_S * 1000, 200);
const PLACE_CACHE = new TtlCache<RatesPlace>(24 * 60 * 60 * 1000);
const TEXTURE_CACHE = new TtlCache<{ mime: string; data: string; ai: boolean }>(6 * 60 * 60 * 1000, 60);

/** Columns for the projects list (no editor state). */
const LIST_COLUMNS = {
  id: vastuProjects.id,
  name: vastuProjects.name,
  flow: vastuProjects.flow,
  status: vastuProjects.status,
  summary: vastuProjects.summary,
  thumbnailKey: vastuProjects.thumbnailKey,
  lat: vastuProjects.lat,
  lng: vastuProjects.lng,
  version: vastuProjects.version,
  createdBy: vastuProjects.createdBy,
  createdAt: vastuProjects.createdAt,
  updatedAt: vastuProjects.updatedAt,
};

/** Premium Gemini image model (Nano Banana Pro) for the photo-real render; VASTU_RENDER_MODEL overrides it. */
export const VASTU_RENDER_MODEL = 'gemini-3-pro-image';
const ASPECTS: [string, number][] = [['1:1', 1], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9], ['21:9', 21 / 9], ['3:4', 3 / 4], ['2:3', 2 / 3], ['9:16', 9 / 16]];
/** The supported image shape closest to a width / height ratio. */
export const nearestAspect = (r: number): string =>
  ASPECTS.reduce((best, a) => (Math.abs(Math.log(a[1] / r)) < Math.abs(Math.log(best[1] / r)) ? a : best))[0];

@Injectable()
export class VastuService {
  private readonly logger = new Logger(VastuService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    @Inject(forwardRef(() => AiCoreService)) private readonly aiCore: AiCoreService,
    private readonly redis: RedisService,
  ) {}

  // ── Module gate and settings ──────────────────────────────────────────────

  private async orgSettings(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return (org?.settings ?? {}) as Record<string, unknown>;
  }

  /** 403 unless the organization has the Vastu module turned on. Returns its settings. */
  async assertEnabled(orgId: string): Promise<Record<string, unknown>> {
    const settings = await this.orgSettings(orgId);
    if (!vastuEnabled(settings)) {
      throw new ForbiddenException('The Vastu Map module is not turned on for this organization');
    }
    return settings;
  }

  async config(orgId: string) {
    const settings = await this.orgSettings(orgId);
    const enabled = vastuEnabled(settings);
    if (!enabled) return { enabled: false };
    const ai = await this.aiCore.getSettings(orgId);
    return {
      enabled: true,
      mapsKey: mapsKeys().browser,
      roadsAvailable: !!mapsKeys().server,
      // Same check as any Gemini key use: the org's key, else the platform key.
      aiAvailable: await this.aiCore.canUseMultimodalEmbedding(orgId).catch(() => false),
      aiModel: vastuAiModel(settings),
      defaultModel: photoReadModel(ai),
    };
  }

  async listModels(orgId: string) {
    await this.assertEnabled(orgId);
    const models = await this.aiCore.getAvailableModels(orgId, 'gemini', undefined, 'chat');
    const list = Array.isArray(models) ? models : [];
    // getAvailableModels gives { value, name } (older callers: plain ids).
    return list.filter((m: any) => isPhotoReader(typeof m === 'string' ? m : m?.value ?? m?.id));
  }

  async updateSettings(orgId: string, aiModel: string | null) {
    const settings = await this.assertEnabled(orgId);
    const model = typeof aiModel === 'string' ? aiModel.trim() : '';
    if (model && !isPhotoReader(model)) {
      throw new BadRequestException('Pick a Gemini chat model (gemini-…), not an image or embedding one');
    }
    const vastu = { ...((settings.vastu ?? {}) as Record<string, unknown>), aiModel: model || null };
    await this.db.db
      .update(organizations)
      .set({ settings: { ...settings, vastu } as any, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    return { aiModel: vastu.aiModel };
  }

  // ── Projects ──────────────────────────────────────────────────────────────

  async list(orgId: string, search?: string, cursor?: string) {
    await this.assertEnabled(orgId);
    const where = [eq(vastuProjects.organizationId, orgId), isNull(vastuProjects.deletedAt)];
    const q = (search || '').trim();
    if (q) where.push(ilike(vastuProjects.name, `%${q.replace(/[%_\\]/g, '\\$&')}%`));
    if (cursor) {
      const at = new Date(cursor);
      if (Number.isNaN(at.getTime())) throw new BadRequestException('Bad cursor');
      where.push(lt(vastuProjects.updatedAt, at));
    }
    const rows = await this.db.db
      .select(LIST_COLUMNS)
      .from(vastuProjects)
      .where(and(...where))
      .orderBy(desc(vastuProjects.updatedAt))
      .limit(LIST_PAGE + 1);
    const more = rows.length > LIST_PAGE;
    const items = rows.slice(0, LIST_PAGE);
    return {
      items,
      nextCursor: more ? items[items.length - 1].updatedAt.toISOString() : null,
    };
  }

  private async findRow(orgId: string, id: string): Promise<VastuProject> {
    const [row] = await this.db.db
      .select()
      .from(vastuProjects)
      .where(
        and(
          eq(vastuProjects.id, id),
          eq(vastuProjects.organizationId, orgId),
          isNull(vastuProjects.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Vastu project not found');
    return row;
  }

  async get(orgId: string, id: string) {
    await this.assertEnabled(orgId);
    return this.findRow(orgId, id);
  }

  async create(orgId: string, userId: string, dto: CreateVastuProjectDto) {
    await this.assertEnabled(orgId);
    const [row] = await this.db.db
      .insert(vastuProjects)
      .values({
        organizationId: orgId,
        name: dto.name.trim(),
        flow: dto.flow,
        state: dto.state ?? {},
        summary: dto.summary ?? {},
        lat: dto.lat ?? null,
        lng: dto.lng ?? null,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();
    return row;
  }

  /**
   * Autosave with optimistic locking: the row is changed only if it is still at dto.version.
   * Otherwise 409 with the newer row, so the editor can offer "reload / keep mine".
   */
  async update(orgId: string, userId: string, id: string, dto: UpdateVastuProjectDto) {
    await this.assertEnabled(orgId);
    const patch: Partial<typeof vastuProjects.$inferInsert> = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.status !== undefined) patch.status = dto.status;
    if (dto.flow !== undefined) patch.flow = dto.flow;
    if (dto.state !== undefined) patch.state = dto.state;
    if (dto.summary !== undefined) patch.summary = dto.summary;
    if (dto.lat !== undefined) patch.lat = dto.lat;
    if (dto.lng !== undefined) patch.lng = dto.lng;

    const [row] = await this.db.db
      .update(vastuProjects)
      .set({
        ...patch,
        version: sql`${vastuProjects.version} + 1`,
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(vastuProjects.id, id),
          eq(vastuProjects.organizationId, orgId),
          isNull(vastuProjects.deletedAt),
          eq(vastuProjects.version, dto.version),
        ),
      )
      .returning();
    if (row) return row;

    const latest = await this.findRow(orgId, id); // 404 if it is gone
    throw new ConflictException({
      message: 'This project was changed somewhere else',
      latest,
    });
  }

  async duplicate(orgId: string, userId: string, id: string) {
    const src = await this.get(orgId, id);
    const name = `${src.name} (copy)`.slice(0, 160);
    const [row] = await this.db.db
      .insert(vastuProjects)
      .values({
        organizationId: orgId,
        name,
        flow: src.flow,
        status: 'draft',
        state: src.state,
        summary: src.summary,
        lat: src.lat,
        lng: src.lng,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();
    // Images are copied so deleting one project never breaks the other.
    const copy = async (key: string | null, file: string) => {
      if (!key) return null;
      try {
        const obj = await this.storage.openObject(key);
        if (!obj) return null;
        const buf =
          obj.buffer ??
          (obj.stream ? await streamToBuffer(obj.stream) : obj.path ? await readFile(obj.path) : null);
        if (!buf) return null;
        const newKey = this.storage.buildObjectKey('vastu', orgId, row.id, file);
        await this.storage.uploadBuffer(newKey, buf, obj.mimeType);
        return newKey;
      } catch (e) {
        this.logger.warn(`vastu duplicate: could not copy ${key}: ${(e as Error).message}`);
        return null;
      }
    };
    const ext = (k: string | null) => (k?.split('.').pop() || 'jpg');
    const planImageKey = await copy(src.planImageKey, `plan.${ext(src.planImageKey)}`);
    const thumbnailKey = await copy(src.thumbnailKey, `thumb.${ext(src.thumbnailKey)}`);
    const floorImageKeys: string[] = [];
    for (const [i, k] of (src.floorImageKeys || []).entries()) {
      const nk = await copy(k, `floor-${i}.${ext(k)}`);
      if (nk) floorImageKeys[i] = nk;
    }
    const [done] = await this.db.db
      .update(vastuProjects)
      .set({ planImageKey, thumbnailKey, floorImageKeys })
      .where(eq(vastuProjects.id, row.id))
      .returning();
    return done;
  }

  async remove(orgId: string, userId: string, id: string) {
    await this.get(orgId, id);
    await this.db.db
      .update(vastuProjects)
      .set({ deletedAt: new Date(), updatedBy: userId })
      .where(and(eq(vastuProjects.id, id), eq(vastuProjects.organizationId, orgId)));
    return { ok: true };
  }

  /** Stores one image and points the project at it. Does not bump `version` (state is unchanged). */
  async uploadImage(orgId: string, id: string, dto: UploadVastuImageDto) {
    const project = await this.get(orgId, id);
    const { buffer, mimeType, ext } = decodeVastuImage(dto.imageBase64);
    const index = dto.index ?? 0;
    const key = this.storage.buildObjectKey('vastu', orgId, id, vastuImageFileName(dto.kind, index, ext));
    await this.storage.uploadBuffer(key, buffer, mimeType);

    const set: Partial<typeof vastuProjects.$inferInsert> = {};
    if (dto.kind === 'plan') set.planImageKey = key;
    else if (dto.kind === 'thumb') set.thumbnailKey = key;
    else {
      const keys = [...(project.floorImageKeys || [])];
      keys[index] = key;
      // Array.from fills holes too (map skips them), so a gap is '' and never null.
      set.floorImageKeys = Array.from(keys, (k) => k ?? '');
    }
    await this.db.db
      .update(vastuProjects)
      .set(set)
      .where(and(eq(vastuProjects.id, id), eq(vastuProjects.organizationId, orgId)));
    return { key };
  }

  // ── Share link (public read-only view) ────────────────────────────────────

  /** Turns on the public link of a project; a project that is already shared keeps its token. */
  async share(orgId: string, id: string): Promise<{ token: string }> {
    const project = await this.get(orgId, id);
    if (project.shareToken) return { token: project.shareToken };
    const token = randomBytes(18).toString('base64url');
    const [done] = await this.db.db
      .update(vastuProjects)
      .set({ shareToken: token })
      .where(
        and(
          eq(vastuProjects.id, id),
          eq(vastuProjects.organizationId, orgId),
          isNull(vastuProjects.shareToken),
        ),
      )
      .returning({ id: vastuProjects.id });
    if (done) return { token };
    // Another request shared it first: use its token.
    const again = await this.findRow(orgId, id);
    if (!again.shareToken) throw new ConflictException('Could not create the share link, try again');
    return { token: again.shareToken };
  }

  /** Turns the public link off; the old link stops working at once. */
  async unshare(orgId: string, id: string) {
    await this.get(orgId, id);
    await this.db.db
      .update(vastuProjects)
      .set({ shareToken: null })
      .where(and(eq(vastuProjects.id, id), eq(vastuProjects.organizationId, orgId)));
    return { ok: true };
  }

  /**
   * The project behind a share link, without login. Only name, flow, state (storage keys removed)
   * and summary go out; 404 for an unknown token, a deleted project or an org with the module off.
   */
  async publicView(token: string, ip = 'unknown') {
    if (!SHARE_TOKEN_RE.test(String(token || ''))) throw new NotFoundException('This link is not valid');
    if (await this.rateLimited(`vastu:rl:view:${ip}`, PUBLIC_VIEWS_PER_MIN, 60)) {
      throw new HttpException('Too many requests, try again in a minute', HttpStatus.TOO_MANY_REQUESTS);
    }
    const [row] = await this.db.db
      .select({
        organizationId: vastuProjects.organizationId,
        name: vastuProjects.name,
        flow: vastuProjects.flow,
        state: vastuProjects.state,
        summary: vastuProjects.summary,
      })
      .from(vastuProjects)
      .where(and(eq(vastuProjects.shareToken, token), isNull(vastuProjects.deletedAt)))
      .limit(1);
    if (!row) throw new NotFoundException('This link is not valid');
    if (!vastuEnabled(await this.orgSettings(row.organizationId))) {
      throw new NotFoundException('This link is not valid');
    }
    return {
      name: row.name,
      flow: row.flow,
      state: publicVastuState(row.state),
      summary: row.summary,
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

  // ── AI plan reading ───────────────────────────────────────────────────────

  async readPlan(orgId: string, dto: ReadVastuPlanDto) {
    const settings = await this.assertEnabled(orgId);
    const { buffer, mimeType } = decodeVastuImage(dto.imageBase64);
    const zoomed = dto.zoomed === true;
    try {
      const { data, model } = await this.aiCore.generateJsonFromMedia(
        orgId,
        'vastu_plan_read',
        zoomed ? ZOOM_PROMPT : sheetPrompt(dto.floor || 'ground'),
        [{ mimeType, base64: buffer.toString('base64') }],
        zoomed ? ZOOM_SCHEMA : SHEET_SCHEMA,
        undefined,
        { model: vastuAiModel(settings) },
      );
      return { result: data, model };
    } catch (e) {
      const msg = (e as Error).message || 'AI could not read the plan';
      this.logger.warn(`vastu read-plan ${orgId}: ${msg}`);
      throw new BadRequestException(msg);
    }
  }

  /**
   * A furniture photo rebuilt as a 3D model of simple parts (the same object, not a library match): parts in
   * metres, frame origin at the footprint centre, front towards +z. `kind` only drives the vastu rules.
   * Everything is clamped: size 10–400 cm, at most 80 parts, parts inside the object's box, colours #rrggbb.
   */
  async readObject(orgId: string, dto: ReadVastuObjectDto) {
    const settings = await this.assertEnabled(orgId);
    const { buffer, mimeType } = decodeVastuImage(dto.imageBase64);
    try {
      const { data, model } = await this.aiCore.generateJsonFromMedia<Record<string, unknown>>(
        orgId, 'vastu_object_read', OBJECT_PROMPT, [{ mimeType, base64: buffer.toString('base64') }], OBJECT_SCHEMA, undefined,
        { model: vastuAiModel(settings) },
      );
      const kind = (VASTU_FURNITURE_KINDS as readonly string[]).includes(String(data.kind)) ? String(data.kind) : null;
      if (!kind) throw new Error('Could not tell what this object is');
      const parts = cleanParts(data);
      if (parts.parts.length < 3) throw new Error('Could not rebuild this object from the photo');
      return { kind, label: String(data.label || '').slice(0, 80), wall: data.wall_mounted === true, ...parts, model };
    } catch (e) {
      const msg = (e as Error).message || 'AI could not read the photo';
      this.logger.warn(`vastu read-object ${orgId}: ${msg}`);
      throw new BadRequestException(msg);
    }
  }

  /**
   * Real material textures for an object made from a photo: the org's image model (Nano Banana) draws a seamless
   * swatch of each material as it looks in the photo (at most 3, each costs one image call). Stored under the
   * project as vastu/{org}/{project}/tex-*.jpg; returns the storage keys by material name.
   */
  /**
   * A photoreal image of a 3D view (Nano Banana from the screenshot): same layout and materials, real light. Kept
   * in the project's storage so it can be sent to the customer.
   */
  /** A satellite square around the plot → roads, trees, parks and empty plots for the generated 3D surroundings. */
  async readSurroundings(orgId: string, dto: ReadVastuSurroundingsDto) {
    const settings = await this.assertEnabled(orgId);
    const { buffer } = decodeVastuImage(dto.imageBase64);
    const jpg = await sharp(buffer).resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    try {
      const { data, model } = await this.aiCore.generateJsonFromMedia(
        orgId, 'vastu_surroundings_read', surroundingsPrompt(dto.metres), [{ mimeType: 'image/jpeg', base64: jpg.toString('base64') }],
        SURROUNDINGS_SCHEMA, undefined, { model: vastuAiModel(settings) },
      );
      return { surroundings: cleanSurroundings((data ?? {}) as Record<string, unknown>), model };
    } catch (e) {
      const msg = (e as Error).message || 'AI could not read the surroundings';
      this.logger.warn(`vastu surroundings ${orgId}: ${msg}`);
      throw new BadRequestException(msg);
    }
  }

  /** A photo of a house front → the facade spec the 3D view builds ("make it like this photo"). */
  /**
   * One turn of the Vastu AI agent. The browser keeps the chat and runs the tools on the live project; this only
   * asks the org's chat model what to say or do next (spend cap and usage logging as every AI call).
   */
  async agent(orgId: string, dto: VastuAgentDto) {
    await this.assertEnabled(orgId);
    const messages = cleanAgentMessages(dto.messages);
    if (!messages.some(m => m.role === 'user')) throw new BadRequestException('Say something to the agent');
    try {
      const res = await this.aiCore.generateText(orgId, 'vastu_agent', messages, vastuAgentSystem(dto.context), false, 'high', VASTU_AGENT_TOOLS);
      return { text: res.text ?? '', toolCalls: res.toolCalls ?? [] };
    } catch (e) {
      const msg = (e as Error).message || 'The agent could not answer';
      this.logger.warn(`vastu agent ${orgId}: ${msg}`);
      throw new BadRequestException(msg);
    }
  }

  /** A photo attached in the agent chat: what it shows, as a line the agent reads (one vision call). */
  async readAgentPhoto(orgId: string, dto: ReadVastuObjectDto) {
    const settings = await this.assertEnabled(orgId);
    const { buffer, mimeType } = decodeVastuImage(dto.imageBase64);
    try {
      const { data } = await this.aiCore.generateJsonFromMedia<Record<string, unknown>>(
        orgId, 'vastu_agent_photo', AGENT_PHOTO_PROMPT, [{ mimeType, base64: buffer.toString('base64') }], AGENT_PHOTO_SCHEMA, undefined,
        { model: vastuAiModel(settings) },
      );
      return agentPhotoNote(data ?? {});
    } catch (e) {
      const msg = (e as Error).message || 'AI could not read the photo';
      this.logger.warn(`vastu agent photo ${orgId}: ${msg}`);
      throw new BadRequestException(msg);
    }
  }

  async readFacade(orgId: string, dto: ReadVastuObjectDto) {
    const settings = await this.assertEnabled(orgId);
    const { buffer, mimeType } = decodeVastuImage(dto.imageBase64);
    try {
      const { data, model } = await this.aiCore.generateJsonFromMedia(
        orgId, 'vastu_facade_read', FACADE_PROMPT, [{ mimeType, base64: buffer.toString('base64') }], FACADE_SCHEMA, undefined,
        { model: vastuAiModel(settings) },
      );
      return { facade: cleanFacade((data ?? {}) as Record<string, unknown>), model };
    } catch (e) {
      const msg = (e as Error).message || 'AI could not read the photo';
      this.logger.warn(`vastu facade ${orgId}: ${msg}`);
      throw new BadRequestException(msg);
    }
  }

  /**
   * "See this stone in my room": the customer's room photo with one surface (floor / wall / counter) changed to a
   * catalog stone by the image model, everything else kept. Not stored: the photo is the customer's.
   */
  async roomStone(orgId: string, dto: MakeVastuRoomStoneDto) {
    await this.assertEnabled(orgId);
    const room = decodeVastuImage(dto.imageBase64), swatch = decodeVastuImage(dto.swatchBase64);
    // Keep requests small: the room at up to 1600 px, the swatch at 768 px.
    const roomJpg = await sharp(room.buffer).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    const swatchJpg = await sharp(swatch.buffer).resize(768, 768, { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer();
    try {
      const img = await this.aiCore.generateImageFromReference(orgId, {
        referenceImage: `data:image/jpeg;base64,${roomJpg.toString('base64')}`,
        extraImages: [`data:image/jpeg;base64,${swatchJpg.toString('base64')}`],
        prompt: roomStonePrompt(dto.surface, dto.stoneName.trim(), dto.finish ?? 'polished'),
      });
      const jpg = await sharp(img.data).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
      return { mime: 'image/jpeg', data: jpg.toString('base64') };
    } catch (e) {
      this.logger.warn(`vastu room stone ${orgId}: ${(e as Error).message}`);
      throw new BadRequestException((e as Error).message || 'Could not change the photo');
    }
  }

  async makeRender(orgId: string, dto: MakeVastuRenderDto) {
    await this.get(orgId, dto.projectId); // project of this org, module on
    const { buffer, mimeType } = decodeVastuImage(dto.imageBase64);
    const ref = `data:${mimeType};base64,${buffer.toString('base64')}`;
    const notes = (dto.notes ?? '').trim().slice(0, 800);
    try {
      // The final photo uses Google's premium image model at 2K in the view's own shape; if that model is not
      // available for the key (or refuses), the org's usual image model makes it.
      const meta = await sharp(buffer).metadata();
      const aspectRatio = nearestAspect((meta.width ?? 16) / (meta.height ?? 9));
      const premium = { model: process.env.VASTU_RENDER_MODEL || VASTU_RENDER_MODEL, imageSize: '2K' as const, aspectRatio };
      type Opts = Partial<typeof premium>;
      // a refusal with IMAGE_RECITATION is retried with fresh wording on the same model
      const run = (o: Opts) => this.aiCore
        .generateImageFromReference(orgId, { referenceImage: ref, prompt: renderPrompt(notes, dto.light ?? 'day'), ...o })
        .catch((e: Error) => {
          if (!/RECITATION/i.test(e.message)) throw e;
          return this.aiCore.generateImageFromReference(orgId, { referenceImage: ref, prompt: renderRetryPrompt(notes), ...o });
        });
      const img = await run(premium).catch((e: Error) => {
        this.logger.warn(`vastu render premium model: ${e.message}`);
        return run({});
      });
      const jpg = await sharp(img.data).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
      const key = this.storage.buildObjectKey('vastu', orgId, dto.projectId, `render-${randomUUID()}.jpg`);
      await this.storage.uploadBuffer(key, jpg, 'image/jpeg');
      return { key, mime: 'image/jpeg', data: jpg.toString('base64') };
    } catch (e) {
      this.logger.warn(`vastu render ${dto.projectId}: ${(e as Error).message}`);
      throw new BadRequestException((e as Error).message || 'Could not make the photo');
    }
  }

  async makeTextures(orgId: string, dto: MakeVastuTexturesDto) {
    await this.get(orgId, dto.projectId); // project of this org, module on
    const { buffer, mimeType } = decodeVastuImage(dto.imageBase64);
    const ref = `data:${mimeType};base64,${buffer.toString('base64')}`;
    const names = [...new Set(dto.materials.map((m) => m.trim()).filter(Boolean))].slice(0, 3);
    const out: { material: string; key: string }[] = [];
    for (const material of names) {
      try {
        const color = dto.colors?.[dto.materials.findIndex((m) => m.trim() === material)] ?? null;
        const img = await this.aiCore
          .generateImageFromReference(orgId, { referenceImage: ref, prompt: texturePrompt(material) })
          .catch((e: Error) => {
            if (!/RECITATION/i.test(e.message)) throw e;
            return this.aiCore.generateImageFromReference(orgId, { referenceImage: ref, prompt: textureRetryPrompt(material, color) });
          });
        const jpg = await sharp(img.data).resize(512, 512, { fit: 'cover' }).jpeg({ quality: 85 }).toBuffer();
        const slug = material.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || 'material';
        const key = this.storage.buildObjectKey('vastu', orgId, dto.projectId, `tex-${slug}-${Date.now()}.jpg`);
        await this.storage.uploadBuffer(key, jpg, 'image/jpeg');
        out.push({ material, key });
      } catch (e) {
        this.logger.warn(`vastu texture ${material}: ${(e as Error).message}`);
      }
    }
    if (!out.length) throw new BadRequestException('Could not make textures from this photo');
    return { textures: out };
  }

  // ── Stone textures for the 3D view ────────────────────────────────────────

  /**
   * Photo `index` of one of this organization's products as a JPEG texture (base64). Read on the server so the
   * browser can use it in WebGL whatever site the photo lives on; only this org's own product photos are read.
   */
  /**
   * Floor texture of a catalog product. Product photos show the slab with its background (factory, stand, borders),
   * so the image model makes a seamless texture of the stone's own surface, once: it is stored per product photo and
   * reused by every project. Without AI (or if it fails) the middle of the photo is used.
   */
  async productTexture(orgId: string, productId: string, index = 0) {
    await this.assertEnabled(orgId);
    const ck = `${orgId}:${productId}:${index}`;
    const hit = TEXTURE_CACHE.get(ck);
    if (hit) return hit;
    const [p] = await this.db.db
      .select({ images: products.images, name: products.name })
      .from(products)
      .where(and(eq(products.id, productId), eq(products.organizationId, orgId)))
      .limit(1);
    if (!p) throw new NotFoundException('Product not found');
    const src = (p.images || [])[index];
    if (!src) throw new NotFoundException('This product has no photo');
    // A new photo for the product gets a new texture.
    const tag = createHash('sha1').update(src).digest('hex').slice(0, 12);
    const stored = this.storage.buildObjectKey('vastu', orgId, 'textures', `product-${productId}-${index}-${tag}.jpg`);
    const read = async (key: string) => {
      const obj = await this.storage.openObject(key).catch(() => null);
      return obj ? obj.buffer ?? (obj.stream ? await streamToBuffer(obj.stream) : obj.path ? await readFile(obj.path) : null) : null;
    };
    const ready = await read(stored);
    if (ready) {
      const out = { mime: 'image/jpeg', data: ready.toString('base64'), ai: true };
      TEXTURE_CACHE.set(ck, out);
      return out;
    }
    let photo: Buffer | null = null;
    try {
      const key = extractStorageKeyFromUrl(src);
      photo = key ? await read(key) : await fetchPublicImage(src);
      if (!photo) throw new Error('Photo not found');
    } catch (e) {
      this.logger.warn(`vastu texture ${productId}: ${(e as Error).message}`);
      throw new BadRequestException('Could not read this product photo');
    }
    try {
      const ref = `data:image/jpeg;base64,${(await toTexture(photo)).toString('base64')}`;
      const img = await this.aiCore
        .generateImageFromReference(orgId, { referenceImage: ref, prompt: stoneTexturePrompt(p.name) })
        .catch((e: Error) => {
          if (!/RECITATION/i.test(e.message)) throw e;
          return this.aiCore.generateImageFromReference(orgId, { referenceImage: ref, prompt: stoneTextureRetryPrompt(p.name) });
        });
      const jpg = await sharp(img.data).resize(1024, 1024, { fit: 'cover' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
      await this.storage.uploadBuffer(stored, jpg, 'image/jpeg');
      const out = { mime: 'image/jpeg', data: jpg.toString('base64'), ai: true };
      TEXTURE_CACHE.set(ck, out);
      return out;
    } catch (e) {
      // No AI key, spend cap or a refusal: the middle of the photo (not cached, so AI is tried again next time).
      this.logger.warn(`vastu stone texture ${productId}: ${(e as Error).message}`);
      return { mime: 'image/jpeg', data: (await centreTexture(photo)).toString('base64'), ai: false };
    }
  }


  // ── Google web services (server key) ──────────────────────────────────────

  private serverKey(): string {
    const key = mapsKeys().server;
    if (!key) throw new ServiceUnavailableException('Google Maps key is not set up');
    return key;
  }

  async roads(orgId: string, points: string) {
    await this.assertEnabled(orgId);
    const pts = parseRoadPoints(points);
    const q = pts.map((p) => `${p.lat.toFixed(7)},${p.lng.toFixed(7)}`).join('|');
    const cached = ROADS_CACHE.get(q);
    if (cached) return cached;
    const r = await fetch(
      `https://roads.googleapis.com/v1/nearestRoads?points=${encodeURIComponent(q)}&key=${encodeURIComponent(this.serverKey())}`,
      { signal: AbortSignal.timeout(15000) },
    );
    const body: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      this.logger.warn(`vastu roads ${r.status}: ${body?.error?.message || ''}`);
      throw new ServiceUnavailableException('Road lookup failed');
    }
    const out = { snappedPoints: Array.isArray(body?.snappedPoints) ? body.snappedPoints : [] };
    ROADS_CACHE.set(q, out);
    return out;
  }

  async geocode(orgId: string, query: string) {
    await this.assertEnabled(orgId);
    const q = String(query || '').trim();
    if (!q || q.length > 200) throw new BadRequestException('Type an address (up to 200 characters)');
    const ck = q.toLowerCase();
    const cached = GEOCODE_CACHE.get(ck);
    if (cached) return cached;
    const r = await fetch(
      `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${encodeURIComponent(this.serverKey())}`,
      { signal: AbortSignal.timeout(15000) },
    );
    const body: any = await r.json().catch(() => ({}));
    if (!r.ok || (body?.status && !['OK', 'ZERO_RESULTS'].includes(body.status))) {
      this.logger.warn(`vastu geocode ${r.status} ${body?.status || ''}`);
      throw new ServiceUnavailableException('Address search failed');
    }
    const out = {
      results: (body?.results || []).slice(0, 5).map((x: any) => ({
        address: x.formatted_address,
        lat: x.geometry?.location?.lat,
        lng: x.geometry?.location?.lng,
      })),
    };
    GEOCODE_CACHE.set(ck, out);
    return out;
  }

  /** Plot lat/lng → city / district / state (Google reverse geocoding, server key). */
  private async placeAt(lat: number, lng: number): Promise<RatesPlace> {
    const ck = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    const cached = PLACE_CACHE.get(ck);
    if (cached) return cached;
    const r = await fetch(
      `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(this.serverKey())}`,
      { signal: AbortSignal.timeout(15000) },
    );
    const body: any = await r.json().catch(() => ({}));
    if (!r.ok || (body?.status && !['OK', 'ZERO_RESULTS'].includes(body.status))) {
      this.logger.warn(`vastu rates geocode ${r.status} ${body?.status || ''}`);
      throw new ServiceUnavailableException('Could not find the place of this plot');
    }
    const place = placeFromGeocode(body?.results);
    if (!place) throw new BadRequestException('Could not tell the city of this plot');
    PLACE_CACHE.set(ck, place);
    return place;
  }

  /**
   * Today's local market rates for the plot's city (Gemini + Google Search), in the Builder `Rates` units; only the
   * items found inside sane ranges are filled. Cached per city for 7 days so repeat calls cost no AI.
   */
  async localRates(orgId: string, latRaw: unknown, lngRaw: unknown) {
    const settings = await this.assertEnabled(orgId);
    const lat = Number(latRaw), lng = Number(lngRaw);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new BadRequestException('Set the plot location on the map first');
    }
    const place = await this.placeAt(lat, lng);
    const key = ratesCacheKey(place);
    const redis = () => Promise.resolve().then(() => this.redis.getClient());
    const hit = RATES_CACHE.get(key) ?? (await redis().then((c) => c.get(key)).then((v) => (v ? JSON.parse(v) : null)).catch(() => null));
    if (hit) return { ...hit, cached: true };
    const asOf = new Date().toISOString().slice(0, 10);
    try {
      const { text, sources, model } = await this.aiCore.generateGroundedText(
        orgId, 'vastu_local_rates', localRatesPrompt(place, asOf), { model: vastuAiModel(settings) },
      );
      const parsed = parseLocalRates(text);
      if (!parsed || !Object.keys(parsed.rates).length) throw new Error('No prices found for this place');
      const out = { place: { city: place.city, district: place.district, state: place.state }, asOf, ...parsed, sources, model };
      RATES_CACHE.set(key, out);
      await redis().then((c) => c.set(key, JSON.stringify(out), 'EX', RATES_TTL_S)).catch(() => {});
      return { ...out, cached: false };
    } catch (e) {
      const msg = (e as Error).message || 'Could not look up local prices';
      this.logger.warn(`vastu local-rates ${orgId} ${place.city}: ${msg}`);
      throw new BadRequestException(msg);
    }
  }
}

/** Gemini's parts, made safe: numbers finite and clamped to the object's box, at most 80 parts, metres. */
export function cleanParts(data: Record<string, unknown>) {
  const num = (v: unknown, lo: number, hi: number, dflt = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
  const W = num(data.width_cm, 10, 400, 100), D = num(data.depth_cm, 3, 400, 60), H = num(data.height_cm, 5, 400, 90);
  const shapes = ['box', 'cylinder', 'sphere', 'cone'], finishes = ['matte', 'satin', 'gloss', 'metal', 'glass', 'fabric'];
  const raw = Array.isArray(data.parts) ? (data.parts as Record<string, unknown>[]).slice(0, 80) : [];
  const parts = raw
    .filter((p) => p && shapes.includes(String(p.shape)))
    .map((p) => ({
      shape: String(p.shape) as 'box' | 'cylinder' | 'sphere' | 'cone',
      pos: [num(p.x, -W / 2, W / 2), num(p.y, 0, H), num(p.z, -D / 2, D / 2)].map((v) => v / 100),
      size: [num(p.sx, 0.5, W, 5), num(p.sy, 0.5, H, 5), num(p.sz, 0.5, D, 5)].map((v) => v / 100),
      rot: [num(p.rx, -180, 180), num(p.ry, -180, 180), num(p.rz, -180, 180)],
      color: /^#[0-9a-f]{6}$/i.test(String(p.color)) ? String(p.color).toLowerCase() : '#9a8f84',
      finish: finishes.includes(String(p.finish)) ? String(p.finish) : 'matte',
      material: String(p.material || '').trim().slice(0, 60) || null,
    }));
  return { size: { w: W / 100, d: D / 100, h: H / 100 }, parts };
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as any));
  return Buffer.concat(chunks);
}
