import { Injectable, Optional } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  claimOwnerLooks,
  filterOwnLooks,
  isLookUsable,
  isPaidSharedConnection,
  isSharedConnection,
  loadAvatarOwners,
  type AvatarOwnerSets,
} from '../../heygen-videos/heygen-avatar-owners.js';
import {
  findProvider,
  providerDefaults,
} from '../../connected-apps/connected-apps.providers.js';
import { toolResultJson } from '../../connected-apps/connected-apps.util.js';
import { McpAppClient } from '../../connected-apps/mcp-app.client.js';
import {
  buildToolArgs,
  estimateSeconds,
  pickList,
  pickString,
  videoState,
} from '../../heygen-videos/heygen-videos.util.js';
import type { StudioVideoModel } from '../studio.types.js';
import {
  HEYGEN_AVATAR_MODEL_ID,
  publicModels,
  VIDEO_PROVIDER_LABELS,
} from './price-table.js';
import {
  downloadClipToTempFile,
  isTransientProviderError,
} from './video-provider.http.js';
import type {
  StudioVideoPollResult,
  StudioVideoProvider,
  StudioVideoStartRequest,
  StudioVideoStartResult,
} from './video-provider.interface.js';
import {
  baseModelId,
  decodeJobId,
  encodeJobId,
  isRemoteId,
  prepareVideoRequest,
  safeHttpsUrl,
} from './video-provider.util.js';
import {
  HEYGEN_PLATFORM_ERROR,
  HEYGEN_PLATFORM_USD_PER_SECOND,
  HeygenPlatformClient,
} from './heygen-platform.client.js';
import { probeMedia } from '../render/ffmpeg-runner.js';

const APP = 'heygen';
/** Job id mark of a clip made on Leadhood's platform account (FR-24). */
const PLATFORM_MARK = 'vq-';
/** Job id mark of a clip made on another org's (platform-shared) connection: Leadhood pays. */
const SHARED_MARK = 'vs-';

/** Seconds a HeyGen clip is charged for: the real length when known, else the estimate. */
export function heygenBilledSeconds(realMs: number | null | undefined, estimatedSeconds: number | null | undefined): number {
  const real = Number(realMs) > 0 ? Number(realMs) / 1000 : 0;
  if (real > 0) return Math.max(1, Math.ceil(real));
  return Math.max(1, Math.ceil(Number(estimatedSeconds) || 30));
}
const DETAILS = { source: 'video_studio' };

type Wanted = Array<{ aliases: string[]; value: unknown }>;

/**
 * HeyGen through Settings → Connected Apps (the org's OAuth MCP connection). Owner rule: OAuth
 * MCP only, never an API key. Available only while HeyGen is connected and switched on.
 *
 * What it makes: a short avatar presenter clip. The prompt is the line the avatar speaks, in
 * the avatar look given after the model id ("heygen-avatar:<look id>"), else the first look of
 * the account. An org's own connection pays from its HeyGen plan (0 credits, ownKey); a clip on
 * another org's shared connection or Leadhood's platform account is charged in credits on its real
 * length. It is never picked as an automatic fallback: someone has to choose it.
 */
@Injectable()
export class HeygenVideoProvider implements StudioVideoProvider {
  readonly id = 'heygen' as const;
  readonly label = VIDEO_PROVIDER_LABELS.heygen;
  /** Avatar presenter clips: not offered for B-roll slots. */
  readonly picker = {
    costKind: 'own_plan' as const,
    speed: 'slow' as const,
    needs: ['connected_app'],
    broll: false,
  };

  constructor(
    @Optional() private readonly mcp?: McpAppClient,
    @Optional() private readonly platform?: HeygenPlatformClient,
    @Optional() private readonly database?: DatabaseService,
  ) {}

  /** The org's own HeyGen connection is on (it always wins over the platform account). */
  private async orgConnected(orgId: string): Promise<boolean> {
    if (!this.mcp) return false;
    const conn = await this.mcp.connection(orgId, APP).catch(() => null);
    return !!conn && conn.status === 'active' && conn.enabled === true;
  }

  /** FR-24: no own connection and Leadhood's platform account is switched on. */
  async usesPlatform(orgId: string): Promise<boolean> {
    if (await this.orgConnected(orgId)) return false;
    return !!this.platform && (await this.platform.available());
  }

  models(): StudioVideoModel[] {
    return publicModels(this.id);
  }

  async isAvailable(orgId: string): Promise<boolean> {
    if (await this.orgConnected(orgId)) return true;
    return !!this.platform && (await this.platform.available());
  }

  /**
   * A clip on Leadhood's account (platform, or another org's shared connection) is charged in
   * credits; the list price is used for the pre-flight check (the real length is charged after).
   */
  estimateUsd(_modelId?: string, seconds?: number): number {
    const s = Math.max(1, Math.ceil(Number(seconds) || 30));
    return Math.round(s * HEYGEN_PLATFORM_USD_PER_SECOND * 10000) / 10000;
  }

  async quoteUsd(_modelId: string, seconds: number): Promise<number> {
    return this.platform ? this.platform.usdFor(seconds) : this.estimateUsd(_modelId, seconds);
  }

