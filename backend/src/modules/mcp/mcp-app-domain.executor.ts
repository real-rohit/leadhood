import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { AppDomainService } from '../app-domains/app-domain.service.js';
import { MCP_APP_DOMAIN_TOOLS } from './mcp-app-domain.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_APP_DOMAIN_TOOLS.map((t) => t.name));

/** Branding fields: a string sets it, '' or null clears it, missing keeps it. */
function brandArgs(args: Record<string, unknown>) {
  const pick = (k: string) =>
    args[k] === undefined ? undefined : args[k] === null ? null : String(args[k]);
  return {
    name: pick('name'),
    primaryColor: pick('primaryColor'),
    logoUrl: pick('logoUrl'),
    faviconUrl: pick('faviconUrl'),
  };
}

/** The CRM on the business's own domain over MCP: same service and permission as the app. */
@Injectable()
export class McpAppDomainExecutor {
  constructor(private readonly domains: AppDomainService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (
      !hasEffectivePermission(
        actor.role,
        actor.grantedPermissions,
        Permission.MANAGE_SETTINGS,
      )
    )
      throw new ForbiddenException('Your role cannot change workspace settings.');
    const org = actor.organizationId;
    switch (name) {
      case 'get_app_domain':
        return this.domains.status(org);
      case 'set_app_domain': {
        const domain =
          typeof args.domain === 'string' ? args.domain.trim() : '';
        if (!domain) throw new BadRequestException('domain is required');
        requireConfirm(args, 'set_app_domain');
        return this.domains.set(org, domain, actor.role, brandArgs(args));
      }
      case 'check_app_domain':
        return this.domains.check(org);
      case 'remove_app_domain':
        requireConfirm(args, 'remove_app_domain');
        return this.domains.remove(org, actor.role);
      default:
        throw new BadRequestException(`Unknown tool: ${name}`);
    }
  }
}
