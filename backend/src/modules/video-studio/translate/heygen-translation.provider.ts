import { Injectable, Optional } from '@nestjs/common';
import {
  findProvider,
  providerDefaults,
} from '../../connected-apps/connected-apps.providers.js';
import { toolResultJson } from '../../connected-apps/connected-apps.util.js';
import { McpAppClient } from '../../connected-apps/mcp-app.client.js';
import {
  buildToolArgs,
  pickList,
  pickString,
  videoState,
} from '../../heygen-videos/heygen-videos.util.js';
import { isRemoteId, safeHttpsUrl } from '../providers/video-provider.util.js';
import type {
  StudioTranslationProvider,
  TranslationPollResult,
  TranslationStartRequest,
  TranslationStartResult,
} from './translation-provider.port.js';

const APP = 'heygen';
const DETAILS = { source: 'video_studio_translate' };

/** `schemaOnly`: sent only when the live tool schema names it (older tool versions). */
type Wanted = Array<{ aliases: string[]; value: unknown; schemaOnly?: boolean }>;

/** Language names from list_video_translation_languages (the plan's own list first). */
export function heygenLanguageNames(raw: unknown): string[] {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const data = obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data) ? obj.data : obj;
  for (const key of ['available_on_current_plan', 'availableOnCurrentPlan', 'languages', 'supported_languages']) {
    const list = data[key];
    if (Array.isArray(list)) {
      return list
        .map((v: unknown) =>
          typeof v === 'string' ? v : (v as any)?.name ?? (v as any)?.language ?? '',
        )
        .filter((v: unknown): v is string => typeof v === 'string' && !!v.trim())
        .map((v) => v.trim());
    }
  }
  return pickList(raw, ['data', 'languages'])
    .map((v: any) => (typeof v === 'string' ? v : v?.name))
    .filter((v: unknown): v is string => typeof v === 'string' && !!v);
}

/** The translation id(s) from create_video_translation (one per language). */
export function heygenTranslationId(raw: unknown): string | null {
  const direct = pickString(raw, [
    'video_translation_id',
    'videoTranslationId',
    'id',
    'data.video_translation_id',
    'data.id',
  ]);
  if (direct) return direct;
  const obj = raw as any;
  const list =
    obj?.video_translation_ids ?? obj?.videoTranslationIds ?? obj?.data?.video_translation_ids;
  if (Array.isArray(list) && typeof list[0] === 'string') return list[0];
  return null;
}

/**
 * HeyGen video translation through Settings → Connected Apps (the org's OAuth MCP connection;
 * owner rule: never an API key). Lip sync on: HeyGen redraws the mouth for the new words
 * (mode "precision"). Lip sync off: translateAudioOnly (the voice only, the picture as it was).
 * Paid from the HeyGen plan, so Leadhood charges 0 credits.
 */
@Injectable()
export class HeygenTranslationProvider implements StudioTranslationProvider {
  readonly id = 'heygen' as const;
  readonly lipSync = true;

  constructor(@Optional() private readonly mcp?: McpAppClient) {}

  async isAvailable(orgId: string): Promise<boolean> {
    if (!this.mcp) return false;
    const conn = await this.mcp.connection(orgId, APP);
    return !!conn && conn.status === 'active' && conn.enabled === true;
  }

  /** settings.monthlyMinuteCap of the connection (null = no cap). */
  async minuteCap(orgId: string): Promise<number | null> {
    if (!this.mcp) return null;
    const conn = await this.mcp.connection(orgId, APP);
    const provider = findProvider(APP);
    const settings = {
      ...(provider ? providerDefaults(provider) : {}),
      ...((conn?.settings as Record<string, unknown>) ?? {}),
    };
    const cap = settings.monthlyMinuteCap;
    return typeof cap === 'number' && Number.isFinite(cap) ? cap : null;
  }

  private async call(orgId: string, tool: string, wanted: Wanted): Promise<any> {
    if (!this.mcp) throw new Error('HeyGen is not connected (Settings → Connected Apps)');
    const schema = await this.mcp.toolSchema(orgId, APP, tool);
    const known = !!schema && Object.keys((schema.properties as object) ?? {}).length > 0;
    const args = buildToolArgs(
      schema,
      wanted.filter((w) => known || !w.schemaOnly).map(({ aliases, value }) => ({ aliases, value })),
    );
    const result = await this.mcp.callTool(orgId, APP, tool, args, {
      userId: null,
      details: DETAILS,
    });
    return toolResultJson(result);
  }

  async languages(orgId: string): Promise<string[] | null> {
    try {
      const names = heygenLanguageNames(await this.call(orgId, 'list_video_translation_languages', []));
      return names.length ? names : null;
    } catch {
      return null;
    }
  }

  async start(orgId: string, req: TranslationStartRequest): Promise<TranslationStartResult> {
    if (!safeHttpsUrl(req.videoUrl)) {
      throw new Error('HeyGen needs a cloud link to the video. File storage is not set up for links.');
    }
    // Never retried: a second call could make (and bill) a second translation.
    const created = await this.call(orgId, 'create_video_translation', [
      { aliases: ['video'], value: { type: 'url', url: req.videoUrl } },
      { aliases: ['video_url', 'videoUrl', 'url'], value: req.videoUrl, schemaOnly: true },
      {
        aliases: ['outputLanguages', 'output_languages'],
        value: [req.targetLanguage],
      },
      { aliases: ['outputLanguage', 'output_language'], value: req.targetLanguage, schemaOnly: true },
      { aliases: ['translateAudioOnly', 'translate_audio_only'], value: !req.lipSync },
      { aliases: ['mode'], value: req.lipSync ? 'precision' : 'speed' },
      { aliases: ['title'], value: req.title.slice(0, 120) },
      { aliases: ['speakerNum', 'speaker_num'], value: 1 },
      { aliases: ['keepTheSameFormat', 'keep_the_same_format'], value: true },
    ]);
    const jobId = heygenTranslationId(created);
    if (!jobId || !isRemoteId(jobId)) {
      throw new Error('HeyGen did not return a translation id. Check HeyGen before trying again.');
    }
    return { jobId };
  }

  async poll(orgId: string, jobId: string): Promise<TranslationPollResult> {
    if (!isRemoteId(jobId)) return { done: true, error: 'Not a HeyGen translation id' };
    const raw = await this.call(orgId, 'get_video_translation', [
      { aliases: ['videoTranslationId', 'video_translation_id', 'id'], value: jobId },
    ]);
    const detail =
      raw && typeof raw === 'object' && raw.status === undefined && raw.data && typeof raw.data === 'object'
        ? raw.data
        : raw;
    const state = videoState(detail?.status);
    if (state === 'failed') {
      return {
        done: true,
        error: (
          pickString(detail, ['failure_message', 'message', 'error.message', 'error']) ||
          'HeyGen could not translate this video'
        ).slice(0, 300),
      };
    }
    if (state !== 'completed') return { done: false };
    const url = pickString(detail, ['video_url', 'url', 'download_url', 'videoUrl']);
    if (!url || !safeHttpsUrl(url)) return { done: true, error: 'HeyGen gave no download link' };
    return { done: true, url, costUsd: 0 };
  }
}
