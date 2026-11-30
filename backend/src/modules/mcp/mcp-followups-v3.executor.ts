import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { FollowupsV3SettingsService } from '../followups/context-v3/followups-v3-settings.service.js';
import { FollowupsV3Service } from '../followups/context-v3/followups-v3.service.js';
import {
  LostReasonService,
  type V3Viewer,
} from '../followups/context-v3/lost-reason.service.js';
import { WinbackService } from '../followups/context-v3/winback.service.js';
import { MCP_FOLLOWUPS_V3_TOOLS } from './mcp-followups-v3.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_FOLLOWUPS_V3_TOOLS.map((t) => t.name));
const SETTING_KEYS = [
  'enabled',
  'contextDrafts',
  'truthfulTemplates',
  'bestTime',
  'promisedTimes',
  'handoverContext',
  'holdingLine',
  'hotLeadAlert',
  'lostReasons',
  'winBack',
  'winBackDailyCap',
  'winBackMinPriceDropPercent',
  'winBackCooldownDays',
] as const;

/**
 * Chat brain v3 P14 over MCP. Every tool goes through the same services as the REST API
 * (followups-v3.controller.ts), so permissions and lead visibility match the app. Reached through ModuleRef.
 */
@Injectable()
export class McpFollowupsV3Executor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get<T>(cls: new (...a: any[]) => T): T {
    return this.moduleRef.get(cls, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private leadId(args: Record<string, unknown>): string {
    const id = typeof args.leadId === 'string' ? args.leadId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(id))
      throw new BadRequestException('leadId is required');
    return id;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v: V3Viewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : undefined;
    switch (name) {
      case 'get_followup_v3_settings':
        return {
          settings: await this.get(FollowupsV3SettingsService).get(
            v.organizationId,
          ),
          ...(await this.get(FollowupsV3Service).stats(v)),
        };
      case 'update_followup_v3_settings': {
        const patch: Record<string, unknown> = {};
        for (const k of SETTING_KEYS)
          if (args[k] !== undefined) patch[k] = args[k];
        return this.get(FollowupsV3SettingsService).update(
          v.organizationId,
          v.role,
          patch,
        );
      }
      case 'preview_context_followup':
        return this.get(FollowupsV3Service).previewDraft(
          v,
          this.leadId(args),
          str('trueReason') || null,
        );
      case 'get_handover_summary':
        return this.get(FollowupsV3Service).handoverSummary(
          v,
          this.leadId(args),
        );
      case 'list_lost_reasons':
        return this.get(LostReasonService).list(v, {
          unconfirmed: args.unconfirmed === true,
          reason: str('reason'),
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'set_lead_lost_reason': {
        const reason = str('reason');
        if (!reason) throw new BadRequestException('reason is required');
        return this.get(LostReasonService).set(
          v,
          this.leadId(args),
          reason,
          str('detail'),
        );
      }
      case 'list_winback_proposals':
        return this.get(WinbackService).list(v, { status: str('status') });
      case 'decide_winback_proposals': {
        const ids = Array.isArray(args.ids)
          ? args.ids.filter((x): x is string => typeof x === 'string')
          : [];
        const action = str('action');
        if (action !== 'approve' && action !== 'reject')
          throw new BadRequestException('action must be approve or reject');
        const messages =
          args.messages && typeof args.messages === 'object'
            ? (args.messages as Record<string, string>)
            : undefined;
        return this.get(WinbackService).decide(v, ids, action, messages);
      }
      case 'scan_winback':
        if (!['owner', 'admin', 'super_admin'].includes(v.role))
          throw new ForbiddenException('Only an owner or admin can run a scan');
        return this.get(WinbackService).scan(v.organizationId, {
          dryRun: args.dryRun !== false,
        });
      case 'record_freight_change':
        return this.get(WinbackService).addMarketChange(
          v,
          str('city') || '',
          str('note') || '',
        );
    }
    throw new BadRequestException('Unknown tool');
  }
}
