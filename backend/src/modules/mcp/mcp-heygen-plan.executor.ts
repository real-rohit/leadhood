import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { HeygenPlanService, type HeygenPlanPatch } from '../heygen-videos/heygen-plan.service.js';
import { MCP_HEYGEN_PLAN_TOOLS } from './mcp-heygen-plan.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_HEYGEN_PLAN_TOOLS.map((t) => t.name));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** Only the plan fields that were sent; the service ignores undefined (definedOnly). */
const PLAN_FIELDS = [
  'enabled',
  'days',
  'time',
  'timezone',
  'videosPerRun',
  'topicSource',
  'tag',
  'topics',
  'lookId',
  'voiceId',
  'language',
  'seconds',
  'aspect',
  'titlePrefix',
  'instructions',
  'approvalMode',
  'monthlyMaxVideos',
] as const;

/** HeyGen auto video plan over MCP — same service and permissions as the web page. */
@Injectable()
export class McpHeygenPlanExecutor {
  constructor(private readonly plans: HeygenPlanService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('The HeyGen auto plan needs the marketing permission.');
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId || null, role: actor.role };
    switch (name) {
      case 'get_heygen_video_plan':
        return this.plans.getPlan(org);
      case 'update_heygen_video_plan': {
        const patch: Record<string, unknown> = {};
        for (const k of PLAN_FIELDS) if (k in args) patch[k] = args[k];
        return this.plans.savePlan(org, who, patch as HeygenPlanPatch);
      }
      case 'list_heygen_video_drafts':
        return this.plans.listDrafts(org, { status: str(args.status), limit: Number(args.limit) || undefined });
      case 'approve_heygen_video_draft': {
        const draftId = str(args.draftId);
        if (!draftId) throw new BadRequestException('draftId is required');
        return this.plans.approveDraft(org, who, draftId, {
          title: str(args.title),
          script: str(args.script),
          // Safe default: a missing flag only checks, it never spends credits.
          dryRun: args.dryRun !== false,
        });
      }
      case 'reject_heygen_video_draft': {
        const draftId = str(args.draftId);
        if (!draftId) throw new BadRequestException('draftId is required');
        return this.plans.rejectDraft(org, who, draftId);
      }
      case 'run_heygen_video_plan_now':
        return this.plans.runNow(org, who);
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
