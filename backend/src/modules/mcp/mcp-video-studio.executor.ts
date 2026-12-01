import {
  STUDIO_BACKGROUND_TOOL_NAMES,
  dispatchStudioBackgroundTool,
} from './mcp-video-studio-background.tools.js';
import { StudioBackgroundService } from '../video-studio/background/studio-background.service.js';
import {
  STUDIO_AUTO_EDIT_TOOL_NAMES,
  dispatchStudioAutoEditTool,
} from './mcp-video-studio-auto-edit.tools.js';
import { StudioAutoEditService } from '../video-studio/auto-edit/studio-auto-edit.service.js';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { StudioSkillsService } from '../video-studio/skills/studio-skills.service.js';
import { StudioReferencesService } from '../video-studio/references/studio-references.service.js';
import { StudioReviewService } from '../video-studio/review/studio-review.service.js';
import { StudioTranslationService } from '../video-studio/translate/studio-translation.service.js';
import {
  STUDIO_TRANSLATE_TOOL_NAMES,
  dispatchStudioTranslateTool,
} from './mcp-video-studio-translate.executor.js';
import {
  STUDIO_REVIEW_TOOL_NAMES,
  dispatchStudioReviewTool,
} from './mcp-video-studio-review.executor.js';
import {
  STUDIO_LIBRARY_TOOL_NAMES,
  dispatchStudioLibraryTool,
} from './mcp-video-studio-library.executor.js';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { captionStyleCatalog } from '../video-studio/captions/captions-core.js';
import {
  VideoStudioService,
  type StudioActor,
} from '../video-studio/video-studio.service.js';
import { StudioVoicesService } from '../video-studio/studio-voices.service.js';
import { StudioAvatarsService } from '../video-studio/studio-avatars.service.js';
import { StudioAvatarClipService } from '../video-studio/avatar/studio-avatar-clip.service.js';
import {
  STUDIO_AVATAR_TOOL_NAMES,
  STUDIO_MCP_STOCK_AVATARS,
} from './mcp-video-studio-avatars.tools.js';
import { StudioBriefPlansService } from '../video-studio/studio-brief-plans.service.js';
import { StudioConsentsService } from '../video-studio/studio-consents.service.js';
import { StudioDictionaryService } from '../video-studio/studio-dictionary.service.js';
import { StudioWhatsappService } from '../video-studio/studio-whatsapp.service.js';
import {
  STUDIO_TRUST_TOOL_NAMES,
  dispatchStudioTrustTool,
} from './mcp-video-studio-trust.tools.js';
import { StudioBrainstormService } from '../video-studio/studio-brainstorm.service.js';
import { StudioFlowWebService } from '../video-studio/flow/studio-flow-web.service.js';
import type {
  StudioBrollGenerateWithInput,
  StudioBrollRegenerateInput,
  StudioBrollSwapInput,
} from '../video-studio/studio-broll.service.js';
import type { StudioAspect, TimelineV1 } from '../video-studio/studio.types.js';
import {
  ProEditError,
  addGraphic,
  applyClipMotion,
  applyEffects,
  applyTransitions,
  applyVoiceEnhance,
  proEditOptions,
} from '../video-studio/studio-pro-edit.util.js';
import {
  MCP_VIDEO_STUDIO_TOOLS,
  STUDIO_MCP_ASPECTS,
  STUDIO_MCP_CHANNELS,
  STUDIO_MCP_PLACEMENTS,
  STUDIO_MCP_PROVIDERS,
  STUDIO_MCP_QUALITIES,
  STUDIO_MCP_STATUSES,
  STUDIO_MCP_STEPS,
  STUDIO_MCP_SWAP_KINDS,
  STUDIO_MCP_TTS_PROVIDERS,
} from './mcp-video-studio.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';
import {
  dedupeStudioProject,
  slimStudioProject,
} from './mcp-studio-slim.util.js';
import { textOf } from '../../shared/utils/text-of.util.js';

const NAMES = new Set(MCP_VIDEO_STUDIO_TOOLS.map((t) => t.name));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The code VideoStudioService puts on a refusal that only needs the cost confirmed. */
const COST_CONFIRM_CODE = 'studio_cost_confirm_needed';

const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
const isPlain = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function uuid(v: unknown, label: string): string {
  const s = str(v);
  if (!s || !UUID.test(s))
    throw new BadRequestException(`${label} must be a valid id (uuid)`);
  return s;
}

