import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { CallWebMcpToolDto, UpdateWebMcpSettingsDto } from './dto/mcp.dto.js';
import { McpExecutorService } from './mcp-executor.service.js';
import type { McpActor } from './mcp-tool.util.js';
import { WebMcpSettingsService } from './webmcp-settings.service.js';
import {
  toWebMcpTool,
  webMcpScopesForRole,
  webMcpToolDefs,
} from './webmcp.util.js';
import { toolsHiddenForRole } from './mcp-role-scopes.util.js';

/**
 * WebMCP bridge: the dashboard registers these tools with the browser's AI agent
 * (Chrome `document.modelContext`). Each call comes back here with the person's own
 * session and runs as the MCP tool, with the same role checks as the app.
 */
@Controller('webmcp')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class WebMcpController {
  constructor(
    private readonly executor: McpExecutorService,
    private readonly settings: WebMcpSettingsService,
  ) {}

  private async actorAndTools(req: any) {
    const viewer = dashboardViewerFromReq(req);
    const settings = await this.settings.get(viewer.organizationId);
    const actor: McpActor = {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      role: viewer.role,
      grantedPermissions: req.membership?.permissions ?? [],
      scopes: webMcpScopesForRole(viewer.role, settings.allowChanges),
      apiKeyId: '',
      clientType: 'webmcp',
      // The browser AI: its own confirm: true never approves (AI Employees v2 plan §4).
      kind: 'webmcp',
    };
    const hidden = new Set([
      ...(await this.executor.hiddenTools(actor)),
      ...toolsHiddenForRole(viewer.role),
    ]);
    return {
      actor,
      settings,
      defs: webMcpToolDefs(actor.scopes, settings, hidden),
    };
  }

  /** Tools for this person's browser agent; empty while the org has it off. */
  @Get('tools')
  async tools(@Req() req: any) {
    const { settings, defs } = await this.actorAndTools(req);
    return { ...settings, tools: defs.map(toWebMcpTool) };
  }

  @Post('tools/:name')
  @HttpCode(200)
  async call(
    @Req() req: any,
    @Param('name') name: string,
    @Body() dto: CallWebMcpToolDto,
  ) {
    const { actor, settings, defs } = await this.actorAndTools(req);
    if (!settings.enabled) {
      throw new ForbiddenException(
        'Browser AI (WebMCP) is off for this organization. Settings → Live Connect.',
      );
    }
    if (!defs.some((d) => d.name === name)) {
      throw new ForbiddenException(
        `"${name}" is not available to the browser AI.`,
      );
    }
    const result = await this.executor.call(actor, name, dto.args || {});
    if (result.isError) {
      const raw = (result.structuredContent as Record<string, unknown>)?.error;
      return {
        ok: false,
        error: typeof raw === 'string' && raw ? raw : 'Tool failed',
      };
    }
    return { ok: true, data: result.structuredContent };
  }

  @Get('settings')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  getSettings(@Req() req: any) {
    return this.settings.get(dashboardViewerFromReq(req).organizationId);
  }

  @Patch('settings')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  updateSettings(@Req() req: any, @Body() dto: UpdateWebMcpSettingsDto) {
    return this.settings.update(
      dashboardViewerFromReq(req).organizationId,
      dto,
    );
  }
}
