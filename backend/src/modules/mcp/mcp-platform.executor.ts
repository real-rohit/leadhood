import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { McpDashboardLiveUpgradeService } from './mcp-dashboard-live-upgrade.service.js';
import { liveUpgradeOptions } from './mcp-dashboard-live-upgrade.controller.js';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { AdminService } from '../admin/admin.service.js';
import { OrgModulesService } from '../admin/org-modules.service.js';
import type { WorkspaceType } from '../admin/org-modules.registry.js';
import { MCP_GATE_ACCESS_TOOLS, MCP_PLATFORM_TOOLS } from './mcp-platform.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';
import { SuperAdminGateService } from '../super-admin-gate/super-admin-gate.service.js';
import { ConnectedAppsService } from '../connected-apps/connected-apps.service.js';
import { McpPlatformControlExecutor } from './mcp-platform-control.executor.js';
import { McpMediaLibraryExecutor } from './mcp-media-library.executor.js';

const NAMES = new Set([...MCP_PLATFORM_TOOLS, ...MCP_GATE_ACCESS_TOOLS].map((t) => t.name));

/** Super Admin platform tools — same services as Admin → Organizations on the web. */
@Injectable()
export class McpPlatformExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly admin: AdminService,
    private readonly modules: OrgModulesService,
    private readonly gate: SuperAdminGateService,
    private readonly connectedApps: ConnectedAppsService,
    @Optional() private readonly liveUpgrade?: McpDashboardLiveUpgradeService,
    @Optional() private readonly control?: McpPlatformControlExecutor,
    @Optional() private readonly mediaLibrary?: McpMediaLibraryExecutor,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private async accessStatus(actor: McpActor) {
    if (actor.superAdmin && !actor.superAdminElevationId) {
      return { open: true, superAdminAccount: true, expiresAt: null, how: 'This connection belongs to a Super Admin login.' };
    }
    const elevation = await this.gate.activeMcpElevation(actor.userId);
    if (elevation) {
      return {
        open: Boolean(actor.superAdmin),
        superAdminAccount: false,
        expiresAt: elevation.expiresAt,
        how: actor.superAdmin
          ? 'Open until expiresAt. Exit Super Admin in the Leadhood web app ends it.'
          : 'Unlocked, but this connection is limited to one organization; make an all-organizations connection in Live Connect.',
      };
    }
    return {
      open: false,
      superAdminAccount: false,
      expiresAt: null,
      how: 'In the Leadhood web app, open the Leadhood organization, click "Super Admin access" in the top header, enter the PIN (and the WhatsApp code if asked) and tick "Also for my AI (MCP)". Then call tools/list again. Never type the PIN into the AI chat.',
    };
  }

  /** Audit a tool call made with a Super Admin gate (MCP) session. Never throws. */
  async auditGateCall(actor: McpActor, name: string) {
    if (!actor.superAdminElevationId) return;
    await this.gate
      .auditMcpCall(actor.userId, actor.superAdminElevationId, name, actor.organizationId || null)
      .catch(() => undefined);
  }

  private async assertSuperAdmin(actor: McpActor) {
    // Unlocked through the gate: re-checked on this request by McpAuthService.
    if (actor.superAdmin && actor.superAdminElevationId) return;
    const [u] = await this.database.db
      .select({ isSuperAdmin: users.isSuperAdmin })
      .from(users)
      .where(eq(users.id, actor.userId))
      .limit(1);
    if (!u?.isSuperAdmin)
      throw new ForbiddenException('Only Leadhood super admins can do this.');
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    // get_super_admin_access is for everyone (it tells how to open the gate).
    // get_platform_access_log is the org's own view (owner / admin, checked by the control executor).
    if (name !== 'get_super_admin_access' && name !== 'get_platform_access_log')
      await this.assertSuperAdmin(actor);
    if (this.control?.handles(name)) return this.control.dispatch(actor, name, args);
    if (this.mediaLibrary?.handles(name)) return this.mediaLibrary.dispatch(actor, name, args);
    const org = actor.organizationId;
    switch (name) {
      case 'create_organization': {
        requireConfirm(args, name);
        const str = (k: string) =>
          typeof args[k] === 'string' ? args[k].trim() : undefined;
        const organizationName = str('organizationName');
        const ownerName = str('ownerName');
        const ownerEmail = str('ownerEmail');
        if (!organizationName || !ownerName || !ownerEmail) {
          throw new BadRequestException(
            'organizationName, ownerName and ownerEmail are required',
          );
        }
        const workspaceType =
          str('workspaceType') === 'colony' ? 'colony' : 'business';
        const result: any = await this.admin.onboardOrganization({
          organizationName,
          ownerName,
          ownerEmail,
          ownerPassword: str('ownerPassword'),
          plan: (str('plan') as any) || undefined,
          trialDays:
            typeof args.trialDays === 'number' ? args.trialDays : undefined,
          notes: str('notes'),
          workspaceType,
        } as any);
        const id =
          result?.organization?.id ?? result?.organizationId ?? result?.id;
        return {
          ...(result && typeof result === 'object' ? result : {}),
          workspaceType,
          hint: id
            ? `Pass organization "${id}" on the next calls to set it up.`
            : 'Call list_organizations to find the new organization.',
        };
      }
      case 'get_org_modules':
        return this.modules.list(org);
      case 'update_org_modules': {
        const modules = args.modules;
        if (!modules || typeof modules !== 'object' || Array.isArray(modules)) {
          throw new BadRequestException(
            'modules must be an object of key → true / false / null',
          );
        }
        return this.modules.update(
          org,
          modules as Record<string, boolean | null>,
        );
      }
      case 'set_workspace_type':
        return this.modules.setWorkspaceType(
          org,
          String(args.workspaceType) as WorkspaceType,
        );
      case 'get_super_admin_access':
        return this.accessStatus(actor);
      // Super Admin gate: no PIN in or out over MCP (pinSet only).
      case 'get_super_admin_gate':
        return this.gate.getSettingsView();
      case 'update_super_admin_gate': {
        requireConfirm(args, name);
        const patch: Record<string, unknown> = {};
        for (const k of ['enabled', 'method', 'organizationId', 'roles', 'sessionMinutes', 'otpTemplateName', 'otpTemplateLanguage']) {
          if (args[k] !== undefined) patch[k] = args[k];
        }
        if ('pin' in args || 'pinHash' in args) {
          throw new BadRequestException('The PIN can only be set in the Super Admin console');
        }
        return this.gate.updateSettings(actor.userId, patch as any);
      }
      case 'list_super_admin_gate_audit':
        return this.gate.listAudit({
          limit: typeof args.limit === 'number' ? args.limit : undefined,
          before: typeof args.before === 'string' ? args.before : undefined,
          userId: typeof args.userId === 'string' ? args.userId : undefined,
          event: typeof args.event === 'string' ? args.event : undefined,
        });
      case 'upgrade_custom_dashboards_live': {
        if (!this.liveUpgrade) throw new BadRequestException('The dashboard upgrade is not available on this server.');
        const mode = typeof args.mode === 'string' ? args.mode : 'dry_run';
        if (mode === 'status') {
          if (typeof args.jobId !== 'string' || !args.jobId) throw new BadRequestException('jobId is required');
          return this.liveUpgrade.status(args.jobId);
        }
        const opts = liveUpgradeOptions(args);
        if (mode === 'run') {
          requireConfirm(args, name);
          return this.liveUpgrade.start(opts, actor.userId || null);
        }
        return this.liveUpgrade.dryRun(opts);
      }
      // Platform-shared Connected Apps (one org's OAuth connection used by every org).
      case 'get_shared_connected_apps':
        return this.connectedApps.sharedOverview();
      case 'set_shared_connected_app': {
        requireConfirm(args, name);
        const provider = typeof args.provider === 'string' ? args.provider.trim() : '';
        if (!provider) throw new BadRequestException('provider is required');
        const orgId = args.organizationId;
        if (orgId !== null && typeof orgId !== 'string') {
          throw new BadRequestException('organizationId must be an organization id or null.');
        }
        return this.connectedApps.setShared(provider, orgId === null ? null : orgId.trim(), actor.userId || null);
      }
    }
    throw new BadRequestException(`Unknown platform tool: ${name}`);
  }
}
