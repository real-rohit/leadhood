import { ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { CaptureHealthService } from '../vendors/capture-health.service.js';
import { MCP_CAPTURE_HEALTH_TOOLS } from './mcp-capture-health.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CAPTURE_HEALTH_TOOLS.map((t) => t.name));

/** Leadhood Capture health over MCP: same service and MANAGE_LEADS rule as /capture. */
@Injectable()
export class McpCaptureHealthExecutor {
  constructor(private readonly captureHealth: CaptureHealthService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const manager =
      actor.role === 'owner' ||
      actor.role === 'super_admin' ||
      hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_LEADS);
    // Whoever can capture may report a run and ask which version is allowed; the lights, the member
    // list and the run list are for managers (same as the Web capture page).
    if (name === 'list_capture_runs' && !manager) {
      throw new ForbiddenException(`Your role (${actor.role}) cannot do this in Leadhood either`);
    }
    const org = actor.organizationId;
    switch (name) {
      case 'report_capture_run':
        return this.captureHealth.report(org, actor.userId, args as any);
      case 'get_capture_health':
        if (!manager) return this.captureHealth.versionGate(null);
        return this.captureHealth.health(org, Math.min(90, Math.max(1, Number(args.days) || 30)));
      case 'list_capture_runs':
        return this.captureHealth.runs(org, Number(args.limit) || 50);
      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }
}
