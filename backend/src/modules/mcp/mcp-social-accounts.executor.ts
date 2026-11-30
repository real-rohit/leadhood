import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import {
  VIDEO_STYLES,
  VIDEO_LOOKS,
  VIDEO_TRANSITIONS,
  type TemplateVideoOptions,
} from '../videos/video-plan.util.js';
import type { SocialOAuthProvider } from '../../core/database/schema/social.js';
import { SocialAccountsService } from '../social/accounts/social-accounts.service.js';
import { MetaConnectService } from '../social/accounts/meta-connect.service.js';
import { MetaBusinessConnectionService } from '../social/accounts/meta-business-connection.service.js';
import { SocialSetupStatusService } from '../social/accounts/social-setup-status.service.js';
import { VideosService } from '../videos/videos.service.js';
import { VideoMusicService } from '../videos/video-music.service.js';
import { VIDEO_ASPECTS, VIDEO_TEMPLATES } from '../videos/video-plan.util.js';
import { MCP_SOCIAL_ACCOUNT_TOOLS } from './mcp-social-accounts.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SOCIAL_ACCOUNT_TOOLS.map((t) => t.name));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function uuidArg(args: Record<string, unknown>, key: string): string {
  const v = str(args[key]);
  if (!v || !UUID.test(v)) throw new BadRequestException(`${key} must be a UUID`);
  return v;
}

function providerArg(v: unknown): SocialOAuthProvider {
  if (v === 'linkedin' || v === 'youtube') return v;
  throw new BadRequestException('provider must be linkedin or youtube');
}

function optionalBool(args: Record<string, unknown>, key: string): boolean | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw new BadRequestException(`${key} must be true or false`);
  return v;
}

function optionalText(o: Record<string, unknown>, key: string, max: number): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new BadRequestException(`options.${key} must be text`);
  if (v.length > max) throw new BadRequestException(`options.${key} can be at most ${max} characters`);
  return v;
}

function optionalUuids(o: Record<string, unknown>, key: string): string[] | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && UUID.test(x))) {
    throw new BadRequestException(`options.${key} must be a list of UUIDs`);
  }
  return v as string[];
}

/** Same checks as CreateVideoDto / VideoOptionsDto on the web route. */
function videoOptions(raw: unknown): TemplateVideoOptions | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('options must be an object');
  }
  const o = raw as Record<string, unknown>;
  const out: TemplateVideoOptions = {};
  const productIds = optionalUuids(o, 'productIds');
  const materialIds = optionalUuids(o, 'materialIds');
  const headline = optionalText(o, 'headline', 120);
  const text = optionalText(o, 'text', 200);
  const ctaText = optionalText(o, 'ctaText', 40);
  if (productIds !== undefined) out.productIds = productIds;
  if (materialIds !== undefined) out.materialIds = materialIds;
  if (headline !== undefined) out.headline = headline;
  if (text !== undefined) out.text = text;
  if (ctaText !== undefined) out.ctaText = ctaText;
  if (o.secondsPerScene !== undefined && o.secondsPerScene !== null) {
    const sps = o.secondsPerScene;
    if (typeof sps !== 'number' || !Number.isFinite(sps) || sps < 2 || sps > 5) {
      throw new BadRequestException('options.secondsPerScene must be a number from 2 to 5');
    }
    out.secondsPerScene = sps;
  }
  const pick = <T extends string>(key: string, allowed: readonly T[]): T | undefined => {
    const v = o[key];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
      throw new BadRequestException(`options.${key} must be one of: ${allowed.join(', ')}`);
    }
    return v as T;
  };
  const look = pick('look', VIDEO_LOOKS);
  if (look !== undefined) out.look = look;
  const style = pick('style', VIDEO_STYLES);
  const transition = pick('transition', VIDEO_TRANSITIONS);
  if (style !== undefined) out.style = style;
  if (transition !== undefined) out.transition = transition;
  for (const key of ['showPrice', 'showLogo', 'outro'] as const) {
    const v = o[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'boolean') throw new BadRequestException(`options.${key} must be true or false`);
    out[key] = v;
  }
  return out;
}

/**
 * Social account connections + template videos over MCP — same services, permission
 * (manage_marketing) and owner/admin checks (inside the services) as the web controllers.
 */
