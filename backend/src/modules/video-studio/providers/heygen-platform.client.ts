import { STUDIO_TRUST_ERRORS } from '../studio-trust.messages.js';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';

const API = 'https://api.heygen.com';

/** What the platform client is asked: the same tool names + wanted args as the OAuth MCP path. */
export type HeygenWanted = Array<{ aliases: string[]; value: unknown }>;

/**
 * HeyGen API avatar video, per second, when System Console has no heygen:* price row. HeyGen bills
 * by the real seconds and by engine: Avatar III about $1/min, Avatar IV photo avatar $2.31–3/min,
 * Avatar IV digital twin $4.83–5/min, Avatar V digital twin $7.20/min (help.heygen.com
 * "HeyGen API pricing explained", checked 2026-11-19). The engine a look uses is not known up
 * front, so the highest one is used: never charge less than HeyGen bills.
 */
export const HEYGEN_PLATFORM_USD_PER_SECOND = 7.2 / 60;

/** Neutral words for customers: the platform account's provider is never named to them. */
export const HEYGEN_PLATFORM_ERROR = STUDIO_TRUST_ERRORS.platformPresenter;

/** The first value of the wanted args under any of these names. */
export function wantedValue(wanted: HeygenWanted, ...names: string[]): unknown {
  for (const w of wanted) {
    if (
      w.aliases.some((a) => names.includes(a)) &&
      w.value !== undefined &&
      w.value !== null
    ) {
      return w.value;
    }
  }
  return undefined;
}

/** A wanted value as text ('' when missing or not text). */
export function wantedText(wanted: HeygenWanted, ...names: string[]): string {
  const v = wantedValue(wanted, ...names);
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}

/** Output size for HeyGen's v2 generate call. */
export function heygenDimension(aspect: unknown): {
  width: number;
  height: number;
} {
  if (aspect === '16:9') return { width: 1920, height: 1080 };
  if (aspect === '1:1') return { width: 1080, height: 1080 };
  return { width: 1080, height: 1920 };
}

/** The v2 /video/generate body for one avatar clip (audio from a link, or text read by a voice). */
export function heygenGenerateBody(input: {
  avatarId: string;
  audioUrl?: string | null;
  text?: string | null;
  voiceId?: string | null;
  aspect?: unknown;
  title?: string | null;
}): Record<string, unknown> {
  const voice = input.audioUrl
    ? { type: 'audio', audio_url: input.audioUrl }
    : {
        type: 'text',
        input_text: String(input.text ?? '').slice(0, 1500),
        voice_id: input.voiceId,
      };
  return {
    title: String(input.title ?? '').slice(0, 120) || undefined,
    video_inputs: [
      {
        character: {
          type: 'avatar',
          avatar_id: input.avatarId,
          avatar_style: 'normal',
        },
        voice,
      },
    ],
    dimension: heygenDimension(input.aspect),
  };
}

/** Looks of one /v2/avatar_group/{id}/avatars answer, in the list_avatar_looks shape. */
export function platformGroupLooks(json: any, groupId: string): any[] {
  const list: any[] = Array.isArray(json?.data?.avatar_list)
    ? json.data.avatar_list
    : Array.isArray(json?.data?.avatars)
      ? json.data.avatars
      : [];
  const out: any[] = [];
  for (const a of list) {
    const id = String(a?.avatar_id ?? a?.id ?? '');
    if (!id) continue;
    const status = String(a?.status ?? '').toLowerCase();
    out.push({
      id,
      avatar_id: id,
      name: a?.avatar_name ?? a?.name ?? null,
      group_id: String(a?.group_id ?? groupId),
      preview_image_url: a?.preview_image_url ?? a?.image_url ?? null,
      status: status && status !== 'completed' ? status : 'completed',
    });
  }
  return out;
}

/**
 * FR-24: HeyGen on Leadhood's own business account (REST API, platform key in Super Admin → AI
 * platform, mediaKeys.heygen), for orgs that have not connected HeyGen themselves. Off by default
 * (AiPlatformSettings.heygenPlatform). Answers the same three tools the OAuth MCP path uses
 * (list_avatar_looks, create_video_from_avatar, get_video) in shapes the existing parsers read.
 * Private looks (the account's own avatar groups) are listed too, but callers must filter them by
 * heygen_org_avatars as a shared account (an unregistered look is shown to nobody); they are also
 * kept out of the public list. Errors never name the provider.
 */
@Injectable()
export class HeygenPlatformClient {
  private readonly logger = new Logger(HeygenPlatformClient.name);
  private voiceCache: { id: string; at: number } | null = null;
  private privateCache: { looks: any[]; at: number } | null = null;

  constructor(
    @Optional()
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai?: AiCoreService,
  ) {}

  /** The platform key while the mode is on, else null. */
  async key(): Promise<string | null> {
    if (!this.ai) return null;
    try {
      return await this.ai.heygenPlatformKey();
    } catch {
      return null;
    }
  }

  async available(): Promise<boolean> {
    return !!(await this.key());
  }

  /** USD of a clip of this length (System Console price heygen:* first, else the list price). */
  async usdFor(seconds: number): Promise<number> {
    const s = Math.max(1, Math.ceil(Number(seconds) || 0));
    const table = this.ai
      ? await this.ai
          .mediaCostUsd('heygen', 'avatar', { seconds: s })
          .catch(() => 0)
      : 0;
    return table > 0
      ? table
      : Math.round(s * HEYGEN_PLATFORM_USD_PER_SECOND * 10000) / 10000;
  }

