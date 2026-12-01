import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { and, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { marketingVideos } from '../../core/database/schema/marketing_videos.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { studioConsents } from '../../core/database/schema/video_studio.js';
import { CONSENT_ERRORS, consentUnusable } from '../video-studio/studio-consent.util.js';
import { McpAppClient } from '../connected-apps/mcp-app.client.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import { products, productCategories } from '../../core/database/schema/products.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { socialContentProfiles } from '../../core/database/schema/social.js';
import {
  SCRIPT_LANGUAGES,
  SCRIPT_SCHEMA,
  SCRIPT_SECONDS,
  cleanScript,
  factsText,
  scriptSystemPrompt,
  scriptUserPrompt,
  type ScriptFacts,
  type ScriptLanguage,
} from './heygen-script.util.js';
import { toolResultJson } from '../connected-apps/connected-apps.util.js';
import { findProvider, providerDefaults } from '../connected-apps/connected-apps.providers.js';
import { loadOrgTimezone, zonedParts, zonedWallToUtc } from '../../shared/utils/org-timezone.util.js';
import {
  HEYGEN_ASPECTS,
  MAX_SCRIPT_CHARS,
  avatarTrainingState,
  buildToolArgs,
  checkPhotoAvatar,
  PHOTO_AVATAR_MIN_PX,
  photoAvatarIds,
  sameTwinName,
  type AvatarTrainingState,
  estimateSeconds,
  pickList,
  pickString,
  remainingCredits,
  videoState,
  type HeygenAspect,
} from './heygen-videos.util.js';
import { scriptLanguageFrom, unknownNumbers } from './heygen-script.util.js';
import { fitTwinFootage, probeTwinFootage, twinFootageProblem } from './heygen-twin-footage.util.js';
import { VideoCaptionsService } from '../videos/video-captions.service.js';
import {
  claimOwnerLooks,
  filterOwnLooks,
  isSharedConnection,
  loadAvatarOwners,
  lookGroupId,
  lookIdOf,
  registerHeygenAvatar,
} from './heygen-avatar-owners.js';

const PROVIDER = 'heygen';
const OPTIONS_CACHE_SECONDS = 300;
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
/** A HeyGen render still not done after this long is marked failed (never re-made). */
const GIVE_UP_MS = 3 * 3600 * 1000;
const MAX_DOWNLOAD_ATTEMPTS = 5;
const MANAGER_ROLES = new Set(['owner', 'admin', 'super_admin']);
/** Footage for a HeyGen digital twin (HeyGen takes 15 s – 10 min of one person talking to the camera; about 2 min trains best). */
const MAX_TWIN_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
const TWIN_VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};

export type HeygenActor = { userId: string | null; role: string };

/** A digital twin started from Leadhood (kept 60 days so the screen can show its consent link). */
export interface HeygenTwin {
  name: string;
  groupId: string | null;
  consentUrl: string | null;
  consentExpiresAt: string | null;
  createdAt: string;
  createdBy: string | null;
  /** FR-29: the consent record of the person in the footage. */
  consentId?: string | null;
  /** The trained look (null until HeyGen names it). */
  lookId?: string | null;
  /** HeyGen's training state, read again while the screen shows the list. */
  status?: AvatarTrainingState;
  /** HeyGen's reason when training failed. */
  error?: string | null;
  previewImageUrl?: string | null;
  /** The uploaded footage (storage key), so a failed twin can be made in the HeyGen app instead. */
  footageKey?: string | null;
  /** Not stored: a short-lived download link of the footage, sent with a failed twin. */
  footageUrl?: string | null;
}

/** A HeyGen photo avatar started from Leadhood (kept 60 days to follow its training). */
export interface HeygenPhotoAvatar {
  name: string;
  lookId: string | null;
  groupId: string | null;
  status: AvatarTrainingState;
  error: string | null;
  previewImageUrl: string | null;
  createdAt: string;
  createdBy: string | null;
  /** FR-29: the consent record of the person in the photo. */
  consentId: string | null;
}

export interface HeygenVideoInput {
  lookId: string;
  voiceId?: string | null;
  script: string;
  aspect?: HeygenAspect;
  title?: string;
  /** true = only check and return the estimate; nothing is made or charged. */
  dryRun?: boolean;
}

/**
 * HeyGen talking-avatar videos made from the CRM over the org's HeyGen MCP connection
 * (Settings → Connected Apps). Uses the HeyGen plan's credits; never an API key (owner rule).
 * A request becomes a marketing_videos row (template 'heygen'); the poller downloads the
 * finished MP4 into Marketing Materials.
 */
