import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import {
  CustomDashboardsService,
  dashboardViewerFromReq,
} from '../custom-dashboards/custom-dashboards.service.js';
import { CallDashboardToolDto } from '../custom-dashboards/dto/custom-dashboards.dto.js';
import { McpExecutorService } from './mcp-executor.service.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import type { McpActor } from './mcp-tool.util.js';
import { withHumanAction } from './mcp-call-context.js';
import { dashboardToolMessage } from './mcp-dashboard-error.util.js';
import {
  dashboardCallScopesForRole,
  dashboardScopesForRole,
  toolsHiddenForRole,
} from './mcp-role-scopes.util.js';

export { dashboardScopesForRole, dashboardCallScopesForRole };

/** The executor's refusal when a confirm-guarded tool runs without a person's approval. */
const NEEDS_PERSON = /needs a person to approve it in Leadhood|requires confirm=true/;


/**
 * Data bridge for Custom Dashboards: the dashboard page (in its frame) asks the Leadhood app,
 * the app calls here with the viewer's own session, and we run the MCP tool as that viewer.
 * Every tool the viewer's role may use: read, create, update and delete. A delete (or any
 * confirm-guarded tool) first answers `needs_approval`; the Leadhood app (never the page) asks
 * the viewer and calls again with `approved: true`, which counts as the viewer's own tap.
 */
@Controller('custom-dashboards')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class McpDashboardBridgeController {
  private readonly logger = new Logger('DashboardBridge');

  constructor(
    private readonly executor: McpExecutorService,
    private readonly dashboards: CustomDashboardsService,
  ) {}

  @Post(':id/tools/:name')
  @HttpCode(200)
  async callTool(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('name') name: string,
    @Body() dto: CallDashboardToolDto,
  ) {
    const viewer = dashboardViewerFromReq(req);
    await this.dashboards.assertCanView(viewer, id);

    const def = MCP_TOOLS.find((t) => t.name === name);
    if (!def) {
      return {
        ok: false,
        error: { code: 'unknown_tool', message: `Unknown tool: ${name}` },
      };
    }
    if (toolsHiddenForRole(viewer.role).has(name)) {
      return {
        ok: false,
        error: {
          code: 'not_allowed',
          message: `"${name}" shows the whole team's data, so agents cannot use it.`,
        },
      };
    }

    const actor: McpActor = {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      role: viewer.role,
      grantedPermissions: req.membership?.permissions ?? [],
      scopes: dashboardCallScopesForRole(viewer.role),
      apiKeyId: '',
      clientType: 'dashboard',
      // A dashboard's script, not a person's tap: its own confirm: true never approves.
      kind: 'dashboard',
    };
    if ((await this.executor.hiddenTools(actor)).has(name)) {
      return {
        ok: false,
        error: {
          code: 'not_allowed',
          message: `"${name}" is switched off for this organization.`,
        },
      };
    }
    const needsApproval = () => ({
      ok: false,
      error: {
        code: 'needs_approval',
        message: `"${name}" deletes or changes data that cannot be undone. The viewer must allow it.`,
        tool: name,
        // What the Leadhood "Allow?" box says: a delete, or another change only a person may make.
        kind:
          def.annotations?.destructiveHint === true || /^(delete|remove)_/.test(name)
            ? 'delete'
            : 'change',
        title: def.annotations?.title ?? null,
      },
    });
    const approved = dto.approved === true;
    if (def.annotations?.destructiveHint === true && !approved) {
      return needsApproval();
    }
    const args = dto.args || {};
    const result = approved
      ? await withHumanAction(viewer.userId, () =>
          this.executor.call(actor, name, args),
        )
      : await this.executor.call(actor, name, args);
    if (result.isError) {
      const raw = (result.structuredContent as Record<string, unknown>)?.error;
      let message = typeof raw === 'string' && raw ? raw : 'Tool failed';
      if (dashboardToolMessage(message) !== message) {
        this.logger.warn(`Dashboard tool ${name} failed: ${message.slice(0, 300)}`);
        message = dashboardToolMessage(message);
      }
      if (!approved && NEEDS_PERSON.test(message)) return needsApproval();
      // The executor's scope error talks about Live Connect tokens; dashboards have none.
      const scope = /missing scope "([^"]+)"/.exec(message)?.[1];
      if (scope) {
        message = `"${name}" needs "${scope}" access, which the ${viewer.role} role does not have on a dashboard.`;
      }
      return {
        ok: false,
        error: {
          code: /scope|role|permission/i.test(message)
            ? 'not_allowed'
            : 'tool_error',
          message,
          tool: name,
        },
      };
    }
    return { ok: true, data: result.structuredContent };
  }
}
