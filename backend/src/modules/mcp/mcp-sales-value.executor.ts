import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import type { SalesViewer } from '../sales/contracts.js';
import { SalesValueDigestService } from '../sales/value/sales-value-digest.service.js';
import { SalesValueService } from '../sales/value/sales-value.service.js';
import { MCP_SALES_VALUE_TOOLS } from './mcp-sales-value.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SALES_VALUE_TOOLS.map((t) => t.name));
const str = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'string' && a[k].trim() ? a[k].trim() : undefined;
const numOf = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'number' && Number.isFinite(a[k]) ? a[k] : undefined;
const bool = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'boolean' ? a[k] : undefined;

/** Sale values over MCP: the same services as REST, reached through ModuleRef (no module import). */
@Injectable()
export class McpSalesValueExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get value(): SalesValueService {
    return this.moduleRef.get(SalesValueService, { strict: false });
  }
  private get digest(): SalesValueDigestService {
    return this.moduleRef.get(SalesValueDigestService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private need(a: Record<string, unknown>, k: 'saleId' | 'formId'): string {
    const v = str(a, k);
    if (!v)
      throw new BadRequestException(
        k === 'saleId' ? 'saleId is required' : 'formId is required',
      );
    return v;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v: SalesViewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
    switch (name) {
      case 'get_sale_value_settings':
        return this.value.getSettings(v.organizationId);
      case 'update_sale_value_settings': {
        const rc = args.reportingCurrency;
        return this.value.updateSettings(
          v.organizationId,
          v.role,
          definedOnly({
            estimateMissing: bool(args, 'estimateMissing'),
            askInGroup: bool(args, 'askInGroup'),
            digest: str(args, 'digest') as
              'off' | 'daily' | 'weekly' | undefined,
            digestToSalesperson: bool(args, 'digestToSalesperson'),
            digestToOwner: bool(args, 'digestToOwner'),
            reportingCurrency:
              rc === '' || rc === null ? null : str(args, 'reportingCurrency'),
            fxRates:
              args.fxRates &&
              typeof args.fxRates === 'object' &&
              !Array.isArray(args.fxRates)
                ? (args.fxRates as Record<string, number>)
                : undefined,
            fxRatesRemove: Array.isArray(args.fxRatesRemove)
              ? args.fxRatesRemove.map(String)
              : undefined,
          }),
        );
      }
      case 'list_sales_to_confirm':
        return this.value.toConfirm(v, {
          valueStanding: str(args, 'standing'),
          salespersonId: str(args, 'salespersonId'),
          from: str(args, 'from'),
          to: str(args, 'to'),
          limit: numOf(args, 'limit'),
          offset: numOf(args, 'offset'),
        });
      case 'confirm_sale_value':
        return this.value.confirm(
          v,
          this.need(args, 'saleId'),
          { value: numOf(args, 'value'), currency: str(args, 'currency') },
          'mcp',
        );
      case 'estimate_sale_value':
        return this.value.reestimate(
          v,
          this.need(args, 'saleId'),
          args.dryRun === true,
        );
      case 'preview_sale_form_amount_questions':
        return this.value.amountQuestionsPlan(v, this.need(args, 'formId'));
      case 'add_sale_form_amount_questions':
        return this.value.addAmountQuestions(v, this.need(args, 'formId'));
      case 'get_sales_value_reminder':
        if (!['owner', 'admin', 'super_admin'].includes(v.role))
          throw new ForbiddenException(
            'Only the owner or an admin can see the reminder for everyone',
          );
        return this.digest.preview(v.organizationId);
      default:
        throw new BadRequestException('Unknown tool');
    }
  }
}
