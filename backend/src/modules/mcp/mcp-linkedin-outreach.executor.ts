import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { LinkedinOutreachService } from '../social/linkedin-outreach/linkedin-outreach.service.js';
import { argText } from '../social/linkedin-outreach/linkedin-outreach.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { MCP_LINKEDIN_OUTREACH_TOOLS } from './mcp-linkedin-outreach.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_LINKEDIN_OUTREACH_TOOLS.map((t) => t.name));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** LinkedIn outreach over MCP: same service and permission (marketing) as Social Media → LinkedIn. */
@Injectable()
export class McpLinkedinOutreachExecutor {
  constructor(private readonly linkedin: LinkedinOutreachService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING))
      throw new ForbiddenException('LinkedIn outreach needs the marketing permission.');
    const org = actor.organizationId;
    const scope = { userId: actor.userId, role: actor.role };
    const id = () => {
      const v = argText(args.id).trim();
      if (!UUID.test(v)) throw new BadRequestException('id must be a LinkedIn queue item id');
      return v;
    };
    switch (name) {
      case 'get_linkedin_outreach':
        return this.linkedin.overview(org);
      case 'update_linkedin_outreach_settings':
        return this.linkedin.updateSettings(
          org,
          actor.role,
          definedOnly({
            dailyLimit: args.dailyLimit,
            weeklyLimit: args.weeklyLimit,
            pauseSeconds: args.pauseSeconds,
            createLeads: args.createLeads,
            guidance: args.guidance,
          }),
        );
      case 'list_linkedin_queue':
        return this.linkedin.list(org, {
          status: argText(args.status) || undefined,
          q: argText(args.q) || undefined,
          limit: Number(args.limit) || undefined,
        });
      case 'import_linkedin_people':
        return this.linkedin.importPeople(org, actor.userId, args.rows, args.source);
      case 'add_linkedin_person':
        return this.linkedin.add(org, actor.userId, { ...args });
      case 'get_linkedin_person':
        return this.linkedin.findByProfile(org, args.profileUrl ?? args.url);
      case 'next_linkedin_person':
        return this.linkedin.next(org, actor.userId);
      case 'claim_linkedin_person':
        return this.linkedin.claim(org, actor.userId, id());
      case 'redraft_linkedin_note':
        return this.linkedin.redraft(org, id());
      case 'set_linkedin_profile':
        return this.linkedin.setProfile(org, id(), args.url);
      case 'draft_linkedin_message':
        return this.linkedin.draftMessage(org, id());
      case 'mark_linkedin_person':
        return this.linkedin.mark(org, scope, id(), { result: args.result, text: args.text });
      case 'mark_linkedin_accepted':
        return this.linkedin.acceptByProfiles(org, scope, args.profileUrls);
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
