import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import {
  TaskEngineRecordsService,
  type RecordsQuery,
} from '../task-engine/task-engine-records.service.js';
import { TaskEngineStartersService } from '../task-engine/task-engine-starters.service.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { OpsStockReserveService } from '../operations/forms/stock-reserve.service.js';
import { MCP_RECORDS_TOOLS } from './mcp-records.tools.js';
import { flowGuideText } from './flow-building-guide.js';
import type { FlowBlueprint } from '../task-engine/utils/flow-blueprint.util.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_RECORDS_TOOLS.map((t) => t.name));

/** Same permission per tool as the web routes. */
const PERMISSIONS: Record<string, Permission> = {
  get_chain_records: Permission.VIEW_OPERATIONS,
  get_chain_record: Permission.VIEW_OPERATIONS,
  list_record_lookup_options: Permission.VIEW_OPERATIONS,
  get_free_stock: Permission.VIEW_OPERATIONS,
  list_stock_holds: Permission.VIEW_OPERATIONS,
  hold_stock_for_record: Permission.VIEW_OPERATIONS,
  release_stock_hold: Permission.MANAGE_OPERATIONS,
  list_chain_starters: Permission.VIEW_OPERATIONS,
  install_chain_starter: Permission.MANAGE_OPERATIONS,
  get_flow_building_guide: Permission.VIEW_OPERATIONS,
  get_chain_starter_blueprint: Permission.VIEW_OPERATIONS,
  preview_flow_blueprint: Permission.MANAGE_OPERATIONS,
  apply_flow_blueprint: Permission.MANAGE_OPERATIONS,
  undo_flow_blueprint: Permission.MANAGE_OPERATIONS,
};

@Injectable()
export class McpRecordsExecutor {
  constructor(
    private readonly records: TaskEngineRecordsService,
    private readonly starters: TaskEngineStartersService,
    private readonly forms: OpsFormsService,
    private readonly holds: OpsStockReserveService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const need = PERMISSIONS[name];
    if (
      need &&
      !hasEffectivePermission(actor.role, actor.grantedPermissions, need)
    ) {
      throw new ForbiddenException('Your role cannot do this.');
    }
    const org = actor.organizationId;
    const viewer = { userId: actor.userId, role: actor.role };
    const str = (k: string) =>
      typeof args[k] === 'string' && args[k].trim()
        ? args[k].trim()
        : undefined;
    const req = (k: string) => {
      const v = str(k);
      if (!v) throw new BadRequestException(`${k} is required`);
      return v;
    };
    const num = (k: string) =>
      typeof args[k] === 'number' && Number.isFinite(args[k])
        ? args[k]
        : undefined;

    switch (name) {
      case 'get_chain_records':
        return this.records.listRecords(org, viewer, req('templateId'), {
          q: str('q'),
          stepKey: str('stepKey'),
          status: (str('status') as RecordsQuery['status']) ?? undefined,
          doerId: str('doerId'),
          limit: num('limit'),
          offset: num('offset'),
        });
      case 'get_chain_record':
        return this.records.getRecord(org, viewer, req('instanceId'));
      case 'list_record_lookup_options':
        return this.forms.listRecordLookupOptions(
          org,
          actor.userId,
          req('kind'),
          str('q'),
        );
      case 'get_free_stock':
        return {
          items: await this.holds.freeStock(
            org,
            Array.isArray(args.itemIds)
              ? (args.itemIds as unknown[]).map(String)
              : undefined,
          ),
        };
      case 'list_stock_holds':
        return {
          holds: await this.holds.listForRecord(org, req('recordSubmissionId')),
        };
      case 'hold_stock_for_record':
        requireConfirm(args, 'hold_stock_for_record');
        return this.holds.reserve(org, actor.userId, {
          itemId: req('itemId'),
          recordSubmissionId: req('recordSubmissionId'),
          qty: args.qty,
          note: str('note') ?? null,
        });
      case 'release_stock_hold':
        requireConfirm(args, 'release_stock_hold');
        return this.holds.release(org, req('reservationId'), str('reason'));
      case 'list_chain_starters':
        return { starters: this.starters.list() };
      case 'install_chain_starter':
        return this.starters.install(
          org,
          actor.userId,
          req('key'),
          { apply: args.apply === true, suffix: typeof args.suffix === 'string' ? args.suffix : undefined },
          { userId: actor.userId, via: 'mcp' },
        );
      case 'get_flow_building_guide':
        return { guide: flowGuideText(str('area')) };
      case 'get_chain_starter_blueprint':
        return { blueprint: this.starters.blueprintOf(req('key')) };
      case 'preview_flow_blueprint':
      case 'apply_flow_blueprint': {
        const bp = args.blueprint;
        if (!bp || typeof bp !== 'object')
          throw new BadRequestException('blueprint is required');
        const apply = name === 'apply_flow_blueprint';
        if (apply) requireConfirm(args, 'apply_flow_blueprint');
        return this.starters.installBlueprint(
          org,
          actor.userId,
          bp as FlowBlueprint,
          { apply, suffix: typeof args.suffix === 'string' ? args.suffix : undefined },
          { userId: actor.userId, via: 'mcp' },
        );
      }
      case 'undo_flow_blueprint': {
        const list = (k: string) =>
          Array.isArray(args[k]) ? (args[k] as unknown[]).map(String) : [];
        return this.starters.undoBlueprint(
          org,
          list('formIds'),
          list('chainIds'),
          args.confirm === true,
        );
      }
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
