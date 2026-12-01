import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { LedgerSettingsService } from '../ledger/ledger-settings.service.js';
import { MCP_LEDGER_TOOLS } from './mcp-ledger.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_LEDGER_TOOLS.map((t) => t.name));
const strList = (v: unknown): string[] | undefined =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string')
    : typeof v === 'string'
      ? v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

/**
 * Experience ledger over MCP: the same services as the REST API (ledger.controller.ts). Reached through
 * ModuleRef (strict: false), so McpModule does not import LedgerModule.
 */
@Injectable()
export class McpLedgerExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get ledger(): LedgerService {
    return this.moduleRef.get(LedgerService, { strict: false });
  }

  private get settings(): LedgerSettingsService {
    return this.moduleRef.get(LedgerSettingsService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  /** A lead's ledger, for get_lead_ledger and the includeLedger option of get_lead_timeline. */
  leadLedger(actor: McpActor, args: Record<string, unknown>) {
    const leadId = typeof args.leadId === 'string' ? args.leadId.trim() : '';
    if (!leadId) throw new BadRequestException('leadId is required');
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k] : undefined;
    return this.ledger.timeline(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        role: actor.role,
      },
      leadId,
      {
        types: strList(args.types),
        actorKinds: strList(args.actorKinds),
        since: str('since'),
        until: str('until'),
        before: str('before'),
        limit: typeof args.limit === 'number' ? args.limit : undefined,
      },
    );
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    switch (name) {
      case 'get_lead_ledger':
        return this.leadLedger(actor, args);
      case 'get_ledger_settings': {
        const [s, counts] = await Promise.all([
          this.settings.get(actor.organizationId),
          this.ledger.counts(actor.organizationId),
        ]);
        return { ...s, last30Days: counts };
      }
      case 'update_ledger_settings': {
        const patch = definedOnly({
          enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
          retentionMonths:
            typeof args.retentionMonths === 'number'
              ? Math.round(args.retentionMonths)
              : undefined,
          archiveEnabled:
            typeof args.archiveEnabled === 'boolean'
              ? args.archiveEnabled
              : undefined,
        });
        return this.settings.update(actor.organizationId, actor.role, patch);
      }
      default:
        throw new BadRequestException('Unknown experience log tool');
    }
  }
}