  /** The org's OWN HeyGen connection pays (0 credits); a shared or platform account never does. */
  async ownKey(orgId: string): Promise<boolean> {
    if (!this.mcp) return false;
    const conn = await this.mcp.connection(orgId, APP).catch(() => null);
    return !!conn && conn.status === 'active' && conn.enabled === true && !isPaidSharedConnection(conn, orgId);
  }

  private client(): McpAppClient {
    if (!this.mcp)
      throw new Error('HeyGen is not connected (Settings → Connected Apps)');
    return this.mcp;
  }

  private async call(
    orgId: string,
    tool: string,
    wanted: Wanted,
    platform = false,
  ): Promise<any> {
    if (platform && this.platform) return this.platform.call(tool, wanted);
    const mcp = this.client();
    const schema = await mcp.toolSchema(orgId, APP, tool);
    const result = await mcp.callTool(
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

  /**
   * Who may use which private look: the org's registrations, and whether the account is shared
   * (another org's connection, or Leadhood's platform account: shared by every org).
   */
  private async ownerContext(
    orgId: string,
    platform: boolean,
  ): Promise<{ owners: AvatarOwnerSets | null; shared: boolean }> {
    const conn = platform
      ? null
      : await this.mcp?.connection(orgId, APP).catch(() => null);
    const shared = platform || isSharedConnection(conn, orgId);
    const owners = this.database
      ? await loadAvatarOwners(this.database.db, orgId)
      : null;
    return { owners, shared };
  }

  /** The account's private looks, filtered for this org (owner: its unregistered ones are claimed). */
  private async privateLooks(
    orgId: string,
    platform: boolean,
    ctx: { owners: AvatarOwnerSets | null; shared: boolean },
    limit = 40,
  ): Promise<{ all: any[]; visible: any[] }> {
    const all = pickList(
      await this.call(
        orgId,
        'list_avatar_looks',
        [
          { aliases: ['ownership'], value: 'private' },
          { aliases: ['limit'], value: limit },
        ],
        platform,
      ),
      ['data', 'looks', 'items', 'avatars'],
    );
    if (!ctx.owners) return { all, visible: ctx.shared ? [] : all };
    if (!ctx.shared && this.database) {
      await claimOwnerLooks(this.database.db, orgId, all, ctx.owners).catch(() => 0);
    }
    return { all, visible: filterOwnLooks(all, ctx.owners, ctx.shared) };
  }

  /** The first usable avatar look: the account's own looks first, then HeyGen's stock looks. */
  private async defaultLookId(
    orgId: string,
    platform = false,
  ): Promise<string> {
    // On a HeyGen account shared by many orgs, "own" looks are only those made for this org.
    const ctx = await this.ownerContext(orgId, platform);
    for (const ownership of ['private', 'public'] as const) {
      let looks: any[] = [];
      try {
        looks =
          ownership === 'private'
            ? (await this.privateLooks(orgId, platform, ctx, 20)).visible
            : pickList(
                await this.call(
                  orgId,
                  'list_avatar_looks',
                  [
                    { aliases: ['ownership'], value: ownership },
                    { aliases: ['limit'], value: 20 },
                  ],
                  platform,
                ),
                ['data', 'looks', 'items', 'avatars'],
              );
      } catch (err) {
        if (ownership === 'private') throw err;
      }
      const look = looks.find(
        (l) =>
          (l?.id ?? l?.look_id ?? l?.avatar_id) &&
          (!l?.status || l.status === 'completed'),
      );
      if (look) return String(look.id ?? look.look_id ?? look.avatar_id);
    }
    throw new Error(
      platform
        ? HEYGEN_PLATFORM_ERROR
        : 'No HeyGen avatar was found in the connected account',
    );
  }

  async start(
    orgId: string,
    req: StudioVideoStartRequest,
  ): Promise<StudioVideoStartResult> {
    const modelId = String(req?.modelId || '').trim();
    const prepared = prepareVideoRequest(this.id, {
      ...req,
      modelId: baseModelId(this.id, modelId) || HEYGEN_AVATAR_MODEL_ID,
    });
    const spoken = estimateSeconds(prepared.prompt);
    if (spoken > prepared.spec.maxSeconds) {
      throw new Error(
        `The line is too long for a HeyGen clip (about ${spoken} s; ${prepared.spec.maxSeconds} s at most)`,
      );
    }
    const platform = await this.usesPlatform(orgId);
    let sharedAccount = false;
    if (!platform) {
      const mcp = this.client();
      const conn = await mcp.connection(orgId, APP);
      const provider = findProvider(APP);
      const settings = {
        ...(provider ? providerDefaults(provider) : {}),
        ...(conn?.settings ?? {}),
      };
      sharedAccount = isPaidSharedConnection(conn, orgId);
      // The monthly limit of Settings → Connected Apps: 0 means "make no HeyGen video".
      if (settings.monthlyMinuteCap === 0) {
        throw new Error(
          'The monthly HeyGen limit is 0 minutes. Raise it in Settings → Connected Apps.',
        );
      }
    }
    const givenLook = modelId.includes(':')
      ? modelId.slice(modelId.indexOf(':') + 1).trim()
      : '';
    if (givenLook && !isRemoteId(givenLook))
      throw new Error('Not a HeyGen avatar look id');
    if (givenLook) {
      // A look of the HeyGen account may be used only by the org it was made for.
      const ctx = await this.ownerContext(orgId, platform);
      const all = ctx.owners
        ? (await this.privateLooks(orgId, platform, ctx, 100)).all
        : [];
      if (ctx.owners && !isLookUsable(givenLook, all, ctx.owners, ctx.shared)) {
        throw new Error('This avatar belongs to another workspace. Pick one of your own avatars.');
      }
    }
    const lookId = givenLook || (await this.defaultLookId(orgId, platform));
    // Never retried: a second call could make (and bill) a second video.
    const created = await this.call(
      orgId,
      'create_video_from_avatar',
      [
        {
          aliases: [
            'avatar_id',
            'avatar_look_id',
            'look_id',
            'avatar',
            'talking_photo_id',
          ],
          value: lookId,
        },
        { aliases: ['script', 'text', 'input_text'], value: prepared.prompt },
        { aliases: ['aspect_ratio'], value: prepared.aspect },
        { aliases: ['resolution'], value: '1080p' },
        {
          aliases: ['title'],
          value: `Studio clip: ${prepared.prompt.slice(0, 60)}`,
        },
      ],
      platform,
    );
    const videoId = pickString(created, [
      'video_id',
      'id',
      'data.video_id',
      'video.id',
    ]);
    if (!videoId || !isRemoteId(videoId)) {
      throw new Error(
        platform
          ? HEYGEN_PLATFORM_ERROR
          : 'HeyGen did not return a video id. Check the video in HeyGen before trying again.',
      );
    }
    // Platform / shared clips carry a mark so the poll asks the same account and charges credits.
    return {
      jobId: encodeJobId(
        spoken,
        platform
          ? `${PLATFORM_MARK}${videoId}`
          : sharedAccount
            ? `${SHARED_MARK}${videoId}`
            : videoId,
      ),
      dryRun: false,
    };
  }

  async poll(
    orgId: string,
    _modelId: string,
    jobId: string,
  ): Promise<StudioVideoPollResult> {
    const decoded = decodeJobId(jobId);
    const platform = decoded.remoteId.startsWith(PLATFORM_MARK);
    const sharedAccount = decoded.remoteId.startsWith(SHARED_MARK);
    const remoteId = platform
      ? decoded.remoteId.slice(PLATFORM_MARK.length)
      : sharedAccount
        ? decoded.remoteId.slice(SHARED_MARK.length)
        : decoded.remoteId;
    if (!isRemoteId(remoteId))
      return { done: true, error: 'Not a HeyGen video id' };
    // Platform / shared clips are charged in credits on their real length (an org's own HeyGen
    // plan pays for its own ones).
    const paidByVentaiq = platform || sharedAccount;
    const costFor = async (realMs: number | null) => {
      if (!paidByVentaiq) return 0;
      const s = heygenBilledSeconds(realMs, decoded.seconds);
      return this.platform ? this.platform.usdFor(s) : this.estimateUsd(undefined, s);
    };
    const raw = await this.call(
      orgId,
      'get_video',
      [{ aliases: ['video_id', 'id'], value: remoteId }],
      platform,
    );
    // Some envelopes keep the video under `data`.
    const detail =
      raw &&
      typeof raw === 'object' &&
      raw.status === undefined &&
      raw.data &&
      typeof raw.data === 'object' &&
      !Array.isArray(raw.data)
        ? raw.data
        : raw;
    const state = videoState(detail?.status);
    if (state === 'failed') {
      return {
        done: true,
        error: (
          (platform
            ? HEYGEN_PLATFORM_ERROR
            : pickString(detail, [
                'failure_message',
                'error.message',
                'error',
              ])) || 'HeyGen could not make this video'
        ).slice(0, 300),
        costUsd: 0,
      };
    }
    if (state !== 'completed') return { done: false };
    const url = pickString(detail, ['video_url', 'url', 'download_url']);
    if (!url || !safeHttpsUrl(url)) {
      return { done: true, error: 'HeyGen gave no download link', costUsd: 0 };
    }
    try {
      const file = await downloadClipToTempFile(url);
      const info = paidByVentaiq ? await probeMedia(file.path).catch(() => null) : null;
      const heygenMs = Number(detail?.duration) > 0 ? Number(detail.duration) * 1000 : null;
      return {
        done: true,
        video: { path: file.path },
        mime: file.mime,
        costUsd: await costFor(info?.durationMs ?? heygenMs),
      };
    } catch (err) {
      if (isTransientProviderError(err)) return { done: false };
      return {
        done: true,
        error:
          `The HeyGen clip could not be saved: ${(err as Error)?.message || err}`.slice(
            0,
            300,
          ),
        // HeyGen made (and billed) the clip even though the download failed.
        costUsd: await costFor(null),
      };
    }
  }
}
