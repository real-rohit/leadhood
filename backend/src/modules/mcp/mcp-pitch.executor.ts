import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { PitchesService } from '../pitches/pitches.service.js';
import { PitchWebsiteService } from '../pitches/pitch-website.service.js';
import { describePitchBlocks } from '../pitches/pitch-blocks.js';
import { MCP_PITCH_TOOLS, PITCH_GUIDE_RULES, PITCH_HTML_RULES, PITCH_SUGGESTED_OUTLINE } from './mcp-pitch.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_PITCH_TOOLS.map((t) => t.name));

/** Link to edit a pitch in the Leadhood web app. */
const editUrl = (id: string) =>
  `${(process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '')}/dashboard/pitches/${id}`;

/** Applies find/replace edits to a pitch's HTML; each `find` must appear exactly once. */
export function applyHtmlEdits(html: string, edits: unknown): string {
  if (!Array.isArray(edits)) throw new BadRequestException('htmlEdits must be a list of { find, replace }');
  let out = html;
  edits.forEach((e, i) => {
    const find = e && typeof e === 'object' ? (e as Record<string, unknown>).find : undefined;
    const replace = e && typeof e === 'object' ? (e as Record<string, unknown>).replace : undefined;
    if (typeof find !== 'string' || !find || typeof replace !== 'string') {
      throw new BadRequestException(`htmlEdits[${i}] needs find and replace text`);
    }
    const at = out.indexOf(find);
    if (at < 0) throw new BadRequestException(`htmlEdits[${i}]: text not found in the page`);
    if (out.indexOf(find, at + 1) >= 0) {
      throw new BadRequestException(`htmlEdits[${i}]: text appears more than once; give a longer find`);
    }
    out = out.slice(0, at) + replace + out.slice(at + find.length);
  });
  return out;
}

/** Digital pitches over MCP — same service, module switch and MANAGE_MARKETING permission as the web app. */
@Injectable()
export class McpPitchExecutor {
  constructor(
    private readonly pitches: PitchesService,
    private readonly website: PitchWebsiteService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('Your role cannot manage digital pitches.');
    }
    const org = actor.organizationId;
    const str = (k: string) =>
      typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined;
    const strList = (k: string) => (Array.isArray(args[k]) ? (args[k] as unknown[]).map(String) : undefined);
    const blocks = () => {
      if (args.blocks === undefined) return undefined;
      if (!Array.isArray(args.blocks)) throw new BadRequestException('blocks must be a list of block objects');
      return args.blocks as Record<string, unknown>[];
    };
    const pitchId = () => {
      const id = str('pitchId');
      if (!id) throw new BadRequestException('pitchId is required');
      return id;
    };
    const out = (p: Awaited<ReturnType<PitchesService['get']>>) => ({ ...p, editUrl: editUrl(p.id) });

    switch (name) {
      case 'get_pitch_guide':
        return {
          preferred: 'Write the pitch as one HTML page (`html` on create_pitch). Use blocks only for a quick simple page.',
          htmlRules: PITCH_HTML_RULES,
          rules: PITCH_GUIDE_RULES,
          suggestedOutline: PITCH_SUGGESTED_OUTLINE,
          blocks: describePitchBlocks(),
          publicLink: 'Each pitch gets its own link /pitch/<client>-<code>; it opens only while status is "live". Opens are counted, the creator is notified, and reading per section is in get_pitch_analytics.',
        };
      case 'list_pitches': {
        const page = await this.pitches.list(org, { search: str('search'), status: str('status'), cursor: str('cursor') });
        return { ...page, items: page.items.map((p) => ({ ...p, editUrl: editUrl(p.id) })) };
      }
      case 'get_pitch':
        return out(await this.pitches.get(org, pitchId()));
      case 'create_pitch': {
        const clientName = str('clientName');
        if (!clientName) throw new BadRequestException('clientName is required');
        const created = await this.pitches.create(org, actor.userId, {
          clientName,
          title: str('title'),
          businessType: str('businessType'),
          theme: str('accent') ? { accent: str('accent') } : undefined,
          blocks: blocks(),
          html: typeof args.html === 'string' ? args.html : undefined,
          leadId: str('leadId'),
        });
        if (str('status') === 'live') {
          return out(await this.pitches.update(org, actor.userId, created.id, { status: 'live' }));
        }
        return out(created);
      }
      case 'create_pitch_from_website': {
        const url = str('url');
        if (!url) throw new BadRequestException('url is required');
        return out(
          await this.website.create(org, actor.userId, {
            url,
            clientName: str('clientName'),
            offer: str('offer'),
            contact: str('contact'),
            leadId: str('leadId'),
          }),
        );
      }
      case 'update_pitch': {
        const status = str('status');
        if (status && !['draft', 'live', 'archived'].includes(status)) throw new BadRequestException('Bad status');
        if (args.html !== undefined && args.html !== null && typeof args.html !== 'string') {
          throw new BadRequestException('html must be text or null');
        }
        let html = args.html as string | null | undefined;
        if (args.htmlEdits !== undefined) {
          const base = html ?? (await this.pitches.get(org, pitchId())).html;
          if (!base) throw new BadRequestException('This pitch has no HTML page to edit');
          html = applyHtmlEdits(base, args.htmlEdits);
        }
        return out(
          await this.pitches.update(
            org,
            actor.userId,
            pitchId(),
            {
              clientName: str('clientName'),
              title: str('title'),
              businessType: args.businessType === null ? null : str('businessType'),
              status: status as 'draft' | 'live' | 'archived' | undefined,
              theme: str('accent') ? { accent: str('accent') } : undefined,
              leadId: args.leadId === null ? null : str('leadId'),
              html,
            },
            {
              blocks: blocks(),
              removeBlockIds: strList('removeBlockIds'),
              blockOrder: strList('blockOrder'),
              replaceBlocks: args.replaceBlocks === true,
            },
          ),
        );
      }
      case 'get_pitch_analytics': {
        const days = typeof args.days === 'number' ? args.days : undefined;
        return this.pitches.analytics(org, pitchId(), days);
      }
      case 'duplicate_pitch':
        return out(await this.pitches.duplicate(org, actor.userId, pitchId(), str('clientName')));
      case 'delete_pitch': {
        const id = pitchId();
        requireConfirm(args, 'delete_pitch');
        return this.pitches.remove(org, id);
      }
      default:
        throw new BadRequestException(`Unknown pitch tool ${name}`);
    }
  }
}