function oneOf<T extends string>(
  v: unknown,
  label: string,
  allowed: readonly string[],
): T | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !allowed.includes(v))
    throw new BadRequestException(
      `${label} must be one of: ${allowed.join(', ')}`,
    );
  return v as T;
}

/** undefined = not given; otherwise trimmed text of at most `max` characters. */
function text(v: unknown, label: string, max: number): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string')
    throw new BadRequestException(`${label} must be text`);
  const s = v.trim();
  if (s.length > max)
    throw new BadRequestException(`${label} can be at most ${max} characters`);
  return s || undefined;
}

function plainObject(v: unknown, label: string): Record<string, unknown> {
  if (!isPlain(v)) throw new BadRequestException(`${label} must be an object`);
  return v;
}

/** The voice fields of studio_set_project_voice / studio_create_project, only those given. */
export function studioVoiceArgs(v: unknown): Record<string, unknown> {
  const src = isPlain(v) ? v : {};
  const num = (x: unknown, label: string) => {
    if (x === undefined || x === null) return undefined;
    if (typeof x !== 'number' || !Number.isFinite(x))
      throw new BadRequestException(`${label} must be a number`);
    return x;
  };
  return definedOnly({
    voiceId: text(src.voiceId, 'voiceId', 120),
    provider: oneOf<string>(src.provider, 'provider', STUDIO_MCP_TTS_PROVIDERS),
    model: text(src.model, 'model', 80),
    studioVoiceId:
      src.studioVoiceId === undefined || src.studioVoiceId === null
        ? undefined
        : uuid(src.studioVoiceId, 'studioVoiceId'),
    stability: num(src.stability, 'stability'),
    similarity: num(src.similarity, 'similarity'),
    speed: num(src.speed, 'speed'),
  });
}

/** studio_save_brief_plan's plan: an object; tone 'brand' = the brand tone (null). Keys are checked by the service. */
export function studioBriefPlanArgs(v: unknown): Record<string, unknown> {
  const plan = { ...plainObject(v, 'plan') };
  if (plan.tone === 'brand') plan.tone = null;
  return plan;
}

/** The amount a person agreed to. Never guessed: a missing value stays missing. */
export function studioConfirmCost(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
    throw new BadRequestException(
      'confirmCostCredits must be the estimated cost in credits (a number, 0 or more).',
    );
  return v;
}

/** The rename / set-default fields of studio_update_voice / studio_update_avatar, only those given. */
export function itemPatch(args: Record<string, unknown>): {
  name?: string;
  isDefault?: true;
} {
  const out: { name?: string; isDefault?: true } = {};
  const name = text(args.name, 'name', 120);
  if (name) out.name = name;
  if (args.isDefault !== undefined && args.isDefault !== null) {
    if (args.isDefault !== true)
      throw new BadRequestException(
        'isDefault can only be true: to change the default, set another one as the default.',
      );
    out.isDefault = true;
  }
  if (!out.name && !out.isDefault)
    throw new BadRequestException('Send a new name or isDefault: true.');
  return out;
}

/** The estimate inside a "confirm the cost first" refusal, or null for any other error. */
export function studioCostConfirmEstimate(err: unknown): number | null {
  if (!(err instanceof HttpException)) return null;
  const body = err.getResponse();
  if (!isPlain(body) || body.code !== COST_CONFIRM_CODE) return null;
  const usd = Number(body.estimateUsd);
  return Number.isFinite(usd) ? usd : 0;
}

/**
 * AI + Human Video Studio over MCP: the same service, module switch and permission
 * (manage_marketing; org settings owner/admin) as the web app. While the org's `videoStudio`
 * module is off every tool answers VIDEO_STUDIO_NOT_ENABLED (and is hidden from tools/list by
 * McpExecutorService.hiddenTools).
 */
