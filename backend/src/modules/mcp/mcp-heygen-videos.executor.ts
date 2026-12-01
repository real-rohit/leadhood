import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { HeygenVideosService } from '../heygen-videos/heygen-videos.service.js';
import { VideoCaptionsService } from '../videos/video-captions.service.js';
import { MCP_HEYGEN_VIDEO_TOOLS } from './mcp-heygen-videos.tools.js';
import type { CaptionPosition, CaptionStyle } from '../videos/captions-align.util.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_HEYGEN_VIDEO_TOOLS.map((t) => t.name));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** HeyGen avatar videos over MCP — same service and permissions as the web page. */
@Injectable()
export class McpHeygenVideosExecutor {
  constructor(
    private readonly videos: HeygenVideosService,
    private readonly captions: VideoCaptionsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('HeyGen videos need the marketing permission.');
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId || null, role: actor.role };
    switch (name) {
      case 'get_heygen_video_options':
        return this.videos.options(org, who, { refresh: args.refresh === true });
      case 'create_heygen_video': {
        const lookId = str(args.lookId);
        const script = str(args.script);
        if (!lookId || !script) throw new BadRequestException('lookId and script are required');
        return this.videos.create(org, who, {
          lookId,
          script,
          voiceId: str(args.voiceId) ?? null,
          aspect: str(args.aspect) as '9:16' | '16:9' | '1:1' | undefined,
          title: str(args.title),
          // Safe default: a missing flag only checks, it never spends credits.
          dryRun: args.dryRun !== false,
        });
      }
      case 'write_heygen_video_script':
        return this.videos.writeScript(org, {
          productId: str(args.productId) ?? null,
          idea: str(args.idea) ?? null,
          language: str(args.language) as 'hinglish' | 'hindi' | 'english' | undefined,
          seconds: Number(args.seconds) || undefined,
          mentionPrice: args.mentionPrice === true,
          instructions: str(args.instructions)?.slice(0, 2000) ?? null,
        });
      case 'list_heygen_videos':
        return this.videos.list(org);
      case 'create_heygen_digital_twin': {
        const name = str(args.name);
        const videoUrl = str(args.videoUrl);
        if (!name || !videoUrl) throw new BadRequestException('name and videoUrl are required');
        return this.videos.createTwin(org, who, { name, videoUrl, consent: args.consent === true, consentId: str(args.consentId) || null });
      }
      case 'list_heygen_digital_twins':
        return this.videos.listTwins(org, who);
      case 'create_heygen_photo_avatar': {
        const name = str(args.name);
        const imageUrl = str(args.imageUrl);
        if (!name || !imageUrl) throw new BadRequestException('name and imageUrl are required');
        return this.videos.createPhotoAvatar(org, who, {
          name,
          imageUrl,
          consent: args.consent === true,
          consentId: str(args.consentId) || null,
        });
      }
      case 'list_heygen_photo_avatars':
        return this.videos.photoAvatars(org, who);
      case 'add_heygen_video_captions': {
        const videoId = str(args.videoId);
        if (!videoId) throw new BadRequestException('videoId is required');
        // Same rule as the web button: whoever may make HeyGen videos may caption them.
        await this.videos.assertMayMakeVideos(org, who);
        const job = await this.captions.request(org, who.userId, videoId, {
          style: str(args.style) as CaptionStyle | undefined,
          position: str(args.position) as CaptionPosition | undefined,
          showLogo: typeof args.showLogo === 'boolean' ? args.showLogo : undefined,
          text: str(args.text),
        });
        return { id: job!.id, status: job!.status };
      }
      case 'get_video_caption_settings':
        return this.captions.settingsWithUsage(org);
      case 'update_video_caption_settings':
        return this.captions.updateSettings(org, who, args);
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
