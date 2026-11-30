import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { ColonyService } from '../colony/colony.service.js';
import { MCP_COLONY_TOOLS } from './mcp-colony.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_COLONY_TOOLS.map((t) => t.name));
const list = (v: unknown, name: string) => {
  if (!Array.isArray(v))
    throw new BadRequestException(`${name} must be a list`);
  return v;
};

/** Colony setup over MCP — same service and permission (manage settings) as the web Colony page. */
@Injectable()
export class McpColonyExecutor {
  constructor(private readonly colony: ColonyService) {}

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
    ) {
      throw new ForbiddenException('Colony setup is for the owner and admins.');
    }
    const org = actor.organizationId;
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k] : undefined;
    switch (name) {
      case 'get_colony_setup_status':
        return this.colony.status(org);
      case 'import_colony_sheet':
        return this.colony.import(org, {
          fileData: str('fileData'),
          fileName: str('fileName'),
          rows: Array.isArray(args.rows)
            ? (args.rows as string[][])
            : undefined,
          dryRun: args.dryRun === false ? false : true,
        });
      case 'list_colony_units':
        return this.colony.listUnits(org, { q: str('q') });
      case 'import_colony_units':
        return this.colony.upsertUnits(org, list(args.units, 'units'));
      case 'list_colony_contacts':
        return this.colony.listContacts(org, {
          unit: str('unit'),
          role: str('role'),
          q: str('q'),
        });
      case 'upsert_colony_contacts':
        return this.colony.upsertContacts(org, list(args.contacts, 'contacts'));
      case 'remove_colony_contact':
        return this.colony.deactivateContact(org, str('contactId') ?? '');
      case 'find_colony_contact':
        return this.colony.resolvePhone(org, str('phone') ?? '');
      case 'get_bill_heads':
        return this.colony.getBillHeads(org);
      case 'set_bill_heads':
        return this.colony.setBillHeads(org, list(args.billHeads, 'billHeads'));
      case 'get_complaint_handlers':
        return this.colony.getHandlers(org);
      case 'set_complaint_handlers':
        return this.colony.setHandlers(org, list(args.handlers, 'handlers'));
      case 'get_colony_settings':
        return this.colony.getSettings(org);
      case 'set_colony_settings': {
        const s = args.settings;
        if (!s || typeof s !== 'object' || Array.isArray(s))
          throw new BadRequestException('settings must be an object');
        return this.colony.updateSettings(org, s as Record<string, unknown>);
      }
    }
    throw new BadRequestException(`Unknown colony tool: ${name}`);
  }
}
