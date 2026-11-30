import { slimStudioProject } from './mcp-studio-slim.util.js';
import { BadRequestException } from '@nestjs/common';
import type { StudioSkillsService } from '../video-studio/skills/studio-skills.service.js';
import type { StudioReferencesService } from '../video-studio/references/studio-references.service.js';
import type { VideoStudioService, StudioActor } from '../video-studio/video-studio.service.js';
import { MCP_STUDIO_LIBRARY_TOOLS } from './mcp-video-studio-library.tools.js';
import { requireConfirm } from './mcp-tool.util.js';

export const STUDIO_LIBRARY_TOOL_NAMES = new Set(MCP_STUDIO_LIBRARY_TOOLS.map((t) => t.name));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKILL = /^([0-9a-f-]{36}|starter:[a-z0-9-]{1,80})$/i;
const MAX_BASE64_CHARS = 34 * 1024 * 1024;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function need(v: unknown, label: string, re: RegExp): string {
  const s = str(v);
  if (!s || !re.test(s)) throw new BadRequestException(`${label} is not valid`);
  return s;
}

function base64(v: unknown, label: string): Buffer {
  const s = str(v);
  if (!s) throw new BadRequestException(`${label} is required`);
  if (s.length > MAX_BASE64_CHARS) throw new BadRequestException(`${label} is too big`);
  const buf = Buffer.from(s.replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) throw new BadRequestException(`${label} is not base64`);
  return buf;
}

/** null clears, undefined leaves it, an array of strings sets it. */
function ids(v: unknown, label: string): string[] | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string'))
    throw new BadRequestException(`${label} must be a list of ids`);
  return v as string[];
}

export interface StudioLibraryDeps {
  studio: VideoStudioService;
  skills: StudioSkillsService;
  references: StudioReferencesService;
}

