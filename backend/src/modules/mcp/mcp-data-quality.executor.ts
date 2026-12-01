import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { DataHealthService } from '../data-quality/checks/data-health.service.js';
import {
  DQ_OWN_KINDS,
  type DqOwnKind,
  type DqViewer,
} from '../data-quality/contracts.js';
import { assertDqAdmin } from '../data-quality/dq-db.util.js';
import {
  DqSettingsService,
  type DqSettingsPatch,
} from '../data-quality/dq-settings.service.js';
import { StructuringService } from '../data-quality/structuring/structuring.service.js';
import { ValueListsService } from '../data-quality/value-lists/value-lists.service.js';
import { MCP_DATA_QUALITY_TOOLS } from './mcp-data-quality.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_DATA_QUALITY_TOOLS.map((t) => t.name));
const str = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'string' && a[k].trim() ? a[k].trim() : undefined;
const num = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'number' && Number.isFinite(a[k]) ? a[k] : undefined;
const bool = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'boolean' ? a[k] : undefined;
const strs = (a: Record<string, unknown>, k: string) =>
  Array.isArray(a[k])
    ? (a[k] as unknown[]).filter((x): x is string => typeof x === 'string')
    : undefined;

/**
 * Data health over MCP: the same services as the REST API (data-quality.controller.ts), reached through
 * ModuleRef (strict: false), so McpModule does not import DataQualityModule.
 */
@Injectable()
export class McpDataQualityExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get health(): DataHealthService {
    return this.moduleRef.get(DataHealthService, { strict: false });
  }
  private get lists(): ValueListsService {
    return this.moduleRef.get(ValueListsService, { strict: false });
  }
  private get structuring(): StructuringService {
    return this.moduleRef.get(StructuringService, { strict: false });
  }
  private get settings(): DqSettingsService {
    return this.moduleRef.get(DqSettingsService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private need(a: Record<string, unknown>, k: string): string {
    const v = str(a, k);
    if (!v) throw new BadRequestException('A required field is missing');
    return v;
  }

  private ownKind(a: Record<string, unknown>): DqOwnKind {
    const k = this.need(a, 'kind');
    if (!(DQ_OWN_KINDS as readonly string[]).includes(k))
      throw new BadRequestException('Unknown list');
    return k as DqOwnKind;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v: DqViewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
    switch (name) {
      case 'get_data_health':
        return this.health.summary(v);
      case 'list_data_health_rows':
        return this.health.rows(v, this.need(args, 'check'), {
          limit: num(args, 'limit'),
          offset: num(args, 'offset'),
        });
      case 'get_phone_variant_report':
        return this.health.phoneVariantReport(v);
      case 'fix_stage_change_activity':
        return this.health.logMissingActivity(v, this.need(args, 'leadId'));
      case 'relink_form_entry':
        return this.health.relinkFormEntry(
          v,
          this.need(args, 'submissionId'),
          str(args, 'leadId'),
        );
      case 'merge_duplicate_leads':
        return this.health.merge(
          v,
          this.need(args, 'keepLeadId'),
          strs(args, 'mergeLeadIds') ?? [],
        );
      case 'get_value_list':
        return this.lists.list(v, this.need(args, 'kind'), {
          withCounts: true,
        });
      case 'save_value_list_item':
        return this.lists.saveItem(v, this.need(args, 'kind'), {
          key: str(args, 'key'),
          label: this.need(args, 'label'),
          aliases: strs(args, 'aliases'),
          region: str(args, 'region') ?? null,
          country: str(args, 'country') ?? null,
        });
      case 'set_value_list_item_status': {
        const status = this.need(args, 'status');
        if (status !== 'active' && status !== 'retired')
          throw new BadRequestException('Unknown status');
        return this.lists.setItemStatus(
          v,
          this.need(args, 'kind'),
          this.need(args, 'key'),
          status,
        );
      }
      case 'propose_value_list_from_data':
        return this.lists.proposeFromData(v, this.ownKind(args), {
          apply: bool(args, 'apply') === true,
          minCount: num(args, 'minCount'),
        });
      case 'normalise_lead_values': {
        assertDqAdmin(v);
        const kind = this.ownKind(args);
        const apply = bool(args, 'apply') === true;
        const ids = strs(args, 'leadIds');
        if (ids?.length) return this.health.normaliseLeads(v, kind, ids, apply);
        return this.lists.resolve(v.organizationId, kind, {
          dryRun: !apply,
          useModel: bool(args, 'useModel'),
          actorId: v.userId,
        });
      }
      case 'get_normalised_breakdown':
        return this.lists.breakdown(v, this.need(args, 'kind'));
      case 'get_lead_normalised_values':
        assertDqAdmin(v);
        return this.lists.valuesForLead(
          v.organizationId,
          this.need(args, 'leadId'),
        );
      case 'set_lead_normalised_value':
        return this.lists.setLeadValue(
          v,
          this.need(args, 'leadId'),
          this.need(args, 'kind'),
          {
            itemKey: str(args, 'itemKey') ?? null,
            otherText: str(args, 'otherText') ?? null,
          },
        );
      case 'list_structured_proposals':
        return this.structuring.list(v, {
          status: str(args, 'status'),
          kind: str(args, 'kind'),
          limit: num(args, 'limit'),
          offset: num(args, 'offset'),
        });
      case 'run_structuring_job': {
        assertDqAdmin(v);
        const apply = bool(args, 'apply') === true;
        return this.structuring.run(v.organizationId, {
          dryRun: !apply,
          callModel: bool(args, 'callModel') === true,
          actorId: v.userId,
          force: apply,
        });
      }
      case 'confirm_structured_proposal':
        return this.structuring.confirm(
          v,
          this.need(args, 'id'),
          definedOnly({
            leadId: str(args, 'leadId'),
            amount: num(args, 'amount'),
            customerName: str(args, 'customerName'),
            saleId: str(args, 'saleId'),
            note: str(args, 'note'),
          }),
        );
      case 'reject_structured_proposal':
        return this.structuring.reject(v, this.need(args, 'id'));
      case 'list_data_health_runs':
        return this.structuring.runs(v);
      case 'get_data_health_settings':
        assertDqAdmin(v);
        return this.settings.get(v.organizationId);
      case 'update_data_health_settings': {
        const src =
          args.structuringSources && typeof args.structuringSources === 'object'
            ? (args.structuringSources as Record<string, unknown>)
            : undefined;
        const patch = definedOnly({
          structuringJob: bool(args, 'structuringJob'),
          structuringLookbackDays: num(args, 'structuringLookbackDays'),
          structuringMaxItems: num(args, 'structuringMaxItems'),
          resolverUseModel: bool(args, 'resolverUseModel'),
          resolverNightly: bool(args, 'resolverNightly'),
          structuringSources: src
            ? definedOnly({
                leadNotes: bool(src, 'leadNotes'),
                callSummaries: bool(src, 'callSummaries'),
                groupMessages: bool(src, 'groupMessages'),
                voiceNotes: bool(src, 'voiceNotes'),
                photos: bool(src, 'photos'),
              })
            : undefined,
        }) as DqSettingsPatch;
        return this.settings.update(v.organizationId, v.role, patch);
      }
      default:
        throw new BadRequestException('Unknown tool');
    }
  }
}
