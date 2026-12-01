import { BadRequestException } from '@nestjs/common';
import type { StudioTranslationService } from '../video-studio/translate/studio-translation.service.js';
import type { StudioActor } from '../video-studio/video-studio.service.js';
import { MCP_STUDIO_TRANSLATE_TOOLS } from './mcp-video-studio-translate.tools.js';
import { requireConfirm } from './mcp-tool.util.js';

export const STUDIO_TRANSLATE_TOOL_NAMES = new Set(MCP_STUDIO_TRANSLATE_TOOLS.map((t) => t.name));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCES = ['final', 'take'];
const PROVIDERS = ['heygen', 'elevenlabs', 'mock'];

function uuid(v: unknown, label: string): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!UUID.test(s)) throw new BadRequestException(`${label} must be a valid id (uuid)`);
  return s;
}
const optUuid = (v: unknown, label: string) => (v === undefined || v === null || v === '' ? undefined : uuid(v, label));
const optStr = (v: unknown, label: string, max: number, allowed?: string[]) => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > max) throw new BadRequestException(`${label} is not valid`);
  if (allowed && !allowed.includes(v)) throw new BadRequestException(`${label} must be one of: ${allowed.join(', ')}`);
  return v;
};
const optBool = (v: unknown, label: string) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw new BadRequestException(`${label} must be true or false`);
  return v;
};

function translateInput(args: Record<string, unknown>) {
  if (!Array.isArray(args.targets) || !args.targets.length || args.targets.some((t) => typeof t !== 'string' || t.length > 60))
    throw new BadRequestException('targets must be a list of languages');
  return {
    targets: (args.targets as string[]).slice(0, 10),
    lipSync: optBool(args.lipSync, 'lipSync'),
    keepCaptions: optBool(args.keepCaptions, 'keepCaptions'),
    source: optStr(args.source, 'source', 10, SOURCES),
    provider: optStr(args.provider, 'provider', 20, PROVIDERS),
  };
}

/** Internal fields the quote carries for the start; never shown. */
function publicQuote<T extends object>(q: T) {
  const { _source, _targets, ...rest } = q as T & { _source?: unknown; _targets?: unknown };
  void _source;
  void _targets;
  return rest;
}

export async function dispatchStudioTranslateTool(
  translate: StudioTranslationService,
  org: string,
  who: StudioActor,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case 'studio_list_library_videos':
      return translate.library(org);
    case 'studio_import_video':
      return translate.importVideo(org, who, {
        libraryVideoId: optUuid(args.libraryVideoId, 'libraryVideoId'),
        projectId: optUuid(args.projectId, 'projectId'),
        title: optStr(args.title, 'title', 200),
        language: optStr(args.language, 'language', 20),
        aspect: optStr(args.aspect, 'aspect', 5, ['9:16', '1:1', '16:9']),
      });
    case 'studio_translate_languages':
      return translate.languages(org);
    case 'studio_translate_quote':
      return publicQuote(await translate.quote(org, uuid(args.projectId, 'projectId'), translateInput(args) as never));
    case 'studio_translate_video': {
      requireConfirm(args, 'studio_translate_video');
      const cost = args.confirmCostUsd;
      if (cost !== undefined && cost !== null && (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0))
        throw new BadRequestException('confirmCostCredits must be a number, 0 or more.');
      const out = await translate.start(org, who, uuid(args.projectId, 'projectId'), {
        ...(translateInput(args) as object),
        confirm: true,
        confirmCostUsd: typeof cost === 'number' ? cost : undefined,
        idempotencyKey: optStr(args.idempotencyKey, 'idempotencyKey', 120),
      } as never);
      return out && typeof out === 'object' && 'quote' in out
        ? { ...out, quote: publicQuote((out as { quote: object }).quote) }
        : out;
    }
    case 'studio_get_translation':
      if (args.translationId) return translate.get(org, uuid(args.translationId, 'translationId'));
      if (args.projectId) return translate.listForProject(org, uuid(args.projectId, 'projectId'));
      throw new BadRequestException('Give translationId or projectId');
    default:
      throw new BadRequestException(`Unknown tool ${name}`);
  }
}
