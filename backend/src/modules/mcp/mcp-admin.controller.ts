import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { McpKeysService } from './mcp-keys.service.js';
import { McpOauthService } from './mcp-oauth.service.js';
import { McpKeyUpdateDto, McpOAuthConsentDto } from './dto/mcp.dto.js';
import { MCP_CLIENTS, MCP_SCOPE_GROUPS } from './mcp.constants.js';

@Controller('mcp/admin')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_SETTINGS)
export class McpAdminController {
  constructor(
    private readonly keys: McpKeysService,
    private readonly oauth: McpOauthService,
  ) {}

  /**
   * Owner/admin see and manage every connection in the org. Any other member sees
   * the page too, but only their own connections (undefined = no filter).
   */
  private ownOnly(req: any): string | undefined {
    if (req.user?.isSuperAdmin) return undefined;
    const role = req.membership?.role;
    return role === 'owner' ||
      hasEffectivePermission(
        role,
        req.membership?.permissions,
        Permission.MANAGE_SETTINGS,
      )
      ? undefined
      : req.user.id;
  }

  @Get('connect-info')
  @RequirePermissions(Permission.READ_INBOX)
  async connectInfo(@Request() req: any) {
    const orgId = req.organizationId;
    const ownOnly = this.ownOnly(req);
    const urls = this.oauth.publicUrls(req.hostname);
    const oauthClient = await this.oauth.ensureOrgClient(orgId);
    const keys = await this.keys.listKeys(orgId, ownOnly);
    return {
      ...urls,
      scopes: MCP_SCOPE_GROUPS,
      // Clients a person connects from this page (the Capture extension signs in by itself).
      clients: MCP_CLIENTS.filter((c) => !('hidden' in c && c.hidden)),
      canManage: !ownOnly,
      oauth: {
        clientId: oauthClient.clientId,
        // The org secret (and rotating it) stays with owner/admin.
        clientSecret: ownOnly ? null : oauthClient.clientSecret,
      },
      keys,
      // An AI counts as connected once its OAuth token has made a real MCP call.
      connected: keys.some((k) => k.lastUsedAt),
      note: 'Any AI (Claude, ChatGPT, Gemini, Cursor…) connects with just the MCP URL. If it asks for a Client ID / Secret, use the ones below. Leadhood creates the access token and gives it to the AI.',
    };
  }

  @Post('oauth-client/rotate')
  async rotateOauth(@Request() req: any) {
    return this.oauth.rotateOrgClient(req.organizationId);
  }

  @Get('keys')
  @RequirePermissions(Permission.READ_INBOX)
  listKeys(@Request() req: any) {
    return this.keys.listKeys(req.organizationId, this.ownOnly(req));
  }

  @Patch('keys/:id')
  @RequirePermissions(Permission.READ_INBOX)
  updateKey(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: McpKeyUpdateDto,
  ) {
    return this.keys.setAllOrganizations(
      req.organizationId,
      id,
      dto.allOrganizations,
      this.ownOnly(req),
    );
  }

  @Delete('keys/:id')
  @RequirePermissions(Permission.READ_INBOX)
  revokeKey(@Request() req: any, @Param('id') id: string) {
    return this.keys.revokeKey(req.organizationId, id, this.ownOnly(req));
  }

  @Get('audit')
  @RequirePermissions(Permission.READ_INBOX)
  audit(@Request() req: any, @Query('limit') limit?: string) {
    return this.keys.listAudit(
      req.organizationId,
      limit ? Number(limit) : 50,
      this.ownOnly(req),
    );
  }

  /**
   * Any member may connect their own AI. The key acts as that member with their
   * role, and each MCP tool checks the same permission as its app page.
   */
  @Post('oauth/consent')
  @RequirePermissions(Permission.READ_INBOX)
  consent(@Request() req: any, @Body() dto: McpOAuthConsentDto) {
    return this.oauth.consent({
      organizationId: req.organizationId,
      userId: req.user.id,
      clientId: dto.clientId,
      redirectUri: dto.redirectUri,
      state: dto.state,
      codeChallenge: dto.codeChallenge,
      scopes: dto.scopes,
      clientType: dto.clientType,
    });
  }
}
