import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { ProspectingService } from '../prospecting/prospecting.service.js';
import { ResearchService } from '../prospecting/research.service.js';
import { MCP_PROSPECTING_TOOLS } from './mcp-prospecting.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_PROSPECTING_TOOLS.map((t) => t.name));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Prospecting over MCP: same service and permission (marketing) as Marketing → Prospecting. */
@Injectable()
export class McpProspectingExecutor {
  constructor(
    private readonly prospecting: ProspectingService,
    private readonly research: ResearchService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING))
      throw new ForbiddenException('Prospecting needs the marketing permission.');
    const org = actor.organizationId;
    const who = { organizationId: org, userId: actor.userId, role: actor.role };
    const id = () => {
      const v = text(args.id).trim();
      if (!UUID.test(v)) throw new BadRequestException('id must be a prospect list id');
      return v;
    };
    switch (name) {
      case 'get_prospecting': {
        const [settings, lists] = await Promise.all([this.prospecting.getSettings(org), this.prospecting.lists(org)]);
        return { settings, ...lists };
      }
      case 'update_prospecting_settings': {
        // Keys are saved on the web page only.
        const patch: Record<string, unknown> = {};
        if (args.verifier !== undefined) patch.verifier = args.verifier;
        if (args.allowRisky !== undefined) patch.allowRisky = args.allowRisky;
        return this.prospecting.updateSettings(who, patch);
      }
      case 'preview_prospect_list':
        return this.prospecting.preview(org, args.filters, args.maxPeople);
      case 'create_prospect_list':
        return this.prospecting.createList(who, { name: args.name, filters: args.filters, maxPeople: args.maxPeople });
      case 'start_prospect_list':
        return this.prospecting.start(org, id());
      case 'pause_prospect_list':
        return this.prospecting.pause(org, id());
      case 'get_prospect_list':
        return this.prospecting.getList(org, id());
      case 'list_prospects':
        return this.prospecting.people(org, id(), {
          stage: text(args.stage) || undefined,
          q: text(args.q) || undefined,
          limit: Number(args.limit) || undefined,
          offset: Number(args.offset) || undefined,
        });
      case 'send_prospects_to_linkedin':
        return this.prospecting.sendToLinkedin(who, id(), args.ids);
      case 'export_prospect_list':
        return this.prospecting.exportCsv(org, id(), args.all !== true);
      case 'draft_research_target':
        return this.research.draftTarget(org, args.goal);
      case 'create_research_list':
        return this.research.createList(who, { name: args.name, brief: args.brief, maxCompanies: args.maxCompanies });
      case 'update_research_brief':
        return this.research.updateBrief(org, id(), args.brief);
      case 'list_research_companies':
        return this.research.companies(org, id(), { status: text(args.status) || undefined, minFit: args.minFit === undefined ? undefined : Number(args.minFit) });
      case 'review_research_companies':
        return this.research.review(org, id(), args.ids, args.status);
      case 'find_decision_makers':
        return this.research.findPeople(org, id());
      case 'write_prospect_openers':
        return this.research.writeOpeners(org, id());
      case 'update_prospect_opener': {
        const pid = text(args.prospectId).trim();
        if (!UUID.test(pid)) throw new BadRequestException('prospectId must be a prospect id');
        return this.prospecting.updateOpener(org, pid, args.opener);
      }
      case 'check_prospect_emails':
        return this.prospecting.checkEmails(org, id());
      case 'find_prospect_emails':
        return this.prospecting.findEmails(org, id());
      case 'save_linkedin_contact_info':
        return this.prospecting.saveLinkedinContact(who, { profileUrl: args.profileUrl, emails: args.emails, phones: args.phones });
      case 'list_linkedin_prospect_lists':
        return this.prospecting.linkedinLists(who);
      case 'save_linkedin_prospects':
        return this.prospecting.saveFromLinkedin(who, { listId: args.listId, listName: args.listName, people: args.people });
      case 'delete_prospect_list':
        return this.prospecting.remove(org, id());
      default:
        throw new BadRequestException('Unknown tool');
    }
  }
}