/** The skill / reference / brief tools (the caller already checked the module and permission). */
export async function dispatchStudioLibraryTool(
  deps: StudioLibraryDeps,
  org: string,
  who: StudioActor,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case 'studio_list_skills':
      return deps.skills.list(org);
    case 'studio_get_skill':
      return deps.skills.get(org, need(args.skillId, 'skillId', SKILL));
    case 'studio_import_skill': {
      const body = args.fileData !== undefined ? base64(args.fileData, 'fileData') : str(args.text);
      if (!body) throw new BadRequestException('Give fileData (base64) or text');
      return deps.skills.parseUpload(org, body, str(args.fileName) ?? null);
    }
    case 'studio_draft_skill_ai':
      return deps.skills.draftWithAi(org, String(args.description ?? ''));
    case 'studio_save_skill': {
      requireConfirm(args, 'studio_save_skill');
      if (!isPlain(args.skill)) throw new BadRequestException('skill must be an object');
      const id = str(args.skillId);
      return id
        ? deps.skills.update(org, who, need(id, 'skillId', UUID), args.skill)
        : deps.skills.create(org, who, args.skill);
    }
    case 'studio_copy_starter_skill':
      return deps.skills.copyStarter(org, who, need(args.skillId, 'skillId', SKILL));
    case 'studio_add_skill_rule':
      requireConfirm(args, 'studio_add_skill_rule');
      return deps.skills.addRule(org, who, need(args.skillId, 'skillId', SKILL), String(args.text ?? ''), str(args.commentId) ?? null);
    case 'studio_delete_skill':
      requireConfirm(args, 'studio_delete_skill');
      return deps.skills.remove(org, who, need(args.skillId, 'skillId', UUID));
    case 'studio_list_references':
      return deps.references.list(org);
    case 'studio_get_reference':
      return deps.references.get(org, need(args.referenceId, 'referenceId', UUID));
    case 'studio_upload_reference': {
      const title = str(args.title) ?? null;
      if (args.fileData !== undefined) return deps.references.upload(org, who, base64(args.fileData, 'fileData'), title);
      const url = str(args.fileUrl);
      if (!url) throw new BadRequestException('Give fileUrl or fileData');
      return deps.references.addFromLink(org, who, url, title);
    }
    case 'studio_analyze_reference':
      requireConfirm(args, 'studio_analyze_reference');
      return deps.references.analyze(org, who, need(args.referenceId, 'referenceId', UUID));
    case 'studio_delete_reference':
      requireConfirm(args, 'studio_delete_reference');
      return deps.references.remove(org, who, need(args.referenceId, 'referenceId', UUID));
    case 'studio_make_voiceover': {
      requireConfirm(args, 'studio_make_voiceover');
      const t = str(args.text);
      if (!t) throw new BadRequestException('text is required');
      if (t.length > 5000) throw new BadRequestException('text can be at most 5000 characters');
      const provider = str(args.provider);
      if (provider && !['gemini', 'elevenlabs'].includes(provider))
        throw new BadRequestException('provider must be gemini or elevenlabs');
      const speed = args.speed;
      if (speed !== undefined && speed !== null && (typeof speed !== 'number' || !Number.isFinite(speed)))
        throw new BadRequestException('speed must be a number');
      return deps.studio.makeVoiceover(org, who, {
        text: t,
        provider: provider ?? null,
        voiceId: str(args.voiceId)?.slice(0, 120) ?? null,
        model: str(args.model)?.slice(0, 80) ?? null,
        language: str(args.language)?.slice(0, 20) ?? null,
        speed: typeof speed === 'number' ? speed : null,
      });
    }
    case 'studio_set_project_brief': {
      const text = (v: unknown, label: string, max: number) => {
        if (v === undefined || v === null) return v as null | undefined;
        if (typeof v !== 'string') throw new BadRequestException(`${label} must be text`);
        if (v.length > max) throw new BadRequestException(`${label} can be at most ${max} characters`);
        return v;
      };
      return slimStudioProject(await deps.studio.setBrief(org, need(args.projectId, 'projectId', UUID), {
        skillIds: ids(args.skillIds, 'skillIds'),
        referenceIds: ids(args.referenceIds, 'referenceIds'),
        userScript: text(args.userScript, 'userScript', 8000),
        instructions: text(args.instructions, 'instructions', 2000),
        extraAssetKeys: ids(args.extraAssetKeys, 'extraAssetKeys'),
      }));
    }
    case 'studio_list_project_assets':
      return deps.studio.listProjectAssets(org, need(args.projectId, 'projectId', UUID));
    case 'studio_add_project_asset': {
      const projectId = need(args.projectId, 'projectId', UUID);
      const note = str(args.note) ?? null;
      const fileName = str(args.fileName) ?? null;
      const materialIds = ids(args.materialIds, 'materialIds') ?? [];
      const productMediaIds = ids(args.productMediaIds, 'productMediaIds') ?? [];
      const productIds = ids(args.productIds, 'productIds') ?? [];
      if (materialIds.length || productMediaIds.length || productIds.length)
        return deps.studio.addProjectAssetsFromLibrary(org, projectId, { materialIds, productMediaIds, productIds });
      if (args.fileData !== undefined)
        return deps.studio.addProjectAsset(org, projectId, { file: base64(args.fileData, 'fileData'), fileName, note });
      const url = str(args.fileUrl);
      if (!url) throw new BadRequestException('Give fileUrl or fileData');
      return deps.studio.addProjectAsset(org, projectId, { url, fileName, note });
    }
    case 'studio_create_asset_upload_link':
      return deps.studio.createProjectAssetUploadLink(org, who.userId, need(args.projectId, 'projectId', UUID), {
        fileName: str(args.fileName) ?? null,
        note: str(args.note) ?? null,
      });
    case 'studio_update_project_asset': {
      const key = str(args.key);
      if (!key) throw new BadRequestException('key is required');
      return slimStudioProject(await deps.studio.setBrief(org, need(args.projectId, 'projectId', UUID), {
        extraAssetNotes: { [key]: str(args.note) ?? null },
      }));
    }
    case 'studio_remove_project_asset': {
      requireConfirm(args, 'studio_remove_project_asset');
      const key = str(args.key);
      if (!key) throw new BadRequestException('key is required');
      return slimStudioProject(await deps.studio.removeProjectAsset(org, need(args.projectId, 'projectId', UUID), key));
    }
    case 'studio_place_project_assets':
      requireConfirm(args, 'studio_place_project_assets');
      return slimStudioProject(await deps.studio.placeProjectAssets(org, need(args.projectId, 'projectId', UUID)));
    default:
      throw new BadRequestException(`Unknown tool ${name}`);
  }
}