@Injectable()
export class HeygenVideosService {
  private readonly logger = new Logger(HeygenVideosService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly mcp: McpAppClient,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    @Inject(forwardRef(() => SocialContentService))
    private readonly marketing: SocialContentService,
    private readonly captions: VideoCaptionsService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- access + limits

  private async settings(organizationId: string) {
    const conn = await this.mcp.connection(organizationId, PROVIDER);
    const p = findProvider(PROVIDER)!;
    const s = { ...providerDefaults(p), ...(conn?.settings ?? {}) } as {
      monthlyMinuteCap: number | null;
      whoCanUse: 'owner_admin' | 'all_members';
    };
    return { conn, settings: s };
  }

  /** Connected, switched on, and this member may make videos (also used by the auto plan). */
  async assertCanUse(organizationId: string, actor: HeygenActor) {
    const { conn, settings } = await this.settings(organizationId);
    if (!conn) {
      throw new BadRequestException('Connect HeyGen first in Settings → Connected Apps');
    }
    if (conn.status !== 'active') {
      throw new BadRequestException('HeyGen needs to be reconnected in Settings → Connected Apps');
    }
    if (!conn.enabled) {
      throw new BadRequestException('HeyGen is switched off in Settings → Connected Apps');
    }
    if (settings.whoCanUse !== 'all_members' && !MANAGER_ROLES.has(String(actor.role || ''))) {
      throw new ForbiddenException('Only the owner or an admin can make HeyGen videos');
    }
    return settings;
  }

  /**
   * The "who can make videos" rule only (owner/admin or all members), without the connection
   * checks: captions on a video that already exists don't need HeyGen to be connected or on.
   */
  async mayMakeVideos(organizationId: string, actor: HeygenActor): Promise<boolean> {
    const { settings } = await this.settings(organizationId);
    return settings.whoCanUse === 'all_members' || MANAGER_ROLES.has(String(actor.role || ''));
  }

  async assertMayMakeVideos(organizationId: string, actor: HeygenActor) {
    if (!(await this.mayMakeVideos(organizationId, actor))) {
      throw new ForbiddenException('Only the owner or an admin can make HeyGen videos');
    }
  }

  /** Minutes of HeyGen video made this calendar month (org time zone), finished or rendering. */
  private async minutesThisMonth(organizationId: string): Promise<number> {
    const tz = await loadOrgTimezone(this.db, organizationId);
    const p = zonedParts(new Date(), tz);
    const monthStart = zonedWallToUtc(p.year, p.month, 1, 0, 0, tz);
    const [row] = await this.db
      .select({
        seconds: sql<number>`coalesce(sum(coalesce(${marketingVideos.durationSeconds}::numeric, (${marketingVideos.options}->'heygen'->>'estimatedSeconds')::numeric)), 0)::float`,
      })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.template, 'heygen'),
          // Everything HeyGen may have charged for: made, making, or failed on our side.
          // Only renders HeyGen itself refused (or that never reached HeyGen) don't count.
          or(
            inArray(marketingVideos.status, ['rendering', 'done']),
            and(
              eq(marketingVideos.status, 'failed'),
              sql`coalesce((${marketingVideos.options}->'heygen'->>'notCharged')::boolean, false) = false`,
            ),
          ),
          gte(marketingVideos.createdAt, monthStart),
        ),
      );
    return Math.round(((row?.seconds ?? 0) / 60) * 10) / 10;
  }

  private async call(organizationId: string, tool: string, wanted: Array<{ aliases: string[]; value: unknown }>, userId: string | null, details: Record<string, unknown> = {}) {
    const schema = await this.mcp.toolSchema(organizationId, PROVIDER, tool);
    const args = buildToolArgs(schema, wanted);
    const result = await this.mcp.callTool(organizationId, PROVIDER, tool, args, { userId, details });
    return toolResultJson(result);
  }

  // ---------------------------------------------------------------- options

  /** Avatars, voices and credits from the org's HeyGen account (cached 5 minutes). */
  async options(organizationId: string, actor: HeygenActor, opts: { refresh?: boolean } = {}) {
    const settings = await this.assertCanUse(organizationId, actor);
    const key = `heygen:options:${organizationId}`;
    if (!opts.refresh) {
      const cached = await this.redis.get(key);
      if (cached) return { ...JSON.parse(cached), usage: await this.usage(organizationId, settings) };
    }
    const uid = actor.userId;
    const looksFor = async (ownership: 'private' | 'public') =>
      pickList(
        await this.call(organizationId, 'list_avatar_looks', [
          { aliases: ['ownership'], value: ownership },
          { aliases: ['limit'], value: 50 },
        ], uid),
        ['data', 'looks', 'items'],
      );
    const voicesFor = async (type: 'private' | 'public') =>
      pickList(
        await this.call(organizationId, 'list_voices', [
          { aliases: ['type'], value: type },
          { aliases: ['limit'], value: 100 },
        ], uid),
        ['data', 'voices', 'items'],
      );
    const [rawOwnLooks, stockLooks, rawOwnVoices, stockVoices, user, owners, { conn }] = await Promise.all([
      looksFor('private'),
      looksFor('public').catch(() => []),
      voicesFor('private').catch(() => []),
      voicesFor('public').catch(() => []),
      this.call(organizationId, 'get_current_user', [], uid).catch(() => null),
      loadAvatarOwners(this.db, organizationId),
      this.settings(organizationId),
    ]);
    // One HeyGen account can serve many orgs: show an org only the private avatars made for it.
    const shared = isSharedConnection(conn, organizationId);
    // The org that owns the connection claims its unregistered avatars, so they never leak later.
    if (!shared) await claimOwnerLooks(this.db, organizationId, rawOwnLooks, owners).catch(() => 0);
    const ownLooks = filterOwnLooks(rawOwnLooks, owners, shared);
    const ownVoices = shared
      ? // Private voices of a shared account stay hidden, except the voice of an avatar of this org.
        rawOwnVoices.filter((v: any) =>
          ownLooks.some((l: any) => String(l.default_voice_id ?? '') === String(v.voice_id ?? v.id ?? '')),
        )
      : rawOwnVoices;
    // A look with no voice of its own (a motion look) uses the voice of another look of the same avatar.
    const groupVoice = new Map<string, string>();
    for (const l of ownLooks as any[]) {
      if (l?.group_id && l?.default_voice_id && (!groupVoice.has(l.group_id) || l.avatar_type === 'digital_twin')) {
        groupVoice.set(String(l.group_id), String(l.default_voice_id));
      }
    }
    const look = (l: any, own: boolean) => ({
      id: String(l.id ?? l.look_id ?? ''),
      name: String(l.name ?? l.id ?? ''),
      own,
      avatarType: l.avatar_type ?? null,
      previewImageUrl: l.preview_image_url ?? null,
      defaultVoiceId: l.default_voice_id ?? (l.group_id ? groupVoice.get(String(l.group_id)) : undefined) ?? null,
      orientation: l.preferred_orientation ?? null,
      status: l.status ?? null,
    });
    const voice = (v: any, own: boolean) => ({
      id: String(v.voice_id ?? v.id ?? ''),
      name: String(v.name ?? v.voice_id ?? ''),
      own,
      language: v.language ?? null,
      gender: v.gender ?? null,
      previewAudioUrl: v.preview_audio_url ?? null,
    });
    const uniq = <T extends { id: string }>(xs: T[]) => {
      const seen = new Set<string>();
      return xs.filter((x) => x.id && !seen.has(x.id) && (seen.add(x.id), true));
    };
    const data = {
      looks: uniq([
        ...ownLooks.map((l) => look(l, true)).filter((l) => l.id && (!l.status || l.status === 'completed')),
        ...stockLooks.map((l) => look(l, false)).filter((l) => l.id),
      ]),
      voices: uniq([
        ...ownVoices.map((v) => voice(v, true)).filter((v) => v.id),
        ...stockVoices.map((v) => voice(v, false)).filter((v) => v.id),
      ]),
      credits: remainingCredits(user),
      plan: user?.subscription?.plan ?? null,
      account: user?.email ?? user?.username ?? null,
    };
    await this.redis.set(key, JSON.stringify(data), OPTIONS_CACHE_SECONDS);
    return { ...data, usage: await this.usage(organizationId, settings) };
  }

  /**
   * A video may only use an avatar this org may see: its own, or one of HeyGen's stock avatars.
   * Another org's private avatar on the shared HeyGen account is refused.
   */
  private async assertLookAllowed(organizationId: string, actor: HeygenActor, lookId: string) {
    const [{ conn }, owners] = await Promise.all([
      this.settings(organizationId),
      loadAvatarOwners(this.db, organizationId),
    ]);
    if (owners.others.looks.has(lookId) && !owners.mine.looks.has(lookId)) {
      throw new ForbiddenException('This avatar belongs to another organization');
    }
    if (isSharedConnection(conn, organizationId) && !owners.mine.looks.has(lookId)) {
      const options = await this.options(organizationId, actor);
      if (!options.looks.some((l: { id: string }) => l.id === lookId)) {
        throw new ForbiddenException('This avatar is not available to your organization');
      }
    }
  }

  // ---------------------------------------------------------------- digital twin from a video

  private twinsKey(organizationId: string) {
    return `heygen:twins:${organizationId}`;
  }

  private async readTwins(organizationId: string): Promise<HeygenTwin[]> {
    try {
      const raw = await this.redis.get(this.twinsKey(organizationId));
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private async assertMayMakeTwin(organizationId: string, actor: HeygenActor) {
    await this.assertCanUse(organizationId, actor);
    // A twin uses the HeyGen plan's avatar slots: owner / admin only, whatever "who can use" says.
    if (!MANAGER_ROLES.has(String(actor.role || ''))) {
      throw new ForbiddenException('Only the owner or an admin can make a HeyGen avatar from a video');
    }
  }

  /** A one-PUT upload link for the twin's footage (the phone sends the file straight to storage). */
  async twinUploadLink(
    organizationId: string,
    actor: HeygenActor,
    input: { contentType: string; sizeBytes: number },
  ) {
    await this.assertMayMakeTwin(organizationId, actor);
    const ext = TWIN_VIDEO_TYPES[String(input.contentType || '').toLowerCase()];
    if (!ext) throw new BadRequestException('Upload an MP4, MOV or WebM video');
    if (!(input.sizeBytes > 0) || input.sizeBytes > MAX_TWIN_VIDEO_BYTES) {
      throw new BadRequestException('The video must be under 2 GB');
    }
    const key = `heygen-twins/${organizationId}/${randomUUID()}.${ext}`;
    // null = no direct link (local disk storage): the app sends the file through twinUpload.
    const uploadUrl = await this.storage.signedUploadUrl(key, {
      contentType: input.contentType,
      expiresInSeconds: 3600,
    });
    return { key, uploadUrl };
  }

  /** The footage through the API (when the direct link is refused, e.g. by the bucket's CORS). */
  async twinUpload(organizationId: string, actor: HeygenActor, key: string, file: Buffer | null) {
    await this.assertMayMakeTwin(organizationId, actor);
    if (!key.startsWith(`heygen-twins/${organizationId}/`) || key.includes('..')) {
      throw new BadRequestException('Upload the video first');
    }
    const ext = key.split('.').pop() || '';
    const mime = Object.entries(TWIN_VIDEO_TYPES).find(([, e]) => e === ext)?.[0];
    if (!mime) throw new BadRequestException('Upload an MP4, MOV or WebM video');
    if (!file?.length) throw new BadRequestException('Upload the video first');
    await this.storage.uploadBuffer(key, file, mime);
    return { key };
  }

  /**
   * Sends the uploaded footage to HeyGen as a new digital twin (face, gestures and voice of the
   * person in it), then starts HeyGen's consent check. The person in the video must open the
   * consent link and agree before the twin can make videos. Training takes a few hours; the
   * finished look shows in the avatar list by itself.
   */
  /** The org's consent record when it can be used for a new twin, else a 400 saying what is missing. */
  private async usableConsent(organizationId: string, consentId: unknown) {
    const id = typeof consentId === 'string' ? consentId : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new BadRequestException(CONSENT_ERRORS.needed);
    }
    const [row] = await this.database.db
      .select()
      .from(studioConsents)
      .where(and(eq(studioConsents.id, id), eq(studioConsents.organizationId, organizationId)))
      .limit(1);
    const why = consentUnusable(row);
    if (why) throw new BadRequestException(why === CONSENT_ERRORS.notFound ? CONSENT_ERRORS.needed : why);
    return row;
  }

  async createTwin(
    organizationId: string,
    actor: HeygenActor,
    /** key = footage uploaded with twinUploadLink; videoUrl = a public https link (MCP). */
    input: {
      name: string;
      key?: string | null;
      videoUrl?: string | null;
      consent: boolean;
      /** FR-29: the consent record (studio_consents.id) of the person in the video. */
      consentId?: string | null;
    },
  ) {
    await this.assertMayMakeTwin(organizationId, actor);
    if (input.consent !== true) {
      throw new BadRequestException('Tick the box to confirm the person in the video agreed');
    }
    // FR-29: a digital twin of a real person needs a usable consent record (400 without one).
    const consentRow = await this.usableConsent(organizationId, input.consentId);
    const name = String(input.name || '').trim().slice(0, 60);
    if (!name) throw new BadRequestException('Give the avatar a name');
    let url: string | null = null;
    let footageKey: string | null = null;
    const link = String(input.videoUrl || '').trim();
    if (link) {
      if (!/^https:\/\/[^\s]+$/i.test(link)) {
        throw new BadRequestException('The video link must be a public https link');
      }
      url = link;
    } else {
      const key = String(input.key || '');
      if (!key.startsWith(`heygen-twins/${organizationId}/`) || key.includes('..')) {
        throw new BadRequestException('Upload the video first');
      }
      const stat = await this.storage.statObject(key);
      if (!stat) throw new BadRequestException('Upload the video first');
      // HeyGen takes a footage link only up to 32 MB: re-encode bigger footage to fit first.
      let sendKey = key;
      try {
        sendKey = await fitTwinFootage(this.storage, key, stat.sizeBytes);
      } catch (err: any) {
        this.logger.warn(`Twin footage could not be fitted for org ${organizationId}: ${err?.message || err}`);
        throw new BadRequestException('HeyGen could not start the avatar from this video. Check the video and your HeyGen plan, then try again.');
      }
      url = await this.storage.signedDownloadUrl(sendKey, {
        fileName: sendKey.split('/').pop() || 'footage.mp4',
        contentType: sendKey === key ? stat.mimeType || 'video/mp4' : 'video/mp4',
        expiresInSeconds: 3 * 24 * 3600,
      });
      if (!url) throw new ServiceUnavailableException('File storage is not available on this server');
      footageKey = key;
    }
    // Footage HeyGen cannot train from (no sound, no picture, too short or long): say why now,
    // in plain words, instead of a "training failed" later. A probe that cannot read the file
    // does not block (HeyGen gets the last word).
    const info = await probeTwinFootage(url).catch((err) => {
      this.logger.warn(`Twin footage probe failed for org ${organizationId}: ${err?.message || err}`);
      return null;
    });
    const problem = info ? twinFootageProblem(info) : null;
    if (problem === 'noVideo') throw new BadRequestException('This file has no picture. Upload a video of the person talking to the camera.');
    if (problem === 'noSound') throw new BadRequestException('The video has no sound. Record the person talking to the camera, then upload it again.');
    if (problem === 'length') throw new BadRequestException('The video must be 15 seconds to 10 minutes long.');

    let created: any;
    try {
      created = await this.call(
        organizationId,
        'create_digital_twin',
        [
          { aliases: ['name'], value: name },
          { aliases: ['file', 'footage', 'video'], value: { type: 'url', url } },
        ],
        actor.userId,
        { kind: 'digital_twin' },
      );
    } catch (err: any) {
      this.logger.warn(`HeyGen digital twin refused for org ${organizationId}: ${err?.message || err}`);
      throw new BadRequestException('HeyGen could not start the avatar from this video. Check the video and your HeyGen plan, then try again.');
    }
    // HeyGen v3 answers { data: { avatar_item, avatar_group } }. Without the group id the twin got no
    // consent link and was never registered to this org (2026-11-21: twins stuck, shown to the wrong org).
    const ids = photoAvatarIds(created);
    let groupId = ids.groupId ?? pickString(created, ['avatarGroupId', 'groupId', 'data.avatarGroupId']);
    let lookId = ids.lookId;
    if (!groupId) {
      const found = await this.findNewTwin(organizationId, name, actor.userId);
      groupId = found?.groupId ?? null;
      lookId = lookId ?? found?.lookId ?? null;
    }
    if (!groupId) this.logger.warn(`HeyGen digital twin for org ${organizationId} came back without a group id`);
    let consentUrl: string | null = null;
    if (groupId) {
      try {
        const consent = await this.call(
          organizationId,
          'create_avatar_consent',
          [{ aliases: ['group_id', 'groupId'], value: groupId }],
          actor.userId,
        );
        consentUrl = pickString(consent, ['url', 'consent_url', 'consentUrl', 'data.url', 'data.consent_url']);
      } catch (err: any) {
        this.logger.warn(`HeyGen consent link failed for org ${organizationId}: ${err?.message || err}`);
      }
    }
    const twin: HeygenTwin = {
      name,
      groupId,
      consentUrl,
      // HeyGen's consent link works for 24 hours.
      consentExpiresAt: consentUrl ? new Date(Date.now() + 24 * 3600 * 1000).toISOString() : null,
      createdAt: new Date().toISOString(),
      createdBy: actor.userId,
      consentId: consentRow.id,
      lookId,
      status: consentUrl ? 'pending_consent' : 'processing',
      error: null,
      previewImageUrl: null,
      footageKey,
    };
    // The consent record shows where the person's likeness went.
    await this.database.db
      .update(studioConsents)
      .set({
        meta: sql`jsonb_set(${studioConsents.meta}, '{log}', coalesce(${studioConsents.meta}->'log', '[]'::jsonb) || ${JSON.stringify([{ kind: 'twin', id: groupId, by: actor.userId, at: twin.createdAt }])}::jsonb)`,
      })
      .where(eq(studioConsents.id, consentRow.id))
      .catch((e) => this.logger.warn(`Consent ${consentRow.id} log not saved: ${(e as Error).message}`));
    // The avatar belongs to this org: on a shared HeyGen account no other org will see it.
    await registerHeygenAvatar(this.db, { orgId: organizationId, groupId, lookId, name, userId: actor.userId }).catch((err) =>
      this.logger.warn(`Could not register HeyGen avatar for org ${organizationId}: ${err?.message || err}`),
    );
    const twins = [twin, ...(await this.readTwins(organizationId))].slice(0, 20);
    await this.redis.set(this.twinsKey(organizationId), JSON.stringify(twins), 60 * 24 * 3600);
    // The new look appears in the avatar list once trained: drop the cached list.
    await this.redis.del(`heygen:options:${organizationId}`);
    return twin;
  }

  /** Asks HeyGen for a new consent link for the avatar group named in a "requires consent" error and lists it with the twins. */
  private async renewConsentLink(organizationId: string, actor: HeygenActor, errorText: string) {
    const groupId = errorText.match(/[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
    if (!groupId) return;
    const consent = await this.call(
      organizationId,
      'create_avatar_consent',
      [{ aliases: ['group_id', 'groupId', 'avatar_group_id'], value: groupId }],
      actor.userId,
    );
    const consentUrl = pickString(consent, ['url', 'consent_url', 'consentUrl', 'data.url', 'data.consent_url']);
    if (!consentUrl) return;
    const twins = await this.readTwins(organizationId);
    const old = twins.find((t) => t.groupId === groupId);
    const twin: HeygenTwin = {
      ...(old ?? {}),
      name: old?.name || 'HeyGen avatar',
      groupId,
      consentUrl,
      consentExpiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      createdAt: old?.createdAt || new Date().toISOString(),
      createdBy: old?.createdBy ?? actor.userId,
      consentId: old?.consentId ?? null,
    };
    const next = [twin, ...twins.filter((t) => t.groupId !== groupId)].slice(0, 20);
    await this.redis.set(this.twinsKey(organizationId), JSON.stringify(next), 60 * 24 * 3600);
  }

  /** Twins started from Leadhood (last 60 days), newest first. Ready ones are in options().looks. */
  async listTwins(organizationId: string, actor: HeygenActor) {
    await this.assertCanUse(organizationId, actor);
    const list = await this.readTwins(organizationId);
    let changed = false;
    for (const tw of list) {
      if (tw.status === 'completed' || tw.status === 'failed') continue;
      try {
        // An older twin saved without its group: find it by name (only if no org has claimed it).
        if (!tw.groupId) {
          const found = await this.findNewTwin(organizationId, tw.name, actor.userId);
          if (!found) continue;
          tw.groupId = found.groupId;
          tw.lookId = found.lookId;
          await registerHeygenAvatar(this.db, { orgId: organizationId, groupId: found.groupId, lookId: found.lookId, name: tw.name, userId: tw.createdBy });
          changed = true;
        }
        const looks = pickList(
          await this.call(organizationId, 'list_avatar_looks', [
            { aliases: ['group_id', 'groupId'], value: tw.groupId },
            { aliases: ['limit'], value: 5 },
          ], actor.userId),
          ['data', 'items', 'looks'],
        );
        const look = looks.find((l: any) => !tw.lookId || lookIdOf(l) === tw.lookId) ?? looks[0];
        if (!look) continue;
        const status = avatarTrainingState(look.status);
        const error = status === 'failed' ? String(look.error?.message || 'HeyGen could not make this avatar') : null;
        if (status !== tw.status || error !== (tw.error ?? null) || (!tw.lookId && look.id)) {
          tw.status = status;
          tw.error = error;
          tw.lookId = tw.lookId ?? lookIdOf(look);
          tw.previewImageUrl = look.preview_image_url ?? tw.previewImageUrl ?? null;
          changed = true;
        }
        // Still waiting for the person's consent and the link ran out (or was never made): a new link.
        const open = tw.consentUrl && tw.consentExpiresAt && new Date(tw.consentExpiresAt).getTime() > Date.now();
        if (status === 'processing' || status === 'pending_consent') {
          if (!open) {
            const group = await this.call(organizationId, 'get_avatar_group', [
              { aliases: ['group_id', 'groupId', 'id'], value: tw.groupId },
            ], actor.userId).catch(() => null);
            const consentStatus = pickString(group, ['data.consent_status', 'consent_status', 'data.status', 'status']);
            if (consentStatus && /pending/i.test(consentStatus)) {
              const consent = await this.call(organizationId, 'create_avatar_consent', [
                { aliases: ['group_id', 'groupId', 'avatar_group_id'], value: tw.groupId },
              ], actor.userId);
              const url = pickString(consent, ['url', 'consent_url', 'consentUrl', 'data.url', 'data.consent_url']);
              if (url) {
                tw.consentUrl = url;
                tw.consentExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
                tw.status = 'pending_consent';
                changed = true;
              }
            }
          }
        }
      } catch (err: any) {
        this.logger.warn(`HeyGen twin status for org ${organizationId}: ${err?.message || err}`);
      }
    }
    // A failed twin made again by hand in the HeyGen app under the same name: link that ready
    // avatar to this org and mark the twin ready, so nobody has to hunt for it.
    if (list.some((tw) => tw.status === 'failed')) {
      if (await this.syncHandMadeTwins(organizationId, actor, list).catch(() => false)) changed = true;
    }
    if (changed) {
      await this.redis.set(this.twinsKey(organizationId), JSON.stringify(list), 60 * 24 * 3600);
      await this.redis.del(`heygen:options:${organizationId}`);
    }
    // The footage of a failed twin, ready to download for the HeyGen app (24 h link, never stored).
    const out = await Promise.all(
      list.map(async (tw) => {
        const { footageKey, ...rest } = tw;
        if (tw.status !== 'failed' || !footageKey) return rest;
        const footageUrl = await this.storage
          .signedDownloadUrl(footageKey, {
            fileName: `${(tw.name || 'avatar').replace(/[^\w.-]+/g, '-')}.${footageKey.split('.').pop() || 'mp4'}`,
            contentType: 'video/mp4',
            expiresInSeconds: 24 * 3600,
          })
          .catch(() => null);
        return { ...rest, footageUrl };
      }),
    );
    return { twins: out };
  }

  /**
   * For each failed twin: a ready private digital-twin look with the same name (made in the HeyGen
   * app) that no other org owns → register it to this org and mark the twin ready. True on a change.
   */
  private async syncHandMadeTwins(organizationId: string, actor: HeygenActor, list: HeygenTwin[]): Promise<boolean> {
    const [looks, owners] = await Promise.all([
      this.call(organizationId, 'list_avatar_looks', [
        { aliases: ['ownership'], value: 'private' },
        { aliases: ['avatar_type', 'avatarType'], value: 'digital_twin' },
        { aliases: ['limit'], value: 50 },
      ], actor.userId).then((r) => pickList(r, ['data', 'items', 'looks'])),
      loadAvatarOwners(this.db, organizationId),
    ]);
    const taken = new Set(list.map((t) => t.groupId).filter((g): g is string => !!g));
    let changed = false;
    // Group name + creation time, read once per group (a look's own name carries " -- 1" suffixes
    // and no date). Only a group made after the failed twin can be its hand-made copy.
    const groups = new Map<string, { name: string; createdMs: number } | null>();
    const groupOf = async (g: string) => {
      if (!groups.has(g)) {
        const r = await this.call(organizationId, 'get_avatar_group', [{ aliases: ['group_id', 'groupId', 'id'], value: g }], actor.userId).catch(() => null);
        const created = Number(pickString(r, ['data.created_at', 'created_at']) ?? (r?.data?.created_at ?? r?.created_at));
        groups.set(g, r ? { name: String(r?.data?.name ?? r?.name ?? ''), createdMs: Number.isFinite(created) ? created * 1000 : 0 } : null);
      }
      return groups.get(g) ?? null;
    };
    for (const tw of list) {
      if (tw.status !== 'failed') continue;
      const since = Date.parse(tw.createdAt) || 0;
      let hit: any = null;
      for (const l of looks as any[]) {
        const g = lookGroupId(l);
        if (
          !g ||
          taken.has(g) ||
          avatarTrainingState(l.status) !== 'completed' ||
          owners.others.groups.has(g) ||
          owners.others.looks.has(lookIdOf(l)) ||
          (!groups.has(g) && groups.size >= 15)
        ) {
          continue;
        }
        const info = await groupOf(g);
        if (info && sameTwinName(info.name, tw.name) && info.createdMs > since) {
          hit = l;
          break;
        }
      }
      if (!hit) continue;
      const g = lookGroupId(hit) as string;
      await registerHeygenAvatar(this.db, { orgId: organizationId, groupId: g, lookId: lookIdOf(hit), name: tw.name, userId: tw.createdBy });
      taken.add(g);
      Object.assign(tw, {
        groupId: g,
        lookId: lookIdOf(hit),
        status: 'completed',
        error: null,
        previewImageUrl: hit.preview_image_url ?? null,
        consentUrl: null,
        consentExpiresAt: null,
      });
      changed = true;
    }
    return changed;
  }

  /**
   * The newest private digital-twin look with this name that no other org owns and no twin of this
   * org already points at (HeyGen
   * lists newest first). Used when HeyGen's create answer did not name the group.
   */
  private async findNewTwin(organizationId: string, name: string, userId: string | null) {
    try {
      const taken = new Set(
        (await this.readTwins(organizationId)).map((t) => t.groupId).filter((g): g is string => !!g),
      );
      const [looks, owners] = await Promise.all([
        this.call(organizationId, 'list_avatar_looks', [
          { aliases: ['ownership'], value: 'private' },
          { aliases: ['avatar_type', 'avatarType'], value: 'digital_twin' },
          { aliases: ['limit'], value: 20 },
        ], userId).then((r) => pickList(r, ['data', 'items', 'looks'])),
        loadAvatarOwners(this.db, organizationId),
      ]);
      const hit = looks.find((l: any) => {
        const g = lookGroupId(l);
        return (
          String(l?.name ?? '').trim() === name.trim() &&
          !!g &&
          !taken.has(g) &&
          !owners.others.groups.has(g) &&
          !owners.others.looks.has(lookIdOf(l))
        );
      });
      const groupId = hit ? lookGroupId(hit) : null;
      return groupId ? { groupId, lookId: lookIdOf(hit) || null } : null;
    } catch (err: any) {
      this.logger.warn(`HeyGen twin lookup for org ${organizationId}: ${err?.message || err}`);
      return null;
    }
  }

  // ---------------------------------------------------------------- photo avatar from one photo

  private photosKey(organizationId: string) {
    return `heygen:photos:${organizationId}`;
  }

  private async readPhotos(organizationId: string): Promise<HeygenPhotoAvatar[]> {
    try {
      const raw = await this.redis.get(this.photosKey(organizationId));
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private async savePhotos(organizationId: string, list: HeygenPhotoAvatar[]) {
    await this.redis.set(this.photosKey(organizationId), JSON.stringify(list.slice(0, 20)), 60 * 24 * 3600);
  }

  /**
   * Stores the portrait for a HeyGen photo avatar (raw JPEG / PNG bytes, up to 10 MB). Checked
   * here: the file type from its bytes and a shorter side of at least 256 px. A photo under
   * HeyGen's 512 px (often a WhatsApp-forwarded one) is enlarged to 512 px on the shorter side.
   */
  async photoUpload(organizationId: string, actor: HeygenActor, file: Buffer | null) {
    await this.assertMayMakeTwin(organizationId, actor);
    const checked = checkPhotoAvatar(file);
    if ('error' in checked) throw new BadRequestException(checked.error);
    let bytes = file as Buffer;
    let { mime, ext, width, height } = checked;
    if (checked.enlarge) {
      const out = await sharp(bytes)
        .rotate()
        .resize(width <= height ? { width: PHOTO_AVATAR_MIN_PX } : { height: PHOTO_AVATAR_MIN_PX })
        .jpeg({ quality: 92 })
        .toBuffer({ resolveWithObject: true })
        .catch(() => null);
      if (!out) throw new BadRequestException('Upload a JPEG or PNG photo');
      bytes = out.data;
      mime = 'image/jpeg';
      ext = 'jpg';
      width = out.info.width;
      height = out.info.height;
    }
    const key = `heygen-photos/${organizationId}/${randomUUID()}.${ext}`;
    await this.storage.uploadBuffer(key, bytes, mime);
    return { key, width, height, sharp: checked.sharp, enlarged: checked.enlarge };
  }

  /**
   * A real HeyGen photo avatar (HeyGen animates the face and lip-syncs it to any script) from one
   * portrait. HeyGen keeps no consent record for photo avatars, so ours (FR-29) is required. The
   * new avatar belongs to this org: on a shared HeyGen account no other org sees it. Training
   * takes a few minutes; photoAvatars() follows it.
   */
  async createPhotoAvatar(
    organizationId: string,
    actor: HeygenActor,
    /** key = photo stored with photoUpload; imageUrl = a public https link (MCP). */
    input: { name: string; key?: string | null; imageUrl?: string | null; consent: boolean; consentId?: string | null },
  ): Promise<HeygenPhotoAvatar> {
    await this.assertMayMakeTwin(organizationId, actor);
    if (input.consent !== true) {
      throw new BadRequestException('Tick the box to confirm the person in the photo agreed');
    }
    const consentRow = await this.usableConsent(organizationId, input.consentId);
    const name = String(input.name || '').trim().slice(0, 60);
    if (!name) throw new BadRequestException('Give the avatar a name');
    let url: string | null = null;
    const link = String(input.imageUrl || '').trim();
    if (link) {
      if (!/^https:\/\/[^\s]+$/i.test(link)) throw new BadRequestException('The photo link must be a public https link');
      url = link;
    } else {
      const key = String(input.key || '');
      if (!key.startsWith(`heygen-photos/${organizationId}/`) || key.includes('..')) {
        throw new BadRequestException('Upload the photo first');
      }
      const stat = await this.storage.statObject(key);
      if (!stat) throw new BadRequestException('Upload the photo first');
      url = await this.storage.signedDownloadUrl(key, {
        fileName: key.split('/').pop() || 'photo.jpg',
        contentType: stat.mimeType || 'image/jpeg',
        expiresInSeconds: 24 * 3600,
      });
      if (!url) throw new ServiceUnavailableException('File storage is not available on this server');
    }
    let created: any;
    try {
      created = await this.call(
        organizationId,
        'create_photo_avatar',
        [
          { aliases: ['name'], value: name },
          { aliases: ['file', 'image', 'photo'], value: { type: 'url', url } },
        ],
        actor.userId,
        { kind: 'photo_avatar' },
      );
    } catch (err: any) {
      this.logger.warn(`HeyGen photo avatar refused for org ${organizationId}: ${err?.message || err}`);
      throw new BadRequestException('HeyGen could not make an avatar from this photo. Use a clear, front-facing photo and try again.');
    }
    const { lookId, groupId } = photoAvatarIds(created);
    const status = avatarTrainingState(
      pickString(created, ['data.avatar_item.status', 'avatar_item.status', 'data.status', 'status']),
    );
    const photo: HeygenPhotoAvatar = {
      name,
      lookId,
      groupId,
      status,
      error: null,
      previewImageUrl: null,
      createdAt: new Date().toISOString(),
      createdBy: actor.userId,
      consentId: consentRow.id,
    };
    await this.database.db
      .update(studioConsents)
      .set({
        meta: sql`jsonb_set(${studioConsents.meta}, '{log}', coalesce(${studioConsents.meta}->'log', '[]'::jsonb) || ${JSON.stringify([{ kind: 'photo_avatar', id: lookId ?? groupId, by: actor.userId, at: photo.createdAt }])}::jsonb)`,
      })
      .where(eq(studioConsents.id, consentRow.id))
      .catch((e) => this.logger.warn(`Consent ${consentRow.id} log not saved: ${(e as Error).message}`));
    // The avatar belongs to this org: on a shared HeyGen account no other org will see it.
    await registerHeygenAvatar(this.db, { orgId: organizationId, groupId, lookId, name, userId: actor.userId }).catch((err) =>
      this.logger.warn(`Could not register HeyGen photo avatar for org ${organizationId}: ${err?.message || err}`),
    );
    await this.savePhotos(organizationId, [photo, ...(await this.readPhotos(organizationId))]);
    await this.redis.del(`heygen:options:${organizationId}`);
    return photo;
  }

  /**
   * Photo avatars started from Leadhood (last 60 days), newest first, with HeyGen's training status
   * read again for the ones still training.
   */
  async photoAvatars(organizationId: string, actor: HeygenActor) {
    await this.assertCanUse(organizationId, actor);
    const list = await this.readPhotos(organizationId);
    let changed = false;
    for (const p of list) {
      if (!p.lookId || p.status === 'completed' || p.status === 'failed') continue;
      try {
        const look = await this.call(
          organizationId,
          'get_avatar_look',
          [{ aliases: ['look_id', 'lookId', 'id', 'avatar_id'], value: p.lookId }],
          actor.userId,
        );
        const status = avatarTrainingState(pickString(look, ['data.status', 'status']));
        const preview = pickString(look, ['data.preview_image_url', 'preview_image_url']);
        const error = pickString(look, ['data.error.message', 'error.message']);
        if (status !== p.status || (preview && preview !== p.previewImageUrl)) {
          p.status = status;
          p.previewImageUrl = preview ?? p.previewImageUrl;
          p.error = status === 'failed' ? error ?? 'HeyGen could not make this avatar' : null;
          changed = true;
        }
      } catch (err: any) {
        this.logger.warn(`HeyGen photo avatar status for org ${organizationId}: ${err?.message || err}`);
      }
    }
    if (changed) {
      await this.savePhotos(organizationId, list);
      // A newly ready look appears in the avatar list: drop the cached list.
      await this.redis.del(`heygen:options:${organizationId}`);
    }
    return { photos: list };
  }

  private async usage(organizationId: string, settings: { monthlyMinuteCap: number | null }) {
    return { minutesThisMonth: await this.minutesThisMonth(organizationId), monthlyMinuteCap: settings.monthlyMinuteCap };
  }

  // ---------------------------------------------------------------- make a video

  /**
   * Checks the request (length, monthly cap) and, unless dryRun, asks HeyGen to make the video.
   * The estimate is from the script length; HeyGen charges by the real length.
   */
  async create(organizationId: string, actor: HeygenActor, input: HeygenVideoInput) {
    const settings = await this.assertCanUse(organizationId, actor);
    const script = String(input.script || '').trim();
    if (!script) throw new BadRequestException('Write the script the avatar should say');
    if (script.length > MAX_SCRIPT_CHARS) {
      throw new BadRequestException(`Keep the script under ${MAX_SCRIPT_CHARS} characters`);
    }
    const lookId = String(input.lookId || '').trim();
    if (!lookId) throw new BadRequestException('Pick an avatar');
    await this.assertLookAllowed(organizationId, actor, lookId);
    const aspect = (input.aspect || '9:16') as HeygenAspect;
    if (!HEYGEN_ASPECTS.includes(aspect)) {
      throw new BadRequestException(`aspect must be one of: ${HEYGEN_ASPECTS.join(', ')}`);
    }
    const title = (input.title || '').trim().slice(0, 120) || script.slice(0, 60);
    const estimatedSeconds = estimateSeconds(script);
    const minutesThisMonth = await this.minutesThisMonth(organizationId);
    const estimate = {
      estimatedSeconds,
      estimatedMinutes: Math.round((estimatedSeconds / 60) * 10) / 10,
      minutesThisMonth,
      monthlyMinuteCap: settings.monthlyMinuteCap,
    };
    if (
      settings.monthlyMinuteCap != null &&
      minutesThisMonth + estimate.estimatedMinutes > settings.monthlyMinuteCap
    ) {
      throw new BadRequestException(
        `This would pass the monthly limit of ${settings.monthlyMinuteCap} HeyGen minutes (${minutesThisMonth} used). Raise it in Settings → Connected Apps.`,
      );
    }
    if (input.dryRun) return { dryRun: true, ...estimate };

    // One paid start at a time per org, so parallel requests can't all pass the monthly limit.
    const lockKey = `heygen:create:${organizationId}`;
    if (!(await this.redis.setIfNotExists(lockKey, '1', 120))) {
      throw new BadRequestException('Another HeyGen video is being started — try again in a moment');
    }
    try {
      const used = await this.minutesThisMonth(organizationId);
      if (settings.monthlyMinuteCap != null && used + estimate.estimatedMinutes > settings.monthlyMinuteCap) {
        throw new BadRequestException(
          `This would pass the monthly limit of ${settings.monthlyMinuteCap} HeyGen minutes (${used} used). Raise it in Settings → Connected Apps.`,
        );
      }
      // Reserve the row first: it counts toward the limit even if HeyGen's answer gets lost.
      const heygen = { videoId: '', lookId, voiceId: input.voiceId || null, title, script, estimatedSeconds };
      const [row] = await this.db
        .insert(marketingVideos)
        .values({
          organizationId,
          template: 'heygen',
          aspect,
          status: 'rendering',
          startedAt: new Date(),
          createdBy: actor.userId,
          options: { heygen },
        })
        .returning();
      let created: any;
      try {
        created = await this.call(
          organizationId,
          'create_video_from_avatar',
          [
            { aliases: ['avatar_id', 'avatar_look_id', 'look_id', 'avatar', 'talking_photo_id'], value: lookId },
            { aliases: ['script', 'text', 'input_text'], value: script },
            { aliases: ['voice_id'], value: input.voiceId || undefined },
            { aliases: ['aspect_ratio'], value: aspect },
            { aliases: ['resolution'], value: '1080p' },
            { aliases: ['title'], value: title },
          ],
          actor.userId,
          { estimatedSeconds, aspect, marketingVideoId: row.id },
        );
      } catch (err: any) {
        const timedOut = err?.name === 'TimeoutError' || /timeout|aborted/i.test(err?.message || '');
        await this.db
          .update(marketingVideos)
          .set({
            status: 'failed',
            error: timedOut
              ? 'HeyGen did not answer in time — the video may still be made; check HeyGen before trying again'
              : `HeyGen refused: ${err?.message || 'unknown error'}`.slice(0, 500),
            finishedAt: new Date(),
            updatedAt: new Date(),
            // A clear refusal cost nothing; a lost answer might have, so it keeps counting.
            options: { heygen: { ...heygen, notCharged: !timedOut } },
          })
          .where(eq(marketingVideos.id, row.id));
        if (/avatar_consent_required|requires consent/i.test(err?.message || '')) {
          // Make a fresh consent link (the first one lasts 24 h) so the person can agree right away.
          await this.renewConsentLink(organizationId, actor, String(err?.message || '')).catch((e) =>
            this.logger.warn(`Consent link not renewed for org ${organizationId}: ${e?.message || e}`),
          );
          throw new BadRequestException(
            'This avatar still needs the person in it to give consent in HeyGen. A new consent link is ready in the screen where you made the avatar from a video: they open it and agree within 24 hours, then try again.',
          );
        }
        throw new BadRequestException(
          timedOut
            ? 'HeyGen did not answer in time. The video may still appear in HeyGen — check there before trying again.'
            : `HeyGen could not start the video: ${err?.message || 'unknown error'}`,
        );
      }
      const videoId = pickString(created, ['video_id', 'id', 'data.video_id', 'video.id']);
      if (!videoId) {
        await this.db
          .update(marketingVideos)
          .set({
            status: 'failed',
            error: 'HeyGen did not return a video id — check HeyGen before trying again',
            finishedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(marketingVideos.id, row.id));
        throw new BadRequestException('HeyGen did not return a video id — check the video in HeyGen before trying again');
      }
      const [video] = await this.db
        .update(marketingVideos)
        .set({ options: { heygen: { ...heygen, videoId } }, updatedAt: new Date() })
        .where(eq(marketingVideos.id, row.id))
        .returning();
      this.eventEmitter?.emit('social.video.updated', {
        organizationId,
        videoId: video.id,
        status: 'rendering',
        template: 'heygen',
        action: 'rendering',
      });
      return { dryRun: false, ...estimate, video };
    } finally {
      await this.redis.del(lockKey);
    }
  }

  /** The org's content language (Social → AI planner) as a script language. */
  async contentLanguage(organizationId: string): Promise<ScriptLanguage> {
    const [row] = await this.db
      .select({ strategy: socialContentProfiles.strategy })
      .from(socialContentProfiles)
      .where(eq(socialContentProfiles.organizationId, organizationId))
      .limit(1);
    return scriptLanguageFrom((row?.strategy as { language?: string } | undefined)?.language);
  }

  // ---------------------------------------------------------------- AI script

  /**
   * Writes the spoken script from the org's real data (business profile + one product and/or
   * the owner's idea). Runs on the "Video scripts" AI model (Settings → AI; falls back to the
   * marketing model) and counts toward the marketing AI monthly budget. A script that mentions
   * a number not in the facts is rewritten once; if it still does, the warning comes back.
   */
  async writeScript(
    organizationId: string,
    input: {
      productId?: string | null;
      idea?: string | null;
      language?: ScriptLanguage;
      seconds?: number;
      mentionPrice?: boolean;
      /** The owner's own style rules (auto plan), placed in the system prompt. */
      instructions?: string | null;
    },
  ) {
    // No language given: the org's Content language (the same one posts are written in).
    const language = (input.language || (await this.contentLanguage(organizationId))) as ScriptLanguage;
    if (!SCRIPT_LANGUAGES.includes(language)) {
      throw new BadRequestException(`language must be one of: ${SCRIPT_LANGUAGES.join(', ')}`);
    }
    const seconds = Number(input.seconds) || 30;
    if (!(SCRIPT_SECONDS as readonly number[]).includes(seconds)) {
      throw new BadRequestException(`seconds must be one of: ${SCRIPT_SECONDS.join(', ')}`);
    }
    const idea = (input.idea || '').trim().slice(0, 600) || null;
    if (!input.productId && !idea) {
      throw new BadRequestException('Pick a product or write what the video should be about');
    }
    await this.marketing.assertBudget(organizationId);

    const [profile] = await this.db
      .select({
        companyName: businessProfiles.companyName,
        industry: businessProfiles.industry,
        description: businessProfiles.description,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    let product: ScriptFacts['product'] = null;
    if (input.productId) {
      const [p] = await this.db
        .select({
          name: products.name,
          description: products.description,
          basePrice: products.basePrice,
          currency: products.currency,
          unit: products.unit,
          pricingType: products.pricingType,
          metadata: products.metadata,
          category: productCategories.name,
        })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .where(and(eq(products.organizationId, organizationId), eq(products.id, input.productId)))
        .limit(1);
      if (!p) throw new NotFoundException('Product not found');
      const details: Record<string, string> = {};
      // Never internal numbers; prices only when the owner allows them.
      const internal = /cost|purchase|margin|vendor|supplier|buying|landed|profit/i;
      const priceLike = /price|rate|mrp|discount|offer/i;
      for (const [k, v] of Object.entries((p.metadata as Record<string, unknown>) ?? {})) {
        if (internal.test(k) || (!input.mentionPrice && priceLike.test(k))) continue;
        // System fields (ids, timestamps, links, form state) say nothing to a buyer.
        if (/(^|_)(id|ids|uuid)$|^(id|created_at|updated_at|deleted_at)$|image|photo|url|link|^form_|status|^show_/i.test(k)) continue;
        if ((typeof v === 'string' && v.trim() && v.length <= 120) || typeof v === 'number') {
          details[k.replace(/_/g, ' ')] = String(v).trim();
        }
      }
      const amount = Number(p.basePrice);
      product = {
        name: p.name,
        category: p.category,
        description: p.description,
        price:
          amount > 0
            ? `${p.currency} ${amount}${p.pricingType === 'unit' && p.unit ? ` per ${p.unit}` : ''}`
            : null,
        details,
      };
    }
    const facts: ScriptFacts = {
      business: {
        name: profile?.companyName || 'our business',
        description: profile?.description,
        industry: profile?.industry,
      },
      product,
      idea,
    };
    const mentionPrice = !!input.mentionPrice;
    const known = factsText(facts, mentionPrice);

    const ask = async (feedback?: string) => {
      try {
        return await this.ai.generateStructured<{ title: string; script: string }>(
          organizationId,
          MARKETING_OPS.videoScript,
          scriptUserPrompt(facts, { seconds, mentionPrice }, feedback),
          SCRIPT_SCHEMA,
          scriptSystemPrompt(language, input.instructions),
        );
      } catch (err) {
        if (err instanceof HttpException) throw err;
        this.logger.warn(`Video script AI call failed: ${(err as Error).message}`);
        throw new ServiceUnavailableException(
          'The AI did not respond. Check Settings → AI (provider, key and the Video scripts model), then try again.',
        );
      }
    };
    let out = await ask();
    let script = cleanScript(out?.script || '');
    let invented = unknownNumbers(script, known);
    if (invented.length) {
      out = await ask(
        `Remove these numbers, they are not in the facts: ${invented.join(', ')}. Do not add any other number that is not in the facts.`,
      );
      script = cleanScript(out?.script || '');
      invented = unknownNumbers(script, known);
    }
    if (!script) throw new ServiceUnavailableException('The AI returned an empty script — try again');
    return {
      title: (out?.title || '').trim().slice(0, 60) || (product?.name ?? 'Video'),
      script: script.slice(0, MAX_SCRIPT_CHARS),
      estimatedSeconds: estimateSeconds(script),
      targetSeconds: seconds,
      language,
      // Numbers the AI used that are not in your data: check them before making the video.
      unverifiedNumbers: invented,
    };
  }

  // ---------------------------------------------------------------- poller

  /** Worker: checks rendering HeyGen videos and saves finished ones into Marketing Materials. */
  async pollRendering(limit = 20): Promise<void> {
    const rows = await this.db
      .select()
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.template, 'heygen'),
          eq(marketingVideos.status, 'rendering'),
          lt(marketingVideos.updatedAt, new Date(Date.now() - 45_000)),
        ),
      )
      .orderBy(marketingVideos.updatedAt)
      .limit(limit);
    for (const row of rows) {
      await this.pollOne(row).catch((err) =>
        this.logger.warn(`HeyGen video ${row.id} check failed: ${(err as Error).message}`),
      );
    }
  }

  private async finish(id: string, set: Partial<typeof marketingVideos.$inferInsert>) {
    const [updated] = await this.db
      .update(marketingVideos)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(marketingVideos.id, id), eq(marketingVideos.status, 'rendering')))
      .returning();
    if (updated) {
      this.eventEmitter?.emit('social.video.updated', {
        organizationId: updated.organizationId,
        videoId: updated.id,
        status: updated.status,
        template: updated.template,
        action: updated.status,
        materialId: updated.materialId,
      });
    }
  }

  private async pollOne(row: typeof marketingVideos.$inferSelect): Promise<void> {
    const h = row.options?.heygen;
    if (!h?.videoId) {
      // create() fills the id right after HeyGen answers; don't race a fresh row.
      if (row.createdAt.getTime() > Date.now() - 5 * 60_000) return;
      return this.finish(row.id, { status: 'failed', error: 'Missing HeyGen video id', finishedAt: new Date() });
    }
    // Touch first so a slow check isn't picked again by the next scan.
    await this.db.update(marketingVideos).set({ updatedAt: new Date() }).where(eq(marketingVideos.id, row.id));
    let raw: any;
    try {
      raw = await this.call(row.organizationId, 'get_video', [{ aliases: ['video_id', 'id'], value: h.videoId }], null);
    } catch (err) {
      if ((row.startedAt?.getTime() ?? row.createdAt.getTime()) < Date.now() - GIVE_UP_MS) {
        return this.finish(row.id, {
          status: 'failed',
          error: `Could not get the video from HeyGen: ${(err as Error).message}`.slice(0, 500),
          finishedAt: new Date(),
        });
      }
      throw err;
    }
    // Some envelopes keep the video under `data`.
    const detail =
      raw && typeof raw === 'object' && raw.status === undefined && raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
        ? raw.data
        : raw;
    const state = videoState(detail?.status);
    if (state === 'failed') {
      const why = pickString(detail, ['failure_message', 'error.message', 'error']) || 'HeyGen could not make this video';
      return this.finish(row.id, {
        status: 'failed',
        error: why.slice(0, 500),
        finishedAt: new Date(),
        options: { ...row.options, heygen: { ...h, notCharged: true } },
      });
    }
    if (state !== 'completed') {
      if ((row.startedAt?.getTime() ?? row.createdAt.getTime()) < Date.now() - GIVE_UP_MS) {
        return this.finish(row.id, {
          status: 'failed',
          error: 'HeyGen is taking too long — the video may still appear in your HeyGen account',
          finishedAt: new Date(),
        });
      }
      return;
    }
    const url = pickString(detail, ['video_url', 'url', 'download_url']);
    if (!url || !url.startsWith('https://')) {
      return this.finish(row.id, { status: 'failed', error: 'HeyGen gave no download link', finishedAt: new Date() });
    }
    const fileName = `heygen-${row.aspect.replace(':', 'x')}-${Date.now()}.mp4`;
    const key = this.storage.buildObjectKey(
      'products',
      row.organizationId,
      'marketing',
      this.storage.buildUniqueFileName(fileName, 'video/mp4'),
    );
    let buffer: Buffer;
    let uploaded: { key?: string; publicUrl?: string | null };
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const size = Number(res.headers.get('content-length') || 0);
      if (size > MAX_VIDEO_BYTES) {
        return this.finish(row.id, { status: 'failed', error: 'Video is larger than 500 MB', finishedAt: new Date() });
      }
      buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > MAX_VIDEO_BYTES) {
        return this.finish(row.id, { status: 'failed', error: 'Video is larger than 500 MB', finishedAt: new Date() });
      }
      uploaded = await this.storage.uploadBuffer(key, buffer, 'video/mp4');
    } catch (err) {
      // Give up after a few tries instead of downloading a big file every minute.
      const attempts = (h.downloadAttempts ?? 0) + 1;
      if (attempts >= MAX_DOWNLOAD_ATTEMPTS) {
        return this.finish(row.id, {
          status: 'failed',
          error: `Could not save the HeyGen video (${(err as Error).message}) — it is still in your HeyGen account`.slice(0, 500),
          finishedAt: new Date(),
        });
      }
      await this.db
        .update(marketingVideos)
        .set({ options: { ...row.options, heygen: { ...h, downloadAttempts: attempts } } })
        .where(eq(marketingVideos.id, row.id));
      throw err;
    }
    const duration = Number(detail?.duration);
    const seconds = Number.isFinite(duration) && duration > 0 ? duration : h.estimatedSeconds;
    const [material] = await this.db
      .insert(marketingMaterials)
      .values({
        organizationId: row.organizationId,
        name: h.title.slice(0, 255),
        description: h.script.slice(0, 1000),
        mediaType: 'video',
        url: uploaded.publicUrl || this.storage.getPublicUrl(key),
        storageKey: uploaded.key || key,
        fileName,
        mimeType: 'video/mp4',
        fileSize: buffer.length,
        tags: ['heygen', 'avatar-video', row.aspect],
        createdBy: row.createdBy,
      })
      .returning({ id: marketingMaterials.id });
    await this.finish(row.id, {
      status: 'done',
      materialId: material.id,
      durationSeconds: String(seconds),
      error: null,
      finishedAt: new Date(),
    });
    // Automatic captions (Caption settings): a captioned copy follows by itself. Never throws.
    await this.captions.maybeAuto(row);
  }

  /**
   * Recent HeyGen videos of the org (the Videos tab lists all kinds together), with their
   * captioned copies: a copy has captions = true and sourceVideoId = the HeyGen video it came from.
   */
  async list(organizationId: string, limit = 20) {
    const rows = await this.db
      .select({
        id: marketingVideos.id,
        template: marketingVideos.template,
        aspect: marketingVideos.aspect,
        status: marketingVideos.status,
        error: marketingVideos.error,
        options: marketingVideos.options,
        durationSeconds: marketingVideos.durationSeconds,
        materialId: marketingVideos.materialId,
        createdAt: marketingVideos.createdAt,
      })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          inArray(marketingVideos.template, ['heygen', 'heygen_captions']),
        ),
      )
      .orderBy(desc(marketingVideos.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
    return rows.map((r) => ({
      ...r,
      captions: r.template === 'heygen_captions',
      sourceVideoId: r.options?.captions?.sourceVideoId ?? null,
    }));
  }
}
