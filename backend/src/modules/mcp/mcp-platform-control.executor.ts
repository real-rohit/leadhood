import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { PlatformTemplatesService } from '../platform-control/platform-templates.service.js';
import { PlatformAccessLogService } from '../platform-control/platform-access-log.service.js';
import { PlatformPulseService } from '../platform-control/platform-pulse.service.js';
import { McpTemplateToolRunner } from '../platform-control/template-tool.runner.js';
import { PLATFORM_CONTROL_TOOL_NAMES } from './mcp-platform-control.tools.js';
import { MCP_PLATFORM_TOOLS, MCP_GATE_ACCESS_TOOLS } from './mcp-platform.tools.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

type Args = Record<string, unknown>;

const str = (args: Args, k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');
const strList = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : undefined);

/** Tools that can never be run through run_tool_in_organization (platform / gate tools). */
export function runnableInOrganization(tool: string): boolean {
  if (!MCP_TOOLS.some((t) => t.name === tool)) return false;
  if (PLATFORM_CONTROL_TOOL_NAMES.has(tool)) return false;
  if (MCP_PLATFORM_TOOLS.some((t) => t.name === tool)) return false;
  if (MCP_GATE_ACCESS_TOOLS.some((t) => t.name === tool)) return false;
  return tool !== 'list_organizations';
}

/**
 * Platform Control tools. The Super Admin check is done by McpPlatformExecutor before it hands a
 * call here (every tool except get_platform_access_log, which is the org's own owner / admin view).
 */
@Injectable()
export class McpPlatformControlExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly templates: PlatformTemplatesService,
    private readonly accessLog: PlatformAccessLogService,
    private readonly pulse: PlatformPulseService,
    private readonly runner: McpTemplateToolRunner,
  ) {}

  handles(name: string): boolean {
    return PLATFORM_CONTROL_TOOL_NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Args): Promise<unknown> {
    const target = () => ({
      organizationIds: strList(args.organizationIds),
      all: args.all === true,
    });
    const mode = () => (str(args, 'mode') === 'linked' ? 'linked' : 'copy') as 'copy' | 'linked';
    const version = () => (typeof args.version === 'number' ? args.version : undefined);
    switch (name) {
      case 'get_platform_access_log': {
        if (!actor.superAdmin && actor.role !== 'owner' && actor.role !== 'admin') {
          throw new ForbiddenException('Only the owner or an admin can see Leadhood access.');
        }
        return this.accessLog.list({
          organizationId: actor.organizationId,
          channel: str(args, 'channel') || undefined,
          before: str(args, 'before') || undefined,
          days: typeof args.days === 'number' ? args.days : undefined,
        });
      }
      case 'list_platform_access_log_all':
        return this.accessLog.list({
          organizationId: str(args, 'organizationId') || undefined,
          channel: str(args, 'channel') || undefined,
          before: str(args, 'before') || undefined,
          days: typeof args.days === 'number' ? args.days : undefined,
        });
      case 'get_platform_pulse':
        return this.pulse.pulse();
      case 'list_template_areas':
        return { areas: this.templates.areas() };
      case 'list_platform_templates':
        return this.templates.list({
          area: str(args, 'area') || undefined,
          includeArchived: args.includeArchived === true,
        });
      case 'get_platform_template':
        return this.templates.get(str(args, 'templateId'));
      case 'save_platform_template':
        return this.templates.save(actor.userId, {
          templateId: str(args, 'templateId') || undefined,
          area: str(args, 'area') || undefined,
          name: str(args, 'name') || undefined,
          description: typeof args.description === 'string' ? args.description : undefined,
          payload: args.payload,
          note: typeof args.note === 'string' ? args.note : undefined,
        });
      case 'capture_platform_template':
        return this.templates.capture(actor.userId, {
          area: str(args, 'area'),
          organizationId: str(args, 'organizationId'),
          targetId: str(args, 'targetId') || undefined,
        });
      case 'preview_platform_template_push':
        return this.templates.preview(actor.userId, str(args, 'templateId'), {
          ...target(),
          mode: mode(),
          version: version(),
          force: args.force === true,
        });
      case 'push_platform_template': {
        const input = { ...target(), mode: mode(), version: version(), force: args.force === true };
        // dryRun = the preview: nothing is written, so no confirm needed.
        if (args.dryRun === true) {
          return { dryRun: true, ...(await this.templates.preview(actor.userId, str(args, 'templateId'), input)) };
        }
        requireConfirm(args, name);
        return this.templates.push(actor.userId, str(args, 'templateId'), input);
      }
      case 'sync_platform_template':
        if (args.dryRun !== true) requireConfirm(args, name);
        return this.templates.syncLinked(actor.userId, str(args, 'templateId'), { dryRun: args.dryRun === true });
      case 'rollback_platform_template':
        if (typeof args.version !== 'number') throw new BadRequestException('version is required');
        if (args.dryRun !== true) requireConfirm(args, name);
        return this.templates.rollback(actor.userId, str(args, 'templateId'), args.version, {
          dryRun: args.dryRun === true,
        });
      case 'check_platform_template_overrides':
        return this.templates.refreshOverrides(actor.userId, str(args, 'assignmentId'));
      case 'list_organization_templates':
        return { templates: await this.templates.forOrg(str(args, 'organizationId')) };
      case 'detach_platform_template':
        return this.templates.detach(actor.userId, str(args, 'assignmentId'));
      case 'archive_platform_template':
        return this.templates.archive(str(args, 'templateId'), args.archived !== false);
      case 'run_tool_in_organization':
        // McpPlatformExecutor checked the Super Admin account / gate before handing it here.
        return this.runInOrganization({ ...actor, superAdmin: true }, args);
    }
    throw new BadRequestException(`Unknown platform tool: ${name}`);
  }

  /** The explicit cross-org call: Super Admin (checked by the caller), a live org, an org tool. */
  async runInOrganization(actor: McpActor, args: Args) {
    if (!actor.superAdmin) throw new ForbiddenException('Only Leadhood super admins can do this.');
    const organizationId = str(args, 'organizationId');
    const tool = str(args, 'tool');
    if (!organizationId || !tool) throw new BadRequestException('organizationId and tool are required');
    if (!runnableInOrganization(tool)) {
      throw new BadRequestException('That tool can not be run inside an organization.');
    }
    const [org] = await this.database.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(and(eq(organizations.id, organizationId), isNull(organizations.deletedAt)))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    const raw = args.arguments;
    const toolArgs =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Args) : {};
    const def = MCP_TOOLS.find((t) => t.name === tool);
    const write = !def?.annotations?.readOnlyHint;
    try {
      const data = await this.runner.run(organizationId, actor.userId, tool, toolArgs);
      if (write) {
        await this.accessLog.record({
          organizationId,
          actorUserId: actor.userId,
          channel: 'mcp',
          action: tool,
          metadata: { via: 'run_tool_in_organization', keys: Object.keys(toolArgs).slice(0, 20) },
        });
      }
      return { organizationId, tool, result: data };
    } catch (err: any) {
      if (write) {
        await this.accessLog.record({
          organizationId,
          actorUserId: actor.userId,
          channel: 'mcp',
          action: tool,
          success: false,
          metadata: { via: 'run_tool_in_organization', error: String(err?.message || '').slice(0, 300) },
        });
      }
      throw err;
    }
  }
}
