import { STUDIO_TRUST_ERRORS } from '../studio-trust.messages.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  HEYGEN_PLATFORM_ERROR,
  HeygenPlatformClient,
  heygenDimension,
} from '../providers/heygen-platform.client.js';
import { StudioImpersonationService } from '../studio-impersonation.service.js';
import {
  scriptAiSceneTexts,
  scriptLineTexts,
} from '../studio-impersonation.util.js';
import { Queue } from 'bullmq';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RedisService } from '../../../core/redis/redis.service.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { toolResultJson } from '../../connected-apps/connected-apps.util.js';
import { McpAppClient } from '../../connected-apps/mcp-app.client.js';
import { buildToolArgs, pickList, pickString } from '../../heygen-videos/heygen-videos.util.js';
import {
  claimOwnerLooks,
  filterOwnLooks,
  isLookUsable,
  isPaidSharedConnection,
  isSharedConnection,
  loadAvatarOwners,
  type AvatarOwnerSets,
} from '../../heygen-videos/heygen-avatar-owners.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { downloadClipToTempFile } from '../providers/video-provider.http.js';
import { isTransientProviderError } from '../providers/video-provider.http.js';
import { isRemoteId, safeHttpsUrl } from '../providers/video-provider.util.js';
import { probeMedia, runFfmpeg } from '../render/ffmpeg-runner.js';
import { voiceSampleExtension, voiceSampleMime, voiceSampleProblem } from '../studio-voice.util.js';
import { narrationText } from '../tts/tts.util.js';
import { StudioNarrationService } from '../studio-narrate.service.js';
import {
  STUDIO_JOBS,
  STUDIO_MAX_TAKE_SECONDS,
  STUDIO_OPS,
  STUDIO_QUEUE,
  studioAiDryRun,
  type StudioScript,
} from '../studio.types.js';
import { discardTtsAudio, makeTtsTempDir } from '../tts/tts-provider.interface.js';
import {
  avatarTakePrefix,
  VideoStudioService,
  type StudioActor,
} from '../video-studio.service.js';
import { STOCK_AVATAR_IDS, BACKGROUND_IDS } from './avatar-take.util.js';
import { AvatarRenderService } from './render/avatar-render.service.js';
import {
  AVATAR_AUDIO_LINK_SECONDS,
  AVATAR_CLIP_MAX_POLLS,
  AVATAR_CLIP_POLL_MS,
  avatarClipBusy,
  avatarClipView,
  consentGroupId,
  heygenAspect,
  isAvatarConsentError,
  heygenCreatedVideoId,
  heygenLooks,
  heygenSpeechResult,
  heygenVideoResult,
  parseAvatarClipInput,
  sceneTimes,
  scenesForLines,
  spokenLines,
  avatarClipEstimateSeconds,
  type AvatarClipScenePart,
  type AvatarClipState,
  type HeygenLook,
  trimScriptForTest,
} from './studio-avatar-clip.util.js';
import { cutNarration, joinScenes } from './studio-avatar-scenes.ffmpeg.js';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';

/** Shown when HeyGen refuses a private avatar whose person has not agreed yet. */
const AVATAR_CONSENT_ERROR =
  'This avatar still needs the consent of the person in it. They open the consent link, agree in HeyGen, then make the clip again.';

const APP = 'heygen';
const DETAILS = { source: 'video_studio_presenter' };
const STATE_TTL_S = 7 * 24 * 3600;
const JOB_KEEP = { removeOnComplete: 100, removeOnFail: 200 };

/** The person's own recording of the script (avatar videos), kept with the project for 30 days. */
const ownVoiceKey = (org: string, project: string) => `vs:avatar:ownvoice:${org}:${project}`;
const OWN_VOICE_TTL_S = 30 * 24 * 3600;
/** The avatar's own HeyGen voice reads the script (a digital twin's trained voice), not the AI voice. */
const avatarVoiceKey = (org: string, project: string) => `vs:avatar:heygenvoice:${org}:${project}`;
interface AvatarVoice {
  voiceId: string;
  lookId: string | null;
  at: string;
}
interface OwnVoice {
  key: string;
  mime: string;
  durationMs: number;
  at: string;
}

const stateKey = (org: string, project: string) =>
  `vs:avatar:clip:${org}:${project}`;

export interface StudioAvatarClipJobData {
  orgId: string;
  projectId: string;
  userId: string | null;
  role?: string | null;
}

type Wanted = Array<{ aliases: string[]; value: unknown }>;

/**
 * Avatar videos: the presenter clip made on the server from the project's narration (the Studio
 * voice, lip-synced). Source `heygen`: a real-looking presenter from the org's HeyGen Connected App
 * (OAuth MCP only, paid from the HeyGen plan; asked once, never retried). Source `studio`: the free
 * stock cartoon presenter, rendered headless. The clip becomes the project's avatar take, so the
 * AI edit puts screens over parts of it and the presenter shows between them.
 */
@Injectable()
export class StudioAvatarClipService {
  private readonly logger = new Logger(StudioAvatarClipService.name);

  constructor(
    private readonly studio: VideoStudioService,
    private readonly narration: StudioNarrationService,
    private readonly storage: StorageService,
    private readonly redis: RedisService,
    private readonly renderer: AvatarRenderService,
    @InjectQueue(STUDIO_QUEUE) private readonly queue: Queue,
    @Optional() private readonly mcp?: McpAppClient,
    @Optional() private readonly platform?: HeygenPlatformClient,
    @Optional()
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai?: AiCoreService,
    @Optional() private readonly lookalike?: StudioImpersonationService,
    @Optional() private readonly database?: DatabaseService,
  ) {}

  // ---------------------------------------------------------------- state