  private async request(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<any> {
    const key = await this.key();
    if (!key) throw new Error(HEYGEN_PLATFORM_ERROR);
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        method: init.method ?? 'GET',
        headers: {
          'X-Api-Key': key,
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      this.logger.warn(
        `HeyGen platform ${path} failed: ${(err as Error).message}`,
      );
      throw new Error(HEYGEN_PLATFORM_ERROR);
    }
    const json = await res.json().catch(() => null);
    if (
      !res.ok ||
      (json &&
        json.error &&
        typeof json.error === 'object' &&
        json.error.message)
    ) {
      this.logger.warn(
        `HeyGen platform ${path} answered ${res.status}: ${JSON.stringify(json?.error ?? json)?.slice(0, 300)}`,
      );
      throw new Error(HEYGEN_PLATFORM_ERROR);
    }
    return json;
  }

  /** A stock voice for text clips (cached for an hour): Hindi first, then English. */
  private async defaultVoiceId(): Promise<string> {
    if (this.voiceCache && Date.now() - this.voiceCache.at < 3600_000)
      return this.voiceCache.id;
    const json = await this.request('/v2/voices');
    const voices: any[] = Array.isArray(json?.data?.voices)
      ? json.data.voices
      : [];
    const pick =
      voices.find((v) => /hindi/i.test(String(v?.language ?? ''))) ??
      voices.find((v) => /english/i.test(String(v?.language ?? ''))) ??
      voices[0];
    const id = String(pick?.voice_id ?? '');
    if (!id) throw new Error(HEYGEN_PLATFORM_ERROR);
    this.voiceCache = { id, at: Date.now() };
    return id;
  }

  /**
   * The account's own avatars (private avatar groups and their looks), cached 5 minutes. Best
   * effort: a failure gives [] (the public list is then not cleaned, so callers still filter).
   */
  async privateLooks(): Promise<any[]> {
    if (this.privateCache && Date.now() - this.privateCache.at < 300_000) return this.privateCache.looks;
    let looks: any[] = [];
    try {
      const groups = await this.request('/v2/avatar_group.list?include_public=false');
      const list: any[] = Array.isArray(groups?.data?.avatar_group_list) ? groups.data.avatar_group_list : [];
      for (const g of list.slice(0, 30)) {
        const gid = String(g?.id ?? g?.group_id ?? '');
        if (!/^[A-Za-z0-9_-]{4,120}$/.test(gid)) continue;
        try {
          looks = looks.concat(platformGroupLooks(await this.request(`/v2/avatar_group/${encodeURIComponent(gid)}/avatars`), gid));
        } catch {
          // One group failing does not hide the others.
        }
      }
    } catch (err) {
      this.logger.warn(`HeyGen platform private looks failed: ${(err as Error).message}`);
      return this.privateCache?.looks ?? [];
    }
    this.privateCache = { looks, at: Date.now() };
    return looks;
  }

  /** Same tool names as the OAuth MCP path; the answer is shaped for the existing parsers. */
  async call(tool: string, wanted: HeygenWanted): Promise<any> {
    if (tool === 'list_avatar_looks') {
      const limit = Number(wantedValue(wanted, 'limit')) || 40;
      const own = await this.privateLooks();
      if (wantedValue(wanted, 'ownership') === 'private')
        return { avatars: own.slice(0, Math.max(limit, 80)) };
      const json = await this.request('/v2/avatars');
      const ownIds = new Set(own.map((l) => String(l.id)));
      // /v2/avatars mixes the account's own avatars in: only HeyGen's public ones here.
      const avatars: any[] = (
        Array.isArray(json?.data?.avatars) ? json.data.avatars : []
      ).filter((a: any) => !ownIds.has(String(a?.avatar_id ?? a?.id ?? '')));
      return { avatars: avatars.slice(0, limit) };
    }
    if (tool === 'create_video_from_avatar') {
      const avatarId = wantedText(
        wanted,
        'avatarId',
        'avatar_id',
        'avatar_look_id',
        'look_id',
        'avatar',
      );
      if (!avatarId) throw new Error(HEYGEN_PLATFORM_ERROR);
      const audioUrl = wantedValue(wanted, 'audioUrl', 'audio_url') as
        string | undefined;
      const text = wantedValue(wanted, 'script', 'text', 'input_text') as
        string | undefined;
      const body = heygenGenerateBody({
        avatarId,
        audioUrl: audioUrl ?? null,
        text: text ?? null,
        voiceId: audioUrl ? null : await this.defaultVoiceId(),
        aspect: wantedValue(wanted, 'aspectRatio', 'aspect_ratio'),
        title: wantedValue(wanted, 'title') as string | undefined,
      });
      return this.request('/v2/video/generate', { method: 'POST', body });
    }
    if (tool === 'get_video') {
      const id = wantedText(wanted, 'video_id', 'videoId', 'id');
      if (!/^[A-Za-z0-9_-]{4,120}$/.test(id))
        throw new Error(HEYGEN_PLATFORM_ERROR);
      return this.request(
        `/v1/video_status.get?video_id=${encodeURIComponent(id)}`,
      );
    }
    throw new Error(HEYGEN_PLATFORM_ERROR);
  }
}