@Injectable()
export class McpVideoStudioExecutor {
  constructor(
    private readonly studio: VideoStudioService,
    private readonly voices: StudioVoicesService,
    private readonly briefPlans: StudioBriefPlansService,
    private readonly brainstorms: StudioBrainstormService,
    private readonly flow: StudioFlowWebService,
    @Optional() private readonly skills?: StudioSkillsService,
    @Optional() private readonly references?: StudioReferencesService,
    @Optional() private readonly review?: StudioReviewService,
    @Optional() private readonly translate?: StudioTranslationService,
    @Optional() private readonly avatars?: StudioAvatarsService,
    @Optional() private readonly avatarClips?: StudioAvatarClipService,
    @Optional() private readonly backgrounds?: StudioBackgroundService,
    @Optional()
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai?: AiCoreService,
    @Optional() private readonly consents?: StudioConsentsService,
    @Optional() private readonly dictionary?: StudioDictionaryService,
    @Optional() private readonly whatsapp?: StudioWhatsappService,
    @Optional() private readonly autoEdit?: StudioAutoEditService,
  ) {}

  handles(name: string): boolean {
    return (
      NAMES.has(name) ||
      STUDIO_TRUST_TOOL_NAMES.has(name) ||
      STUDIO_AVATAR_TOOL_NAMES.has(name) ||
      STUDIO_LIBRARY_TOOL_NAMES.has(name) ||
      STUDIO_REVIEW_TOOL_NAMES.has(name) ||
      STUDIO_TRANSLATE_TOOL_NAMES.has(name) ||
      STUDIO_BACKGROUND_TOOL_NAMES.has(name) ||
      STUDIO_AUTO_EDIT_TOOL_NAMES.has(name)
    );
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    // Off for the org: exactly the app's 403 text (VIDEO_STUDIO_NOT_ENABLED), before anything else.
    await this.studio.assertEnabled(org);
    if (
      !hasEffectivePermission(
        actor.role,
        actor.grantedPermissions,
        Permission.MANAGE_MARKETING,
      )
    ) {
      throw new ForbiddenException(
        'The Video Studio needs the marketing permission.',
      );
    }
    const who: StudioActor = { userId: actor.userId || null, role: actor.role };
    const projectId = () => uuid(args.projectId, 'projectId');
    const slotId = () => {
      const id = text(args.slotId, 'slotId', 60);
      if (!id) throw new BadRequestException('slotId is required');
      return id;
    };

    if (STUDIO_TRUST_TOOL_NAMES.has(name)) {
      return dispatchStudioTrustTool(
        {
          avatars: this.avatars,
          consents: this.consents,
          dictionary: this.dictionary,
          whatsapp: this.whatsapp,
        },
        org,
        who,
        name,
        args,
      );
    }
    if (STUDIO_AVATAR_TOOL_NAMES.has(name)) {
      if (!this.avatars)
        throw new BadRequestException(
          'Saved avatars are not available on this server.',
        );
      return this.dispatchAvatar(org, who, name, args);
    }
    if (STUDIO_BACKGROUND_TOOL_NAMES.has(name)) {
      if (!this.backgrounds)
        throw new BadRequestException(
          'Video backgrounds are not available on this server.',
        );
      return dispatchStudioBackgroundTool(
        this.backgrounds,
        org,
        who.userId,
        name,
        args,
        (notDone, run) => this.orAskForCost(notDone, run),
      );
    }
    if (STUDIO_AUTO_EDIT_TOOL_NAMES.has(name)) {
      if (!this.autoEdit)
        throw new BadRequestException(
          'Auto edit is not available on this server.',
        );
      return dispatchStudioAutoEditTool(this.autoEdit, org, who, args, (notDone, run) =>
        this.orAskForCost(notDone, run),
      );
    }
        if (STUDIO_TRANSLATE_TOOL_NAMES.has(name)) {
      if (!this.translate)
        throw new BadRequestException(
          'Video translation is not available on this server.',
        );
      return dispatchStudioTranslateTool(this.translate, org, who, name, args);
    }
    if (STUDIO_REVIEW_TOOL_NAMES.has(name)) {
      if (!this.review)
        throw new BadRequestException(
          'Video reviews are not available on this server.',
        );
      return dispatchStudioReviewTool(this.review, org, who, name, args);
    }
    if (STUDIO_LIBRARY_TOOL_NAMES.has(name)) {
      if (!this.skills || !this.references)
        throw new BadRequestException(
          'Video skills are not available on this server.',
        );
      return dispatchStudioLibraryTool(
        {
          studio: this.studio,
          skills: this.skills,
          references: this.references,
        },
        org,
        who,
        name,
        args,
      );
    }

    switch (name) {
      case 'studio_list_caption_styles':
        return captionStyleCatalog({
          family:
            typeof args.family === 'string' ? args.family.trim() : undefined,
          look: typeof args.look === 'string' ? args.look.trim() : undefined,
        });
      case 'studio_get_config':
        return this.studio.config(org, who);
      case 'studio_list_ai_models':
        if (!this.ai)
          throw new BadRequestException(
            'AI models are not available on this server.',
          );
        return this.ai.studioModelOptions(org);
      case 'studio_update_settings':
        // The service checks every key and merges only the sent ones over the saved settings.
        return this.studio.updateSettings(
          org,
          who,
          plainObject(args.settings, 'settings'),
        );
      case 'studio_list_projects':
        return this.studio.listProjects(
          org,
          oneOf(args.status, 'status', STUDIO_MCP_STATUSES),
        );
      case 'studio_create_project':
        return this.studio.createProject(
          org,
          who,
          definedOnly({
            title: text(args.title, 'title', 200),
            aspect: str(args.aspect),
            mode: str(args.mode),
            preset: str(args.preset),
            build:
              args.build === undefined || args.build === null
                ? undefined
                : plainObject(args.build, 'build'),
            language: str(args.language),
            source: plainObject(args.source, 'source'),
            voice:
              args.voice === undefined || args.voice === null
                ? undefined
                : studioVoiceArgs(plainObject(args.voice, 'voice')),
          }),
        );
      case 'studio_get_project':
        return dedupeStudioProject(
          await this.studio.getProject(org, projectId()),
        );
      case 'studio_get_activity':
        return this.studio.getActivity(org, projectId());
      case 'studio_write_script': {
        const id = projectId();
        const source =
          args.source === undefined || args.source === null
            ? undefined
            : plainObject(args.source, 'source');
        return slimStudioProject(
          await this.studio.generateScript(org, who, id, source),
        );
      }
      case 'studio_update_project': {
        const id = projectId();
        const patch: {
          title?: string;
          aspect?: string;
          language?: string;
          settings?: { captionScript: string };
        } = {};
        if (typeof args.title === 'string') patch.title = args.title;
        if (args.aspect !== undefined)
          patch.aspect = oneOf(args.aspect, 'aspect', STUDIO_MCP_ASPECTS);
        if (typeof args.language === 'string' && args.language.trim())
          patch.language = args.language.trim();
        const captionScript = oneOf<string>(
          args.captionScript,
          'captionScript',
          ['auto', 'roman', 'native'],
        );
        if (captionScript) patch.settings = { captionScript };
        if (!Object.keys(patch).length)
          throw new BadRequestException(
            'Send a title, an aspect, a language or a caption writing',
          );
        return slimStudioProject(
          await this.studio.updateProject(org, id, patch as never),
        );
      }
      case 'studio_keep_take': {
        const takeId =
          typeof args.takeId === 'string' ? args.takeId.trim() : '';
        if (!takeId) throw new BadRequestException('takeId is required');
        return this.studio.keepTake(org, takeId, args.what);
      }
      case 'studio_update_script': {
        const id = projectId();
        const hasScript = args.script !== undefined && args.script !== null;
        const approve = args.approve === true;
        if (!hasScript && !approve)
          throw new BadRequestException(
            'Send the whole script to save it, or approve=true to approve the saved one',
          );
        let project: unknown;
        if (hasScript)
          project = await this.studio.updateProject(org, id, {
            script: plainObject(args.script, 'script'),
          });
        if (approve) project = await this.studio.approveScript(org, id);
        return slimStudioProject(project);
      }
      case 'studio_estimate_cost':
        return this.studio.estimate(org, projectId());
      case 'studio_list_video_providers':
        return this.studio.videoProviders(org, who.userId);
      case 'studio_process_project': {
        const id = projectId();
        const fromStep = oneOf(args.fromStep, 'fromStep', STUDIO_MCP_STEPS);
        const confirmCostUsd = studioConfirmCost(args.confirmCostUsd);
        const idempotencyKey = text(args.idempotencyKey, 'idempotencyKey', 120);
        return this.orAskForCost('The AI edit was not started.', async () =>
          slimStudioProject(
            await this.studio.process(
              org,
              who,
              id,
              definedOnly({ fromStep, confirmCostUsd, idempotencyKey }),
            ),
          ),
        );
      }
      case 'studio_update_timeline':
        return slimStudioProject(
          await this.studio.saveTimeline(
            org,
            projectId(),
            plainObject(args.timeline, 'timeline'),
          ),
        );
      case 'studio_get_edit_options':
        return proEditOptions();
      case 'studio_set_transitions':
      case 'studio_set_effects':
      case 'studio_set_clip_motion':
      case 'studio_set_voice_enhance':
      case 'studio_add_graphic': {
        const id = projectId();
        const { project } = await this.studio.getProject(org, id);
        if (!project.timeline) {
          throw new BadRequestException(
            'This video has no timeline yet. Run the AI edit first.',
          );
        }
        const current = project.timeline as TimelineV1;
        let next: TimelineV1;
        try {
          next =
            name === 'studio_set_transitions'
              ? applyTransitions(current, args)
              : name === 'studio_set_effects'
                ? applyEffects(current, args)
                : name === 'studio_set_clip_motion'
                  ? applyClipMotion(current, args)
                  : name === 'studio_set_voice_enhance'
                    ? applyVoiceEnhance(current, args)
                    : addGraphic(current, args);
        } catch (err) {
          if (err instanceof ProEditError)
            throw new BadRequestException(err.message);
          throw err;
        }
        return slimStudioProject(await this.studio.saveTimeline(org, id, next));
      }
      case 'studio_swap_broll': {
        const id = projectId();
        const slot = slotId();
        const kind = oneOf<StudioBrollSwapInput['kind']>(
          args.kind,
          'kind',
          STUDIO_MCP_SWAP_KINDS,
        );
        if (!kind) throw new BadRequestException('kind is required');
        const input: StudioBrollSwapInput = {
          kind,
          ...definedOnly({
            productId:
              args.productId === undefined || args.productId === null
                ? undefined
                : uuid(args.productId, 'productId'),
            assetId:
              args.assetId === undefined || args.assetId === null
                ? undefined
                : uuid(args.assetId, 'assetId'),
            prompt: text(args.prompt, 'prompt', 1000),
          }),
        };
        const asset = await this.studio.swapBroll(org, id, slot, input);
        return asset ?? { cleared: true, slotId: slot };
      }
      case 'studio_regenerate_broll': {
        const id = projectId();
        const slot = slotId();
        const input: StudioBrollRegenerateInput = definedOnly({
          prompt: text(args.prompt, 'prompt', 1000),
          provider: oneOf<NonNullable<StudioBrollRegenerateInput['provider']>>(
            args.provider,
            'provider',
            STUDIO_MCP_PROVIDERS,
          ),
          model: text(args.model, 'model', 120),
          confirmCostUsd: studioConfirmCost(args.confirmCostUsd),
          idempotencyKey: text(args.idempotencyKey, 'idempotencyKey', 120),
        });
        return this.orAskForCost('Nothing was made.', () =>
          this.studio.regenerateBroll(org, id, slot, input),
        );
      }
      case 'studio_list_generate_tools': {
        const aspect = oneOf<StudioAspect>(
          args.aspect,
          'aspect',
          STUDIO_MCP_ASPECTS,
        );
        const seconds = Number(args.seconds);
        return this.studio.generateTools(org, {
          projectId: args.projectId ? projectId() : null,
          slotId: args.projectId && args.slotId ? slotId() : null,
          aspect: aspect ?? null,
          seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
        });
      }
      case 'studio_generate_broll': {
        const id = projectId();
        const slot = slotId();
        const veoRaw =
          args.veo && typeof args.veo === 'object' && !Array.isArray(args.veo)
            ? (args.veo as Record<string, unknown>)
            : null;
        const refs = Array.isArray(veoRaw?.referenceUrls)
          ? (veoRaw.referenceUrls as unknown[])
              .slice(0, 3)
              .map((u, i) => text(u, `veo.referenceUrls[${i}]`, 2000))
              .filter((u): u is string => !!u)
          : undefined;
        const tool = text(args.tool, 'tool', 200);
        if (!tool)
          throw new BadRequestException(
            'tool is required (from studio_list_generate_tools)',
          );
        const input: StudioBrollGenerateWithInput = {
          tool,
          ...definedOnly({
            prompt: text(args.prompt, 'prompt', 1000),
            productId: text(args.productId, 'productId', 60),
            mediaUrl: text(args.mediaUrl, 'mediaUrl', 2000),
            mediaKind: oneOf<'photo' | 'video'>(args.mediaKind, 'mediaKind', [
              'photo',
              'video',
            ]),
            veo: veoRaw
              ? definedOnly({
                  referenceUrls: refs,
                  firstFrameUrl: text(
                    veoRaw.firstFrameUrl,
                    'veo.firstFrameUrl',
                    2000,
                  ),
                  lastFrameUrl: text(
                    veoRaw.lastFrameUrl,
                    'veo.lastFrameUrl',
                    2000,
                  ),
                  extendFromAssetId: text(
                    veoRaw.extendFromAssetId,
                    'veo.extendFromAssetId',
                    60,
                  ),
                })
              : undefined,
            confirmCostUsd: studioConfirmCost(args.confirmCostUsd),
            idempotencyKey: text(args.idempotencyKey, 'idempotencyKey', 120),
          }),
        };
        return this.orAskForCost('Nothing was made.', () =>
          this.studio.generateWith(org, id, slot, input),
        );
      }
      case 'studio_render_project': {
        const id = projectId();
        const quality =
          oneOf<'preview' | 'final'>(
            args.quality,
            'quality',
            STUDIO_MCP_QUALITIES,
          ) ?? 'final';
        return slimStudioProject(
          await this.studio.render(org, who, id, quality, text(args.idempotencyKey, 'idempotencyKey', 120)),
        );
      }
      case 'studio_handoff_project': {
        const id = projectId();
        if (!Array.isArray(args.channels) || !args.channels.length)
          throw new BadRequestException(
            `channels must be a list with at least one of: ${STUDIO_MCP_CHANNELS.join(', ')}`,
          );
        const channels = [
          ...new Set(
            args.channels.map(
              (c) => oneOf<string>(c, 'channels', STUDIO_MCP_CHANNELS) ?? '',
            ),
          ),
        ].filter(Boolean);
        if (!channels.length)
          throw new BadRequestException('channels cannot be empty');
        let scheduleAt: string | undefined;
        if (args.scheduleAt !== undefined && args.scheduleAt !== null) {
          const at = new Date(textOf(args.scheduleAt));
          if (typeof args.scheduleAt !== 'string' || Number.isNaN(at.getTime()))
            throw new BadRequestException(
              'scheduleAt must be an ISO date-time',
            );
          scheduleAt = at.toISOString();
        }
        return this.studio.handoff(org, who, id, {
          channels,
          ...definedOnly({
            placement: oneOf<string>(
              args.placement,
              'placement',
              STUDIO_MCP_PLACEMENTS,
            ),
            caption: text(args.caption, 'caption', 2200),
            scheduleAt,
            publishNow: args.publishNow === true ? true : undefined,
          }),
        });
      }
      case 'studio_list_voices':
        return this.voices.list(org, who);
      case 'studio_list_tts_voices':
        return this.voices.ttsVoices(
          org,
          oneOf<string>(args.provider, 'provider', STUDIO_MCP_TTS_PROVIDERS),
          who.userId,
        );
      case 'studio_set_project_build':
        return slimStudioProject(
          await this.studio.setProjectBuild(
            org,
            projectId(),
            definedOnly({
              preset: str(args.preset),
              presenter: str(args.presenter),
              voice: str(args.voice),
              scenes: str(args.scenes),
              sceneTool: text(args.sceneTool, 'sceneTool', 160),
            }),
          ),
        );
      case 'studio_remove_watermark':
        return slimStudioProject(
          await this.studio.removeWatermark(org, who, projectId(), args.confirmCostUsd, text(args.idempotencyKey, 'idempotencyKey', 120)),
        );
      case 'studio_listen_video':
        return slimStudioProject(await this.studio.listen(org, who, projectId()));
      case 'studio_set_edit_level':
        return slimStudioProject(await this.studio.setEditLevel(org, projectId(), str(args.level)));
      case 'studio_set_edit_quality': {
        if (!args.quality) return this.studio.editQualities(org);
        return slimStudioProject(await this.studio.setEditQuality(org, projectId(), str(args.quality)));
      }
      case 'studio_set_project_voice': {
        const id = projectId();
        const voice = studioVoiceArgs(args);
        if (!voice.voiceId)
          throw new BadRequestException('voiceId is required');
        return slimStudioProject(
          await this.studio.setProjectVoice(org, id, voice, who),
        );
      }
      case 'studio_update_voice': {
        const voiceId = uuid(args.voiceId, 'voiceId');
        return this.voices.update(org, who, voiceId, itemPatch(args));
      }
      case 'studio_delete_voice': {
        const voiceId = uuid(args.voiceId, 'voiceId');
        requireConfirm(args, name);
        return this.voices.remove(org, who, voiceId);
      }
      case 'studio_delete_project': {
        const id = projectId();
        requireConfirm(args, name);
        return this.studio.deleteProject(org, id);
      }
      case 'studio_brainstorm': {
        if (!Array.isArray(args.messages) || !args.messages.length)
          throw new BadRequestException(
            'messages must be the chat so far (at least one message from the person)',
          );
        // The service cleans every field (roles, lengths, ids) and keeps the last 20 messages.
        return this.brainstorms.brainstorm(org, who, {
          messages: args.messages,
          productIds: args.productIds,
          offerId: args.offerId,
          mode: args.mode,
          targetSeconds: args.targetSeconds,
          language: args.language,
        });
      }
      case 'studio_list_brief_plans':
        return this.briefPlans.list(org, who);
      case 'studio_save_brief_plan': {
        const plan = studioBriefPlanArgs(args.plan);
        if (args.planId === undefined || args.planId === null)
          return this.briefPlans.create(org, who, plan);
        return this.briefPlans.update(
          org,
          who,
          uuid(args.planId, 'planId'),
          plan,
        );
      }
      case 'studio_delete_brief_plan': {
        const id = uuid(args.planId, 'planId');
        requireConfirm(args, name);
        return this.briefPlans.remove(org, who, id);
      }
      case 'studio_run_brief_plan': {
        const id = uuid(args.planId, 'planId');
        const userId =
          args.userId === undefined || args.userId === null
            ? undefined
            : uuid(args.userId, 'userId');
        requireConfirm(args, name);
        return this.briefPlans.runNow(org, who, id, userId);
      }
      case 'studio_get_morning_brief':
        return this.briefPlans.morningBrief(org, who);
      case 'studio_flow_status':
        if (!who.userId)
          throw new BadRequestException(
            "Google Flow runs in a member's own Chrome: this key has no member.",
          );
        return this.flow.status(org, who.userId);
      case 'studio_flow_jobs': {
        if (!who.userId)
          throw new BadRequestException(
            "Google Flow runs in a member's own Chrome: this key has no member.",
          );
        const limit = typeof args.limit === 'number' ? args.limit : undefined;
        return this.flow.jobs(
          org,
          { userId: who.userId, role: actor.role },
          { all: args.all === true, limit },
        );
      }
      case 'studio_flow_cancel_job': {
        const jobId = uuid(args.jobId, 'jobId');
        requireConfirm(args, name);
        if (!who.userId)
          throw new BadRequestException('This key has no member.');
        return this.flow.cancel(
          org,
          { userId: who.userId, role: actor.role },
          jobId,
        );
      }
      case 'studio_import_flow_clip': {
        const id = projectId();
        requireConfirm(args, name);
        return this.flow.importFromSource(
          org,
          id,
          definedOnly({
            fileUrl: text(args.fileUrl, 'fileUrl', 2000),
            fileData:
              typeof args.fileData === 'string' ? args.fileData : undefined,
            mimeType: oneOf<string>(args.mimeType, 'mimeType', [
              'video/mp4',
              'video/webm',
              'video/quicktime',
            ]),
            slotId: text(args.slotId, 'slotId', 60),
            prompt: text(args.prompt, 'prompt', 1000),
          }),
        );
      }
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }

  /** Saved avatars: same service and rules as the web app (own avatars; owner / admin any). */
  private async dispatchAvatar(
    org: string,
    who: StudioActor,
    name: string,
    args: Record<string, unknown>,
  ) {
    const avatars = this.avatars as StudioAvatarsService;
    const clips = () => {
      if (!this.avatarClips)
        throw new BadRequestException(
          'Presenter clips are not available on this server.',
        );
      return this.avatarClips;
    };
    switch (name) {
      // Presenter clip made on the server from the narration (HeyGen or the free Studio presenter).
      case 'studio_list_presenters':
        return clips().presenters(org);
      case 'studio_get_avatar_clip':
        return clips().status(org, uuid(args.projectId, 'projectId'));
      case 'studio_make_avatar_clip':
        return clips().start(org, who, uuid(args.projectId, 'projectId'), {
          source: oneOf<string>(args.source, 'source', ['heygen', 'studio']),
          lookId:
            args.lookId === undefined
              ? undefined
              : text(args.lookId, 'lookId', 128),
          stockId: oneOf<string>(
            args.stockId,
            'stockId',
            STUDIO_MCP_STOCK_AVATARS,
          ),
          backgroundId:
            args.backgroundId === undefined
              ? undefined
              : text(args.backgroundId, 'backgroundId', 40),
          confirm: args.confirm === true,
          testSeconds: args.testSeconds === undefined ? undefined : Number(args.testSeconds),
          // Checked by parseAvatarClipInput (lines, source, look / stock of each scene).
          ...(Array.isArray(args.scenes) ? { scenes: args.scenes.slice(0, 20) } : {}),
        });
      case 'studio_set_avatar_voice':
        return clips().setAvatarVoice(org, uuid(args.projectId, 'projectId'), {
          voiceId: args.voiceId === null ? null : args.voiceId === undefined ? undefined : text(args.voiceId, 'voiceId', 128),
          lookId: args.lookId === undefined ? undefined : text(args.lookId, 'lookId', 128),
        });
      case 'studio_listen_avatar_voice':
        return clips().listen(org, who, uuid(args.projectId, 'projectId'));
      case 'studio_set_own_voice': {
        const projectId = uuid(args.projectId, 'projectId');
        if (args.remove === true) return clips().removeOwnVoice(org, projectId);
        if (args.audioUrl === undefined) return clips().ownVoice(org, projectId);
        const audioUrl = text(args.audioUrl, 'audioUrl', 2000);
        if (!audioUrl) throw new BadRequestException('audioUrl is required');
        return clips().uploadOwnVoiceFromUrl(org, who, projectId, audioUrl);
      }
      case 'studio_list_avatars':
        return args.mine === true
          ? avatars.list(org, who, { mine: true })
          : avatars.list(org, who);
      case 'studio_add_avatar': {
        const avatarName = text(args.name, 'name', 120);
        if (!avatarName) throw new BadRequestException('name is required');
        return avatars.create(org, who, {
          name: avatarName,
          kind: 'stock',
          stockId: oneOf<string>(
            args.stockId,
            'stockId',
            STUDIO_MCP_STOCK_AVATARS,
          ),
        });
      }
      case 'studio_update_avatar':
        return avatars.update(
          org,
          who,
          uuid(args.avatarId, 'avatarId'),
          itemPatch(args),
        );
      case 'studio_delete_avatar': {
        const avatarId = uuid(args.avatarId, 'avatarId');
        requireConfirm(args, name);
        return avatars.remove(org, who, avatarId);
      }
      case 'studio_set_project_avatar': {
        const id = uuid(args.projectId, 'projectId');
        const stockId = oneOf<string>(
          args.stockId,
          'stockId',
          STUDIO_MCP_STOCK_AVATARS,
        );
        const avatarId =
          args.avatarId === undefined || args.avatarId === null
            ? undefined
            : uuid(args.avatarId, 'avatarId');
        if (args.clear === true) {
          if (stockId || avatarId)
            throw new BadRequestException(
              'Send clear=true alone, or an avatarId / stockId.',
            );
          return this.studio.setProjectAvatar(org, id, null, who);
        }
        if (!stockId === !avatarId)
          throw new BadRequestException(
            'Send either avatarId or stockId (one of them), or clear=true.',
          );
        return this.studio.setProjectAvatar(
          org,
          id,
          avatarId ? { avatarId } : { stockId },
          who,
        );
      }
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }

  /**
   * Paid AI media without (or under) the confirmed cost: nothing ran. The estimate goes back as a
   * normal answer (in credits on the MCP edge) so the AI can show it to the person and call again
   * with confirmCostCredits.
   */
  private async orAskForCost<T>(notDone: string, run: () => Promise<T>) {
    try {
      return await run();
    } catch (err) {
      const estimateUsd = studioCostConfirmEstimate(err);
      if (estimateUsd === null) throw err;
      return {
        started: false,
        needsCostConfirm: true,
        estimateUsd,
        message: `${notDone} It costs the AI credits in estimateCredits. Show this to the person and, after a yes, call again with confirmCostCredits = estimateCredits.`,
      };
    }
  }
}