  private async load(
    orgId: string,
    projectId: string,
  ): Promise<AvatarClipState | null> {
    const raw = await this.redis.get(stateKey(orgId, projectId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as AvatarClipState;
    } catch {
      return null;
    }
  }

  private async save(orgId: string, projectId: string, state: AvatarClipState) {
    state.updatedAt = new Date().toISOString();
    await this.redis.set(
      stateKey(orgId, projectId),
      JSON.stringify(state),
      STATE_TTL_S,
    );
  }

  private async fail(
    orgId: string,
    projectId: string,
    state: AvatarClipState,
    msg: string,
  ) {
    if (msg !== AVATAR_CONSENT_ERROR) state.consentUrl = null;
    // Nothing was charged for a failed clip: free its credit hold now (not after 20 min).
    await this.releaseCreditHold(orgId, state);
    state.status = 'failed';
    state.error = msg.slice(0, 400);
    await this.save(orgId, projectId, state).catch(() => undefined);
    await this.studio.emitCurrent(orgId, projectId).catch(() => undefined);
  }

  private async releaseCreditHold(orgId: string, state: AvatarClipState) {
    if (!state.creditHoldId) return;
    await this.ai?.releaseStudioReservation(orgId, STUDIO_OPS.aiVideo, state.creditHoldId).catch(() => undefined);
    state.creditHoldId = null;
  }

  // ---------------------------------------------------------------- HeyGen

  /** A new HeyGen consent link (24 h) for the avatar group named in a consent error, or null. */
  private async consentLink(orgId: string, errorText: string, platform: boolean): Promise<string | null> {
    const groupId = consentGroupId(errorText);
    if (!groupId) return null;
    const raw = await this.call(
      orgId,
      'create_avatar_consent',
      [{ aliases: ['groupId', 'group_id', 'avatar_group_id'], value: groupId }],
      platform,
    );
    const url = pickString(raw, ['url', 'consent_url', 'consentUrl', 'data.url', 'data.consent_url']);
    return url && safeHttpsUrl(url) ? url.slice(0, 2000) : null;
  }

  async heygenConnected(orgId: string): Promise<boolean> {
    return (await this.heygenMode(orgId)) !== null;
  }

  /**
   * Whose HeyGen makes the clip: the org's own connection ('org', always first), Leadhood's
   * business account ('platform', FR-24, when Super Admin switched it on; charged in credits),
   * or none.
   */
  async heygenMode(orgId: string): Promise<'org' | 'platform' | null> {
    if (studioAiDryRun()) return null;
    if (this.mcp) {
      const conn = await this.mcp.connection(orgId, APP).catch(() => null);
      if (conn && conn.status === 'active' && conn.enabled === true)
        return 'org';
    }
    if (this.platform && (await this.platform.available())) return 'platform';
    return null;
  }

  private async call(
    orgId: string,
    tool: string,
    wanted: Wanted,
    platform = false,
  ): Promise<any> {
    if (platform && this.platform) return this.platform.call(tool, wanted);
    if (!this.mcp)
      throw new Error(
        'HeyGen is not connected. Connect it in Settings → Connected Apps.',
      );
    const schema = await this.mcp.toolSchema(orgId, APP, tool);
    const result = await this.mcp.callTool(
      orgId,
      APP,
      tool,
      buildToolArgs(schema, wanted),
      {
        userId: null,
        details: DETAILS,
      },
    );
    return toolResultJson(result);
  }

  /** This org's avatar registrations and whether the HeyGen account it uses is shared. */
  private async lookOwners(
    orgId: string,
    platform: boolean,
  ): Promise<{ owners: AvatarOwnerSets | null; shared: boolean; paidShared: boolean }> {
    const conn = platform
      ? null
      : await this.mcp?.connection(orgId, APP).catch(() => null);
    const shared = platform || isSharedConnection(conn, orgId);
    // A sister org's account (same owner) is paid by its own HeyGen plan: no credits.
    const paidShared = !platform && isPaidSharedConnection(conn, orgId);
    const owners = this.database
      ? await loadAvatarOwners(this.database.db, orgId)
      : null;
    return { owners, shared, paidShared };
  }

  /** The presenters to pick from: HeyGen's (own first, then stock) when connected, and the free ones. */
  async presenters(orgId: string) {
    await this.studio.assertAvatarEnabled(orgId);
    const mode = await this.heygenMode(orgId);
    const connected = mode !== null;
    const platform = mode === 'platform';
    let looks: HeygenLook[] = [];
    let heygenError: string | null = null;
    if (connected) {
      // On a HeyGen account shared by many orgs (another org's connection, or Leadhood's platform
      // account), "own" presenters are only those made for this org.
      const { owners, shared } = await this.lookOwners(orgId, platform);
      for (const ownership of ['private', 'public'] as const) {
        try {
          const raw = await this.call(
            orgId,
            'list_avatar_looks',
            [
              { aliases: ['ownership'], value: ownership },
              { aliases: ['limit'], value: 40 },
            ],
            platform,
          );
          const list = pickList(raw, ['data', 'looks', 'items', 'avatars']);
          // The org that owns the connection claims its unregistered avatars (so they never leak).
          if (ownership === 'private' && owners && !shared && this.database) {
            await claimOwnerLooks(this.database.db, orgId, list, owners).catch(() => 0);
          }
          looks = looks.concat(
            heygenLooks(
              ownership === 'private'
                ? owners
                  ? filterOwnLooks(list, owners, shared)
                  : shared
                    ? []
                    : list
                : list,
              ownership === 'private',
            ),
          );
        } catch (err) {
          heygenError = platform
            ? STUDIO_TRUST_ERRORS.platformLooks
            : 'HeyGen did not list its presenters. Try again in a minute.';
          this.logger.warn(
            `HeyGen looks (${ownership}) for ${orgId}: ${(err as Error).message}`,
          );
        }
      }
    }
    return {
      // platform: made on Leadhood's account, charged in credits (the UI does not name the provider).
      heygen: {
        connected,
        platform,
        looks: looks.slice(0, 80),
        error: heygenError,
      },
      studio: { stockIds: STOCK_AVATAR_IDS, backgrounds: BACKGROUND_IDS },
      connectPage: '/dashboard/settings/organization/connected-apps',
    };
  }

  // ---------------------------------------------------------------- start / status

  async status(orgId: string, projectId: string) {
    await this.studio.assertAvatarEnabled(orgId);
    await this.studio.getProject(orgId, projectId);
    const state = await this.load(orgId, projectId);
    const view = avatarClipView(state);
    // The last test clip, to watch in the browser (a short-lived link).
    const testUrl = state?.testKey
      ? await this.storage
          .signedDownloadUrl(state.testKey, { fileName: 'test-clip.mp4', contentType: 'video/mp4', expiresInSeconds: 3600 })
          .catch(() => null)
      : null;
    return { ...view, testUrl: testUrl ?? null };
  }

  /**
   * Listen first: the script read by the video's voice (word fixes applied), as audio only. Cheap
   * and quick, so wrong words and the voice can be fixed before a lip-sync clip is made.
   */
  async listen(orgId: string, actor: StudioActor, projectId: string) {
    const { project, voice } = await this.studio.presenterClipContext(orgId, projectId, actor);
    // Listen only plays the audio: no paid speech-to-text for word times.
    const speech = await this.speech(orgId, project, voice, null, false);
    try {
      await this.studio.addProjectCost(orgId, projectId, speech.costUsd);
      const ext = speech.mime.includes('wav') ? 'wav' : 'mp3';
      const key = this.storage.buildObjectKey('studio', orgId, projectId, `voice-listen.${ext}`);
      await this.storage.uploadFile(key, speech.audioPath, speech.mime);
      const url = await this.audioLink(key, speech.mime);
      return { url, durationMs: speech.durationMs, words: speech.words.length };
    } finally {
      await discardTtsAudio(speech.audioPath);
    }
  }

  async start(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    input: unknown,
  ) {
    const parsed = parseAvatarClipInput(input);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const v = parsed.value;
    // Checks the project (avatar video, script, not busy) and the voice before anything is queued.
    const { project } = await this.studio.presenterClipContext(
      orgId,
      projectId,
      actor,
    );
    // FR-30: no real celebrity / politician look-alike; checked before anything is spent.
    await this.lookalike?.assertAllowed(orgId, {
      visuals: scriptAiSceneTexts(project.script),
      speech: [project.title, ...scriptLineTexts(project.script)],
    });
    const current = await this.load(orgId, projectId);
    if (avatarClipBusy(current)) {
      throw new ConflictException(
        'A presenter clip is already being made for this video.',
      );
    }
    if (v.scenes) {
      // More than one avatar: the scenes must cover the script's lines exactly.
      const lineCount = spokenLines(project.script).length;
      const covered = v.scenes.reduce((a, s) => a + s.lines, 0);
      if (covered !== lineCount) {
        throw new BadRequestException(
          'The avatar scenes do not match the script lines. Open the script step and check the avatar of each scene.',
        );
      }
    }
    const heygenLookIds = [
      ...(v.source === 'heygen' && v.lookId ? [v.lookId] : []),
      ...(v.scenes ?? []).filter((s) => s.source === 'heygen' && s.lookId).map((s) => s.lookId as string),
    ];
    let platform = false;
    let sharedAccount = false;
    let creditHoldId: string | null = null;
    if (heygenLookIds.length) {
      const mode = await this.heygenMode(orgId);
      if (!mode) {
        throw new BadRequestException(
          'HeyGen is not connected. Connect it in Settings → Connected Apps, or pick the free Studio presenter.',
        );
      }
      platform = mode === 'platform';
      // A private avatar of another org on a shared HeyGen account may not be used here (the same
      // rule as the presenter list: registered elsewhere, or unregistered on a shared account).
      const { owners, shared, paidShared } = await this.lookOwners(orgId, platform);
      // Another org's connection (platform-shared): Leadhood's HeyGen plan pays, so it is charged
      // in credits like the platform account. A sister org's (same owner) is not.
      sharedAccount = paidShared;
      if (owners) {
        let privateLooks: any[] = [];
        try {
          privateLooks = pickList(
            await this.call(
              orgId,
              'list_avatar_looks',
              [
                { aliases: ['ownership'], value: 'private' },
                { aliases: ['limit'], value: 100 },
              ],
              platform,
            ),
            ['data', 'looks', 'items', 'avatars'],
          );
        } catch {
          privateLooks = [];
        }
        for (const lookId of heygenLookIds) {
          if (!isLookUsable(lookId, privateLooks, owners, shared)) {
            throw new BadRequestException(
              'This avatar belongs to another organization',
            );
          }
        }
      }
      if (platform || sharedAccount) {
        if (!v.confirm) {
          throw new BadRequestException({
            message: STUDIO_TRUST_ERRORS.platformConfirm,
            code: 'studio_heygen_confirm_needed',
          });
        }
        // Credits / spend caps before anything is asked for: held for the clip's own length (the
        // test seconds, else the script), not a flat minute, and freed again if the clip fails.
        const estimate = (await this.platform?.usdFor(avatarClipEstimateSeconds(project.script, v.testSeconds))) ?? 1;
        creditHoldId = `avatar-clip-${projectId}-${Date.now()}`;
        try {
          await this.ai?.assertStudioSpendAllowed(
            orgId,
            estimate,
            STUDIO_OPS.aiVideo,
            { reservationId: creditHoldId },
          );
        } catch (err) {
          // A USD cap may refuse after the credits were held: free them.
          await this.ai?.releaseStudioReservation(orgId, STUDIO_OPS.aiVideo, creditHoldId).catch(() => undefined);
          throw err;
        }
      } else if (!v.confirm) {
        throw new BadRequestException({
          message:
            'A HeyGen presenter clip uses your HeyGen plan credits. Send confirm=true to make it.',
          code: 'studio_heygen_confirm_needed',
        });
      }
    }
    // A HeyGen avatar on the org's own account speaks in its own voice unless the AI voice was picked.
    if (v.source === 'heygen' && !v.scenes && !platform && !sharedAccount) {
      await this.defaultAvatarVoice(orgId, projectId, v.lookId);
    }
    const now = new Date().toISOString();
    const state: AvatarClipState = {
      status: 'queued',
      source: v.source,
      lookId: v.lookId,
      stockId: v.stockId,
      backgroundId: v.backgroundId,
      testSeconds: v.testSeconds,
      testKey: current?.testKey ?? null,
      scenes: v.scenes,
      parts: null,
      heygenVideoId: null,
      platform,
      sharedAccount,
      creditHoldId,
      polls: 0,
      error: null,
      startedBy: actor?.userId ?? null,
      startedAt: now,
      updatedAt: now,
    };
    await this.save(orgId, projectId, state);
    const data: StudioAvatarClipJobData = {
      orgId,
      projectId,
      userId: actor?.userId ?? null,
      role: actor?.role ?? null,
    };
    try {
      await this.queue.add(STUDIO_JOBS.avatarClip, data, {
        ...JOB_KEEP,
        jobId: `studio-avatar-clip-${projectId}-${Date.now()}`,
      });
    } catch (err) {
      await this.fail(
        orgId,
        projectId,
        state,
        'The presenter clip could not be queued. Try again.',
      );
      throw err;
    }
    return avatarClipView(state);
  }

  // ---------------------------------------------------------------- queue steps

  /** Queue step `avatar-clip`: the narration, then the cartoon render or the HeyGen request. */
  async runMake(data: StudioAvatarClipJobData): Promise<unknown> {
    const { orgId, projectId } = data;
    const actor: StudioActor = { userId: data.userId, role: data.role ?? null };
    const state = await this.load(orgId, projectId);
    if (!state || state.status !== 'queued') return { skipped: true };
    let audioPath: string | null = null;
    try {
      state.status = 'voicing';
      await this.save(orgId, projectId, state);
      await this.studio.emitCurrent(orgId, projectId).catch(() => undefined);
      const { project, voice } = await this.studio.presenterClipContext(
        orgId,
        projectId,
        actor,
      );
      // Again right before the voice is made (the pick at start may have been lost, e.g. a
      // restart between start and make): a HeyGen avatar speaks in its own voice by default.
      if (state.source === 'heygen' && !state.scenes && !state.platform && !state.sharedAccount) {
        await this.defaultAvatarVoice(orgId, projectId, state.lookId ?? null);
      }
      // A test clip speaks only the first few seconds of the script.
      const spoken = state.testSeconds
        ? { ...project, script: trimScriptForTest(project.script as { lines?: Array<{ text: string }> } | null, state.testSeconds) }
        : project;
      // A single HeyGen avatar gets exact word times only after HeyGen made the clip (finish), so a
      // clip HeyGen refuses (consent, quota) costs no speech-to-text credits; a test never needs them.
      // The Studio presenter and avatar scenes need them now (lip sync, scene cuts).
      const alignNow = !(state.source === 'heygen' && !state.scenes?.length);
      const speech = await this.speech(orgId, spoken as typeof project, voice, state.testSeconds ?? null, alignNow);
      audioPath = speech.audioPath;
      await this.studio.addProjectCost(orgId, projectId, speech.costUsd);
      state.words = speech.words.map((w) => ({
        text: w.text,
        startMs: w.startMs,
        endMs: w.endMs,
      }));
      state.durationMs = speech.durationMs;

      // More than one avatar: a clip per scene, joined under the whole narration.
      if (state.scenes?.length) {
        return await this.makeScenes(data, actor, state, {
          aspect: project.aspect,
          title: project.title,
          lines: spokenLines(spoken.script),
          audioPath: speech.audioPath,
          mime: speech.mime,
        });
      }

      if (state.source === 'studio') {
        state.status = 'rendering';
        await this.save(orgId, projectId, state);
        const out = await this.renderer.render(
          {
            aspect: heygenAspect(project.aspect),
            quality: 'fullhd',
            avatarId: state.stockId || 'aarav',
            backgroundId: state.backgroundId || 'studio',
            durationMs: speech.durationMs,
            words: state.words,
          },
          await readFile(speech.audioPath),
        );
        const takeKey = this.takeKey(
          orgId,
          `studio-${state.stockId || 'aarav'}.mp4`,
        );
        await this.storage.uploadBuffer(takeKey, out.mp4, 'video/mp4');
        return this.finish(
          orgId,
          projectId,
          actor,
          state,
          takeKey,
          out.durationMs,
        );
      }

      // HeyGen: the narration goes to storage so HeyGen can download it.
      const ext = speech.mime.includes('wav') ? 'wav' : 'mp3';
      const audioKey = this.storage.buildObjectKey(
        'studio',
        orgId,
        projectId,
        `presenter-voice-${Date.now()}.${ext}`,
      );
      await this.storage.uploadFile(audioKey, speech.audioPath, speech.mime);
      state.audioKey = audioKey;
      const audioUrl = await this.audioLink(audioKey, speech.mime);
      state.status = 'waiting';
      await this.save(orgId, projectId, state);
      // Never retried: a second call could make (and bill) a second clip.
      const created = await this.call(
        orgId,
        'create_video_from_avatar',
        [
          {
            aliases: ['avatarId', 'avatar_id', 'avatar_look_id', 'look_id'],
            value: state.lookId,
          },
          { aliases: ['audioUrl', 'audio_url'], value: audioUrl },
          {
            aliases: ['aspectRatio', 'aspect_ratio'],
            value: heygenAspect(project.aspect),
          },
          { aliases: ['resolution'], value: '1080p' },
          {
            aliases: ['title'],
            value: `Leadhood Studio presenter: ${String(project.title || '').slice(0, 60)}`,
          },
        ],
        state.platform === true,
      );
      const videoId = heygenCreatedVideoId(created);
      if (!videoId) {
        await this.fail(
          orgId,
          projectId,
          state,
          state.platform
            ? HEYGEN_PLATFORM_ERROR
            : 'HeyGen did not return a video id. Check your HeyGen videos before trying again.',
        );
        return { failed: true };
      }
      state.heygenVideoId = videoId;
      await this.save(orgId, projectId, state);
      await this.enqueuePoll(data);
      return { heygenVideoId: videoId };
    } catch (err) {
      const msg = (err as Error)?.message || String(err);
      this.logger.warn(
        `Presenter clip for project ${projectId} failed: ${msg}`,
      );
      if (isAvatarConsentError(msg)) {
        // The person in a private avatar has not agreed yet: say so and hand over a fresh link.
        state.consentUrl = await this.consentLink(orgId, msg, state.platform === true).catch((e) => {
          this.logger.warn(`Consent link not made for project ${projectId}: ${(e as Error)?.message || e}`);
          return null;
        });
        await this.fail(orgId, projectId, state, AVATAR_CONSENT_ERROR);
        return { failed: true };
      }
      await this.fail(orgId, projectId, state, readableError(msg));
      return { failed: true };
    } finally {
      if (audioPath) await discardTtsAudio(audioPath);
    }
  }

  /** Queue step `avatar-clip-poll`: asks HeyGen about the clip; saves it when ready. */
  async runPoll(data: StudioAvatarClipJobData): Promise<unknown> {
    const { orgId, projectId } = data;
    const actor: StudioActor = { userId: data.userId, role: data.role ?? null };
    const state = await this.load(orgId, projectId);
    if (state?.status === 'waiting' && state.parts?.length) return this.pollScenes(data, actor, state);
    if (!state || state.status !== 'waiting' || !state.heygenVideoId)
      return { skipped: true };
    state.polls = (state.polls ?? 0) + 1;
    let raw: unknown;
    try {
      raw = await this.call(
        orgId,
        'get_video',
        [
          {
            aliases: ['video_id', 'videoId', 'id'],
            value: state.heygenVideoId,
          },
        ],
        state.platform === true,
      );
    } catch (err) {
      return this.pollAgainOrStop(data, state, (err as Error)?.message);
    }
    const result = heygenVideoResult(raw);
    if (result.state === 'working') return this.pollAgainOrStop(data, state);
    if (result.state === 'failed') {
      await this.fail(
        orgId,
        projectId,
        state,
        state.platform ? HEYGEN_PLATFORM_ERROR : `HeyGen: ${result.error}`,
      );
      return { failed: true };
    }
    if (!result.url || !safeHttpsUrl(result.url)) {
      await this.fail(
        orgId,
        projectId,
        state,
        state.platform
          ? HEYGEN_PLATFORM_ERROR
          : 'HeyGen gave no download link for the clip.',
      );
      return { failed: true };
    }
    state.status = 'saving';
    await this.save(orgId, projectId, state);
    let file: { path: string } | null = null;
    try {
      file = await downloadClipToTempFile(result.url);
      const info = await probeMedia(file.path).catch(() => null);
      const takeKey = this.takeKey(orgId, `heygen-${state.heygenVideoId}.mp4`);
      await this.storage.uploadFile(takeKey, file.path, 'video/mp4');
      return await this.finish(
        orgId,
        projectId,
        actor,
        state,
        takeKey,
        info?.durationMs || state.durationMs || 0,
      );
    } catch (err) {
      if (isTransientProviderError(err)) {
        state.status = 'waiting';
        await this.save(orgId, projectId, state);
        return this.pollAgainOrStop(data, state);
      }
      const msg = (err as Error)?.message || String(err);
      await this.fail(orgId, projectId, state, readableError(msg));
      return { failed: true };
    } finally {
      if (file?.path)
        await rm(file.path, { force: true }).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- more than one avatar

  /**
   * A video with more than one avatar: the narration is cut at the scene borders, each scene's
   * presenter says its piece (free presenters are rendered now, HeyGen ones are asked for once and
   * polled), then the clips are joined under the whole narration.
   */
  private async makeScenes(
    data: StudioAvatarClipJobData,
    actor: StudioActor,
    state: AvatarClipState,
    ctx: { aspect: string | null | undefined; title: string | null | undefined; lines: string[]; audioPath: string; mime: string },
  ): Promise<unknown> {
    const { orgId, projectId } = data;
    const scenes = scenesForLines(state.scenes ?? [], ctx.lines.length);
    const lineWords = ctx.lines.map((l) => l.split(/\s+/).filter(Boolean).length);
    const times = sceneTimes(lineWords, scenes, state.words ?? [], state.durationMs ?? 0);
    const parts: AvatarClipScenePart[] = scenes.map((s, i) => ({ ...s, ...times[i], heygenVideoId: null, audioKey: null, key: null }));
    // The whole narration stays in storage: the joined clip plays it, so the voice never jumps.
    const ext = ctx.mime.includes('wav') ? 'wav' : 'mp3';
    const narrationKey = this.storage.buildObjectKey('studio', orgId, projectId, `presenter-voice-${Date.now()}.${ext}`);
    await this.storage.uploadFile(narrationKey, ctx.audioPath, ctx.mime);
    state.audioKey = narrationKey;
    state.aspect = heygenAspect(ctx.aspect);
    state.parts = parts;
    state.status = 'rendering';
    await this.save(orgId, projectId, state);
    const dir = await mkdtemp(join(tmpdir(), 'vs-scenes-'));
    try {
      for (const [i, p] of parts.entries()) {
        const piece = join(dir, `scene-${i}.mp3`);
        await cutNarration(ctx.audioPath, p.startMs, p.endMs, piece, dir);
        const ms = Math.max(1, p.endMs - p.startMs);
        if (p.source === 'studio') {
          const words = (state.words ?? [])
            .filter((w) => w.startMs >= p.startMs && w.startMs < p.endMs)
            .map((w) => ({ text: w.text, startMs: w.startMs - p.startMs, endMs: Math.min(ms, w.endMs - p.startMs) }));
          const out = await this.renderer.render(
            { aspect: state.aspect, quality: 'fullhd', avatarId: p.stockId || 'aarav', backgroundId: p.backgroundId || 'studio', durationMs: ms, words },
            await readFile(piece),
          );
          const key = this.storage.buildObjectKey('studio', orgId, projectId, `scene-${i}-${Date.now()}.mp4`);
          await this.storage.uploadBuffer(key, out.mp4, 'video/mp4');
          p.key = key;
        } else {
          const audioKey = this.storage.buildObjectKey('studio', orgId, projectId, `presenter-scene-${i}-${Date.now()}.mp3`);
          await this.storage.uploadFile(audioKey, piece, 'audio/mpeg');
          p.audioKey = audioKey;
          const audioUrl = await this.audioLink(audioKey, 'audio/mpeg');
          await this.save(orgId, projectId, state);
          // Never retried: a second call could make (and bill) a second clip.
          const created = await this.call(
            orgId,
            'create_video_from_avatar',
            [
              { aliases: ['avatarId', 'avatar_id', 'avatar_look_id', 'look_id'], value: p.lookId },
              { aliases: ['audioUrl', 'audio_url'], value: audioUrl },
              { aliases: ['aspectRatio', 'aspect_ratio'], value: state.aspect },
              { aliases: ['resolution'], value: '1080p' },
              { aliases: ['title'], value: `Leadhood Studio presenter: ${String(ctx.title || '').slice(0, 50)} (scene ${i + 1})` },
            ],
            state.platform === true,
          );
          const videoId = heygenCreatedVideoId(created);
          if (!videoId) {
            await this.fail(
              orgId,
              projectId,
              state,
              state.platform ? HEYGEN_PLATFORM_ERROR : 'HeyGen did not return a video id. Check your HeyGen videos before trying again.',
            );
            return { failed: true };
          }
          p.heygenVideoId = videoId;
        }
        await this.save(orgId, projectId, state);
      }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    if (parts.some((p) => !p.key)) {
      state.status = 'waiting';
      await this.save(orgId, projectId, state);
      await this.enqueuePoll(data);
      return { waiting: true, scenes: parts.length };
    }
    return this.joinParts(data, actor, state);
  }

  /** Queue step `avatar-clip-poll` for scenes: asks HeyGen about each scene still being made. */
  private async pollScenes(data: StudioAvatarClipJobData, actor: StudioActor, state: AvatarClipState): Promise<unknown> {
    const { orgId, projectId } = data;
    state.polls = (state.polls ?? 0) + 1;
    for (const p of state.parts ?? []) {
      if (p.key || !p.heygenVideoId) continue;
      let raw: unknown;
      try {
        raw = await this.call(orgId, 'get_video', [{ aliases: ['video_id', 'videoId', 'id'], value: p.heygenVideoId }], state.platform === true);
      } catch (err) {
        return this.pollAgainOrStop(data, state, (err as Error)?.message);
      }
      const result = heygenVideoResult(raw);
      if (result.state === 'working') continue;
      if (result.state === 'failed') {
        await this.fail(orgId, projectId, state, state.platform ? HEYGEN_PLATFORM_ERROR : `HeyGen: ${result.error}`);
        return { failed: true };
      }
      if (!result.url || !safeHttpsUrl(result.url)) {
        await this.fail(orgId, projectId, state, state.platform ? HEYGEN_PLATFORM_ERROR : 'HeyGen gave no download link for the clip.');
        return { failed: true };
      }
      let file: { path: string } | null = null;
      try {
        file = await downloadClipToTempFile(result.url);
        const key = this.storage.buildObjectKey('studio', orgId, projectId, `scene-heygen-${p.heygenVideoId}.mp4`);
        await this.storage.uploadFile(key, file.path, 'video/mp4');
        p.key = key;
        if (p.audioKey) await this.storage.delete(p.audioKey).catch(() => undefined);
        p.audioKey = null;
        await this.save(orgId, projectId, state);
      } catch (err) {
        if (isTransientProviderError(err)) continue;
        await this.fail(orgId, projectId, state, readableError((err as Error)?.message || String(err)));
        return { failed: true };
      } finally {
        if (file?.path) await rm(file.path, { force: true }).catch(() => undefined);
      }
    }
    if ((state.parts ?? []).some((p) => !p.key)) return this.pollAgainOrStop(data, state);
    return this.joinParts(data, actor, state);
  }

  /** All scene clips are made: join them under the narration; the result is the video's take. */
  private async joinParts(data: StudioAvatarClipJobData, actor: StudioActor, state: AvatarClipState): Promise<unknown> {
    const { orgId, projectId } = data;
    const parts = state.parts ?? [];
    const dir = await mkdtemp(join(tmpdir(), 'vs-join-'));
    try {
      state.status = 'saving';
      await this.save(orgId, projectId, state);
      if (!state.audioKey) throw new Error('The narration of the scenes was not found. Make the clip again.');
      const clips: Array<{ path: string; ms: number }> = [];
      for (const [i, p] of parts.entries()) {
        const path = join(dir, `part-${i}.mp4`);
        if (!p.key || !(await this.storage.downloadToFile(p.key, path))) {
          throw new Error('A scene clip could not be read back. Make the clip again.');
        }
        clips.push({ path, ms: Math.max(1, p.endMs - p.startMs) });
      }
      const narration = join(dir, `voice.${state.audioKey.split('.').pop() || 'mp3'}`);
      if (!(await this.storage.downloadToFile(state.audioKey, narration))) {
        throw new Error('The narration of the scenes was not found. Make the clip again.');
      }
      const out = join(dir, 'joined.mp4');
      await joinScenes(clips, narration, heygenDimension(state.aspect), out, dir);
      const takeKey = this.takeKey(orgId, 'avatar-scenes.mp4');
      await this.storage.uploadFile(takeKey, out, 'video/mp4');
      for (const p of parts) if (p.key) await this.storage.delete(p.key).catch(() => undefined);
      return await this.finish(orgId, projectId, actor, state, takeKey, state.durationMs ?? 0);
    } catch (err) {
      const msg = (err as Error)?.message || String(err);
      this.logger.warn(`Joining the avatar scenes of ${projectId} failed: ${msg}`);
      await this.fail(orgId, projectId, state, readableError(msg));
      return { failed: true };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async pollAgainOrStop(
    data: StudioAvatarClipJobData,
    state: AvatarClipState,
    why?: string,
  ) {
    if ((state.polls ?? 0) >= AVATAR_CLIP_MAX_POLLS) {
      await this.fail(
        data.orgId,
        data.projectId,
        state,
        state.platform
          ? HEYGEN_PLATFORM_ERROR
          : 'HeyGen took too long. Check the clip in HeyGen, then make it again.',
      );
      return { failed: true };
    }
    if (why)
      this.logger.warn(`HeyGen check for project ${data.projectId}: ${why}`);
    await this.save(data.orgId, data.projectId, state);
    await this.enqueuePoll(data);
    return { waiting: true, polls: state.polls };
  }

  private async enqueuePoll(data: StudioAvatarClipJobData) {
    await this.queue.add(STUDIO_JOBS.avatarClipPoll, data, {
      ...JOB_KEEP,
      delay: AVATAR_CLIP_POLL_MS,
      jobId: `studio-avatar-clip-poll-${data.projectId}-${Date.now()}`,
    });
  }

  /** The clip becomes the project's avatar take, with the narration's word times. */
  private async finish(
    orgId: string,
    projectId: string,
    actor: StudioActor,
    state: AvatarClipState,
    takeKey: string,
    durationMs: number,
  ) {
    const ms = Math.round(Math.max(durationMs, 500));
    // With scenes only the HeyGen scenes are paid; else the whole clip when HeyGen made it.
    const heygenMs = state.parts?.length
      ? state.parts.filter((p) => p.source === 'heygen').reduce((a, p) => a + Math.max(0, p.endMs - p.startMs), 0)
      : state.source === 'heygen'
        ? ms
        : 0;
    if (
      (state.platform || state.sharedAccount) &&
      heygenMs > 0 &&
      this.ai &&
      this.platform
    ) {
      // FR-24: Leadhood's account made it, so it is charged in credits (a bookkeeping error never
      // loses the clip).
      try {
        await this.ai.logExternalMediaUsage(orgId, {
          operationType: STUDIO_OPS.aiVideo,
          provider: 'heygen',
          model: state.platform ? 'heygen-platform-avatar' : 'heygen-shared-avatar',
          costUsd: await this.platform.usdFor(heygenMs / 1000),
          meta: {
            projectId,
            heygenVideoId: state.heygenVideoId,
            seconds: ms / 1000,
          },
          userId: actor?.userId ?? null,
        });
      } catch (err) {
        this.logger.warn(
          `Platform presenter clip of ${projectId} not logged: ${(err as Error).message}`,
        );
      }
    }
    // The real cost is logged above: what is left of the hold is freed.
    await this.releaseCreditHold(orgId, state);
    if (state.testSeconds) {
      // A test is only for checking voice and lips: it never becomes the video's take.
      if (state.testKey && state.testKey !== takeKey) await this.storage.delete(state.testKey).catch(() => undefined);
      if (state.audioKey) await this.storage.delete(state.audioKey).catch(() => undefined);
      state.status = 'done';
      state.testKey = takeKey;
      state.durationMs = ms;
      state.audioKey = null;
      state.error = null;
      state.words = undefined;
      await this.save(orgId, projectId, state);
      await this.studio.emitCurrent(orgId, projectId).catch(() => undefined);
      return { testKey: takeKey, durationMs: ms };
    }
    // A single HeyGen avatar: exact word times now that HeyGen made the clip (see runMake).
    if (state.source === 'heygen' && !state.parts?.length && state.audioKey && state.words?.length) {
      state.words = await this.alignStoredNarration(orgId, projectId, state.audioKey, state.durationMs || ms).catch((err) => {
        this.logger.warn(`Word times of presenter clip ${projectId} kept estimated: ${(err as Error)?.message || err}`);
        return state.words;
      });
    }
    await this.studio.registerAvatarTake(orgId, actor, projectId, {
      takeKey,
      durationMs: ms,
      words: (state.words ?? []).map((w) => ({
        ...w,
        endMs: Math.min(w.endMs, ms),
      })),
    });
    if (state.audioKey)
      await this.storage.delete(state.audioKey).catch(() => undefined);
    state.status = 'done';
    state.takeKey = takeKey;
    state.durationMs = ms;
    state.audioKey = null;
    state.error = null;
    state.words = undefined;
    await this.save(orgId, projectId, state);
    await this.studio.emitCurrent(orgId, projectId).catch(() => undefined);
    this.logger.log(
      `Presenter clip (${state.source}) saved for project ${projectId}: ${ms} ms`,
    );
    return { takeKey, durationMs: ms };
  }

  /** Speech-to-text word times of the stored narration (the words the clip was made from). */
  private async alignStoredNarration(orgId: string, projectId: string, audioKey: string, durationMs: number) {
    const { project } = await this.studio.getProject(orgId, projectId);
    const text = narrationText((project as { script?: unknown }).script as StudioScript | null);
    const dir = await makeTtsTempDir();
    try {
      const path = join(dir, 'narration' + (audioKey.endsWith('.wav') ? '.wav' : '.mp3'));
      if (!(await this.storage.downloadToFile(audioKey, path))) throw new Error('narration not found');
      const words = await this.narration.ownRecordingTimes(orgId, path, durationMs, text);
      return words.map((w) => ({ text: w.text, startMs: w.startMs, endMs: w.endMs }));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private takeKey(orgId: string, name: string): string {
    const file = this.storage.buildUniqueFileName(name, 'video/mp4');
    return `${avatarTakePrefix(orgId)}${file}`;
  }

  // ---------------------------------------------------------------- the avatar's own voice

  private async loadAvatarVoice(orgId: string, projectId: string): Promise<AvatarVoice | null> {
    const raw = await this.redis.get(avatarVoiceKey(orgId, projectId));
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as AvatarVoice;
      return v?.voiceId && isRemoteId(v.voiceId) ? v : null;
    } catch {
      return null;
    }
  }

  /**
   * A HeyGen avatar speaks in its own voice unless someone picked the AI voice for this video
   * (owner report 2026-11-20: a video made in the phone app got the Studio AI voice, because only
   * the web saved the avatar's voice). Done on the server so every app gets the same default.
   */
  private async defaultAvatarVoice(orgId: string, projectId: string, lookId: string | null): Promise<void> {
    if (!lookId || (await this.redis.get(avatarVoiceKey(orgId, projectId)))) return;
    if (await this.loadOwnVoice(orgId, projectId)) return;
    const mode = await this.heygenMode(orgId);
    if (mode !== 'org') {
      this.logger.log(`Avatar voice default skipped for project ${projectId}: HeyGen mode ${mode ?? 'none'}`);
      return;
    }
    try {
      // The same list the apps show (own looks first, a sister organization's shared ones too),
      // so the voice is found for every look a person can pick (owner report 2026-11-20).
      const listed = await this.presenters(orgId);
      const voiceId = listed.heygen.looks.find((l) => l.id === lookId)?.voiceId ?? null;
      if (!voiceId || !isRemoteId(voiceId)) {
        this.logger.warn(`Avatar voice default for ${projectId}: look ${lookId} has no own voice in the presenter list`);
        return;
      }
      const v: AvatarVoice = { voiceId, lookId, at: new Date().toISOString() };
      await this.redis.set(avatarVoiceKey(orgId, projectId), JSON.stringify(v), OWN_VOICE_TTL_S);
      this.logger.log(`Avatar's own voice picked by default for project ${projectId}`);
    } catch (err) {
      this.logger.warn(`Avatar voice default for ${projectId} not found: ${(err as Error).message}`);
    }
  }

  /** Which voice reads the script: the avatar's own HeyGen voice, or null (the AI voice). */
  async avatarVoice(orgId: string, projectId: string) {
    await this.studio.getProject(orgId, projectId);
    const v = await this.loadAvatarVoice(orgId, projectId);
    return { avatarVoice: v ? { voiceId: v.voiceId, lookId: v.lookId } : null };
  }

  /**
   * HeyGen way: the avatar speaks in its own voice by default (the voice its video was trained
   * on); voiceId null goes back to the Studio AI voice. Needs the org's own HeyGen connection (it
   * uses that account's voice quota).
   */
  async setAvatarVoice(orgId: string, projectId: string, input: unknown) {
    await this.studio.getProject(orgId, projectId);
    const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (src.voiceId === null || src.voiceId === undefined || src.voiceId === '') {
      // Kept as an explicit "AI voice" pick, so the clip does not switch back to the avatar's voice.
      await this.redis.set(
        avatarVoiceKey(orgId, projectId),
        JSON.stringify({ voiceId: null, lookId: null, at: new Date().toISOString() }),
        OWN_VOICE_TTL_S,
      );
      return { avatarVoice: null };
    }
    const voiceId = typeof src.voiceId === 'string' ? src.voiceId.trim() : '';
    if (!isRemoteId(voiceId)) throw new BadRequestException('voiceId is not a HeyGen voice id.');
    if ((await this.heygenMode(orgId)) !== 'org') {
      throw new BadRequestException("The avatar's own voice needs your own HeyGen account connected in Connected Apps.");
    }
    const lookId = typeof src.lookId === 'string' && isRemoteId(src.lookId.trim()) ? src.lookId.trim() : null;
    const v: AvatarVoice = { voiceId, lookId, at: new Date().toISOString() };
    await this.redis.set(avatarVoiceKey(orgId, projectId), JSON.stringify(v), OWN_VOICE_TTL_S);
    return { avatarVoice: { voiceId, lookId } };
  }

  /** The script spoken by the avatar's own HeyGen voice, as an MP3 with word times. */
  private async heygenSpeech(
    orgId: string,
    project: { id: string; script: unknown; language?: string | null },
    voiceId: string,
    align = true,
  ) {
    const text = narrationText(project.script as StudioScript | null);
    if (!text) throw new BadRequestException('Write the script first.');
    const spoken = await this.narration.spokenText(orgId, text);
    const lang = String(project.language || '').toLowerCase();
    const code = lang.startsWith('hi') && lang !== 'hinglish' ? 'hi' : /^[a-z]{2}$/.test(lang) ? lang : null;
    let raw: unknown;
    try {
      raw = await this.call(orgId, 'create_speech_without_player', [
        { aliases: ['voiceId', 'voice_id'], value: voiceId },
        { aliases: ['text'], value: spoken },
        ...(code ? [{ aliases: ['language'], value: code }] : []),
      ]);
    } catch (err) {
      // HeyGen refused (bad text, quota…): a readable 400, not "something went wrong on our side".
      const why = (err as Error)?.message || String(err);
      this.logger.warn(`HeyGen avatar voice for project ${project.id} failed: ${why}`);
      // No HeyGen credits: "try again" cannot help, so say what to do instead.
      if (isHeygenNoCredits(why)) throw new BadRequestException(HEYGEN_NO_CREDITS_ERROR);
      throw new BadRequestException("HeyGen did not make the avatar's voice. Try again, or pick the AI voice.");
    }
    const got = heygenSpeechResult(raw);
    if (!got) throw new BadRequestException("HeyGen did not make the avatar's voice. Try again, or pick the AI voice.");
    const dir = await makeTtsTempDir();
    let file: { path: string } | null = null;
    try {
      file = await downloadClipToTempFile(got.url, { maxBytes: 60 * 1024 * 1024 });
      const audioPath = join(dir, 'avatar-voice.mp3');
      await runFfmpeg(
        ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', file.path, '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k', audioPath],
        { cwd: dir, durationMs: 0, timeoutMs: 3 * 60_000 },
      );
      const info = await probeMedia(audioPath).catch(() => null);
      const durationMs = Math.max(1, Math.round(info?.durationMs ?? (got.seconds ?? 1) * 1000));
      const words = align
        ? await this.narration.ownRecordingTimes(orgId, audioPath, durationMs, text)
        : this.narration.estimatedTimes(durationMs, text);
      return { audioPath, mime: 'audio/mpeg', durationMs, words, costUsd: 0, dryRun: false };
    } catch (err) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    } finally {
      if (file?.path) await rm(file.path, { force: true }).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- own recording

  private async loadOwnVoice(orgId: string, projectId: string): Promise<OwnVoice | null> {
    const raw = await this.redis.get(ownVoiceKey(orgId, projectId));
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as OwnVoice;
      return v?.key && v.key.startsWith(`studio/${orgId}/`) ? v : null;
    } catch {
      return null;
    }
  }

  /** The person's own recording of the script, if one was uploaded (a short link to play it). */
  async ownVoice(orgId: string, projectId: string) {
    await this.studio.getProject(orgId, projectId);
    const own = await this.loadOwnVoice(orgId, projectId);
    if (!own) return { ownVoice: null };
    const url = await this.audioLink(own.key, own.mime).catch(() => null);
    return { ownVoice: { durationMs: own.durationMs, uploadedAt: own.at, url } };
  }

  /**
   * "The AI voice says it wrong": the person uploads their own recording of the script. From then
   * on Listen, the test clip and the full clip use it (the avatar lip-syncs to it); removing it
   * goes back to the AI voice. Stored as MP3 (HeyGen and the Studio presenter both read it).
   */
  async uploadOwnVoice(orgId: string, actor: StudioActor, projectId: string, body: unknown, mimeType: unknown) {
    await this.studio.presenterClipContext(orgId, projectId, actor);
    const mime = voiceSampleMime(mimeType);
    const problem = voiceSampleProblem(body, mime);
    if (problem) throw new BadRequestException(problem);
    const dir = await makeTtsTempDir();
    try {
      const src = join(dir, `source.${voiceSampleExtension(mime as string)}`);
      const out = join(dir, 'voice.mp3');
      await writeFile(src, body as Buffer);
      await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', src, '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k', out], {
        cwd: dir,
        durationMs: 0,
        timeoutMs: 3 * 60_000,
      }).catch(() => {
        throw new BadRequestException('This file is not an audio recording.');
      });
      const info = await probeMedia(out).catch(() => null);
      const durationMs = Math.round(info?.durationMs ?? 0);
      if (durationMs < 1000) throw new BadRequestException('This file is not an audio recording.');
      if (durationMs > (STUDIO_MAX_TAKE_SECONDS + 5) * 1000) {
        throw new BadRequestException('The recording is too long. Keep it under 3 minutes.');
      }
      const key = this.storage.buildObjectKey('studio', orgId, projectId, `own-voice-${Date.now()}.mp3`);
      await this.storage.uploadFile(key, out, 'audio/mpeg');
      const old = await this.loadOwnVoice(orgId, projectId);
      if (old?.key && old.key !== key) await this.storage.delete(old.key).catch(() => undefined);
      const own: OwnVoice = { key, mime: 'audio/mpeg', durationMs, at: new Date().toISOString() };
      await this.redis.set(ownVoiceKey(orgId, projectId), JSON.stringify(own), OWN_VOICE_TTL_S);
      return this.ownVoice(orgId, projectId);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** MCP: the recording from a public https link (same checks as an upload). */
  async uploadOwnVoiceFromUrl(orgId: string, actor: StudioActor, projectId: string, url: string) {
    if (!safeHttpsUrl(url)) throw new BadRequestException('audioUrl must be a public https link.');
    let file: { path: string; mime: string } | null = null;
    try {
      file = await downloadClipToTempFile(url, { maxBytes: 25 * 1024 * 1024 }).catch(() => {
        throw new BadRequestException('The recording could not be downloaded from audioUrl.');
      });
      const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase();
      const byExt: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg' };
      const mime = voiceSampleMime(file.mime) ?? byExt[ext] ?? 'audio/mpeg';
      return await this.uploadOwnVoice(orgId, actor, projectId, await readFile(file.path), mime);
    } finally {
      if (file?.path) await rm(file.path, { force: true }).catch(() => undefined);
    }
  }

  /** Back to the AI voice. */
  async removeOwnVoice(orgId: string, projectId: string) {
    await this.studio.getProject(orgId, projectId);
    const old = await this.loadOwnVoice(orgId, projectId);
    if (old?.key) await this.storage.delete(old.key).catch(() => undefined);
    await this.redis.del(ownVoiceKey(orgId, projectId));
    return { ownVoice: null };
  }

  /**
   * What the presenter says: the person's own recording when there is one (cut to the test length
   * for a test clip), else the script in the video's AI voice. The caller discards `audioPath`.
   */
  private async speech(
    orgId: string,
    project: Parameters<StudioNarrationService['speak']>[1],
    voice: Parameters<StudioNarrationService['speak']>[2],
    testSeconds: number | null,
    /** Exact word times by speech-to-text (costs credits); false = estimated from the text. */
    align = true,
  ) {
    const own = await this.loadOwnVoice(orgId, project.id);
    if (!own) {
      // The avatar's own HeyGen voice when it is picked (the default for a HeyGen avatar).
      const av = await this.loadAvatarVoice(orgId, project.id);
      if (av && (await this.heygenMode(orgId)) === 'org') return this.heygenSpeech(orgId, project, av.voiceId, align);
      return this.narration.speak(orgId, project, voice);
    }
    const dir = await makeTtsTempDir();
    try {
      const src = join(dir, 'own-source.mp3');
      if (!(await this.storage.downloadToFile(own.key, src))) {
        throw new BadRequestException('Your recording was not found. Upload it again.');
      }
      let audioPath = src;
      if (testSeconds) {
        audioPath = join(dir, 'own-test.mp3');
        await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', src, '-t', String(testSeconds), '-c:a', 'libmp3lame', '-b:a', '128k', audioPath], {
          cwd: dir,
          durationMs: testSeconds * 1000,
          timeoutMs: 60_000,
        });
      }
      const info = await probeMedia(audioPath).catch(() => null);
      const durationMs = Math.max(1, Math.round(info?.durationMs ?? (testSeconds ? testSeconds * 1000 : own.durationMs)));
      const text = narrationText(project.script as StudioScript | null);
      const words = align
        ? await this.narration.ownRecordingTimes(orgId, audioPath, durationMs, text)
        : this.narration.estimatedTimes(durationMs, text);
      return { audioPath, mime: 'audio/mpeg', durationMs, words, costUsd: 0, dryRun: false };
    } catch (err) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
  }

  private async audioLink(key: string, mime: string): Promise<string> {
    const signed = await this.storage.signedDownloadUrl(key, {
      fileName: key.split('/').pop() || 'voice.mp3',
      contentType: mime,
      expiresInSeconds: AVATAR_AUDIO_LINK_SECONDS,
    });
    if (signed) return signed;
    const pub = this.storage.getPublicUrl(key);
    if (pub && /^https:\/\//i.test(pub)) return pub;
    throw new Error(
      'HeyGen needs a cloud link to the narration, and file storage gives none here.',
    );
  }
}

/** Shown when the org's own HeyGen account has run out of credits (HeyGen 402 insufficient_credit). */
export const HEYGEN_NO_CREDITS_ERROR =
  "HeyGen says your HeyGen account has no credits left, so the avatar's voice and clip cannot be made. Add credits in HeyGen, or pick the AI voice (no HeyGen credits needed).";

/** HeyGen's "out of credits" answer (402 insufficient_credit), in any wrapping. */
export function isHeygenNoCredits(msg: string): boolean {
  return /insufficient[_ ](generative[_ ])?credit|"status_code":\s*402/i.test(String(msg || ''));
}

/** Error text for the person: known sentences pass, anything technical gets a plain one. */
export function readableError(msg: string): string {
  const m = String(msg || '').trim();
  if (isHeygenNoCredits(m)) return HEYGEN_NO_CREDITS_ERROR;
  if (
    /^(HeyGen|The |This |Write |A |Add |Pick |Shorten|AI videos)/.test(m) &&
    m.length < 300
  )
    return m;
  return 'The presenter clip could not be made. Try again.';
}