@Injectable()
export class McpSocialAccountsExecutor {
  constructor(
    private readonly accounts: SocialAccountsService,
    private readonly meta: MetaConnectService,
    private readonly setup: SocialSetupStatusService,
    private readonly templateVideos: VideosService,
    private readonly videoMusic: VideoMusicService,
    private readonly metaConnection: MetaBusinessConnectionService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('Social media settings and videos need the marketing permission.');
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId || null, role: actor.role };
    switch (name) {
      case 'social_list_accounts':
        return {
          providers: await this.accounts.providers(org),
          accounts: await this.accounts.list(org),
          connect: 'Connecting an account needs a browser sign-in: use Social Media → Settings.',
        };
      case 'social_get_meta_status':
        return {
          ...this.meta.status(),
          connect: 'Connecting Facebook Pages and Instagram needs the Meta login popup: use Social Media → Settings.',
        };
      case 'social_get_setup_status':
        return this.setup.status(org, { role: actor.role });
      case 'social_check_meta_live':
        return this.setup.liveMetaCheck(org, { role: actor.role });
      case 'social_save_oauth_app': {
        const provider = providerArg(args.provider);
        const clientId = args.clientId;
        if (typeof clientId !== 'string' || !clientId.trim()) {
          throw new BadRequestException('clientId is required');
        }
        if (clientId.length > 255) throw new BadRequestException('clientId can be at most 255 characters');
        const secret = args.clientSecret;
        if (secret !== undefined && secret !== null) {
          if (typeof secret !== 'string') throw new BadRequestException('clientSecret must be text');
          if (secret.length > 512) throw new BadRequestException('clientSecret can be at most 512 characters');
        }
        const input: {
          clientId: string;
          clientSecret?: string;
          linkedinPersonal?: boolean;
          linkedinPages?: boolean;
        } = { clientId };
        if (typeof secret === 'string') input.clientSecret = secret;
        const personal = optionalBool(args, 'linkedinPersonal');
        const pages = optionalBool(args, 'linkedinPages');
        // The service rebuilds LinkedIn scopes from both flags; a missing one would drop that product.
        if (provider === 'linkedin' && (personal === undefined || pages === undefined)) {
          throw new BadRequestException(
            'For linkedin give both linkedinPersonal and linkedinPages (true or false); a missing one would remove that product\'s scopes',
          );
        }
        if (personal !== undefined) input.linkedinPersonal = personal;
        if (pages !== undefined) input.linkedinPages = pages;
        return this.accounts.saveOrgApp(org, who, provider, input);
      }
      case 'social_remove_oauth_app': {
        const provider = providerArg(args.provider);
        requireConfirm(args, name);
        return this.accounts.removeOrgApp(org, { role: actor.role }, provider);
      }
      case 'social_disconnect_account': {
        const id = uuidArg(args, 'accountId');
        requireConfirm(args, name);
        return this.accounts.disconnect(org, { role: actor.role }, id);
      }
      case 'social_disconnect_meta_account': {
        const channel = args.channel;
        if (channel !== 'facebook' && channel !== 'instagram') {
          throw new BadRequestException('channel must be facebook or instagram');
        }
        const id = uuidArg(args, 'id');
        requireConfirm(args, name);
        return this.meta.disconnect(org, { role: actor.role }, channel, id);
      }
      case 'get_meta_connection':
        return {
          ...(await this.metaConnection.status(org)),
          connect: 'Connecting or reconnecting needs the Meta sign-in popup: use Social Media → Settings → Connect Meta.',
        };
      case 'check_meta_connection':
        return this.metaConnection.check(org, { role: actor.role });
      case 'update_meta_connection_assets': {
        const listArg = (key: string): string[] | undefined => {
          const v = args[key];
          if (v === undefined || v === null) return undefined;
          if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) {
            throw new BadRequestException(`${key} must be a list of ids`);
          }
          return v as string[];
        };
        const patch = {
          adAccounts: listArg('adAccounts'),
          catalogs: listArg('catalogs'),
          datasets: listArg('datasets'),
          removePages: listArg('removePages'),
          removeWhatsappAccounts: listArg('removeWhatsappAccounts'),
        };
        if (Object.values(patch).every((v) => v === undefined)) {
          throw new BadRequestException('Give at least one list to change');
        }
        return this.metaConnection.updateAssets(org, who, patch);
      }
      case 'disconnect_meta_connection':
        requireConfirm(args, name);
        return this.metaConnection.disconnect(org, { role: actor.role });
      case 'template_video_list':
        return this.templateVideos.list(org);
      case 'template_video_create': {
        const template = args.template;
        const aspect = args.aspect;
        if (typeof template !== 'string' || !(VIDEO_TEMPLATES as readonly string[]).includes(template)) {
          throw new BadRequestException(`template must be one of: ${VIDEO_TEMPLATES.join(', ')}`);
        }
        if (typeof aspect !== 'string' || !(VIDEO_ASPECTS as readonly string[]).includes(aspect)) {
          throw new BadRequestException(`aspect must be one of: ${VIDEO_ASPECTS.join(', ')}`);
        }
        const options = videoOptions(args.options);
        return this.templateVideos.create(org, actor.userId || null, {
          template,
          aspect,
          ...(options !== undefined ? { options } : {}),
        });
      }
      case 'template_video_templates':
        return this.templateVideos.templates();
      case 'get_video_music':
        return this.videoMusic.get(org);
      case 'search_video_music':
        return this.videoMusic.search(org, String(args.query || ''));
      case 'add_video_music_track': {
        const who = { userId: actor.userId || null, role: actor.role };
        if (args.starter === true) return this.videoMusic.addStarterTracks(org, who);
        return this.videoMusic.importTrack(org, who, {
          previewUrl: String(args.previewUrl || ''),
          title: String(args.title || 'Track'),
          creator: args.creator ? String(args.creator) : null,
          license: args.license ? String(args.license) : 'cc0',
          pageUrl: args.pageUrl ? String(args.pageUrl) : null,
          source: args.source ? String(args.source) : 'openverse',
          looks: Array.isArray(args.looks) ? args.looks.map(String) : [],
        });
      }
      case 'update_video_music': {
        const who = { userId: actor.userId || null, role: actor.role };
        if (args.removeTrackId) return this.videoMusic.removeTrack(org, who, String(args.removeTrackId));
        return this.videoMusic.update(org, who, {
          enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
          volume: args.volume !== undefined ? Number(args.volume) : undefined,
          trackLooks: args.trackLooks && typeof args.trackLooks === 'object' ? (args.trackLooks as Record<string, string[]>) : undefined,
        });
      }
      case 'get_video_design_settings':
        return this.templateVideos.designSettings(org);
      case 'update_video_design_settings': {
        const patch: Record<string, unknown> = {};
        for (const k of ['looks', 'mode', 'singleLook', 'brandBg1', 'brandBg2', 'brandAccent', 'logoCardColor', 'logoCardTransparency', 'ctaWhatsappNumber']) {
          if (args[k] !== undefined) patch[k] = args[k];
        }
        return this.templateVideos.updateDesignSettings(org, who, patch as any);
      }
      case 'template_video_preview': {
        const template = str(args.template);
        const aspect = str(args.aspect);
        if (!template || !aspect) throw new BadRequestException('template and aspect are required');
        const options = videoOptions(args.options);
        // The HTML player is for the web page; agents get the plan only.
        const { durationSeconds, width, height, scenes } = await this.templateVideos.preview(org, {
          template,
          aspect,
          ...(options !== undefined ? { options } : {}),
        } as any);
        return { durationSeconds, width, height, scenes };
      }
      case 'template_video_regenerate': {
        if (args.all === true) {
          requireConfirm(args, name);
          if (!['owner', 'admin', 'super_admin'].includes(actor.role)) throw new ForbiddenException('Only an owner or admin can remake all videos');
          return this.templateVideos.regenerateAll(org, actor.userId || null);
        }
        return this.templateVideos.regenerate(org, actor.userId || null, uuidArg(args, 'videoId'));
      }
      case 'template_video_retry':
        return this.templateVideos.retry(org, uuidArg(args, 'videoId'));
      case 'template_video_delete': {
        const id = uuidArg(args, 'videoId');
        requireConfirm(args, name);
        return this.templateVideos.remove(org, id);
      }
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
