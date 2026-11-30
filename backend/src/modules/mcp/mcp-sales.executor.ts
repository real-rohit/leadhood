import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import type {
  SalesGroupBy,
  SalesListFilters,
  SalesViewer,
} from '../sales/contracts.js';
import { SalesEffectsService } from '../sales/sales-effects.service.js';
import { SalesSettingsService } from '../sales/sales-settings.service.js';
import { SalesService, type ManualSaleInput } from '../sales/sales.service.js';
import { MCP_SALES_TOOLS } from './mcp-sales.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SALES_TOOLS.map((t) => t.name));
const str = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'string' && a[k].trim() ? a[k].trim() : undefined;
const numOf = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'number' && Number.isFinite(a[k]) ? a[k] : undefined;

/**
 * Sales ledger over MCP: the same services as the REST API (sales.controller.ts). Reached through
 * ModuleRef (strict: false), so McpModule does not import SalesModule.
 */
@Injectable()
export class McpSalesExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get sales(): SalesService {
    return this.moduleRef.get(SalesService, { strict: false });
  }
  private get effects(): SalesEffectsService {
    return this.moduleRef.get(SalesEffectsService, { strict: false });
  }
  private get settings(): SalesSettingsService {
    return this.moduleRef.get(SalesSettingsService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  /**
   * S3, `mark_lead_customer`: while the sales ledger is on, a sale amount or an explicit skip is
   * needed (the AI asks the user first). With the ledger off nothing changes.
   */
  async assertSaleValueChoice(
    organizationId: string,
    args: Record<string, unknown>,
  ) {
    const given = typeof args.saleValue === 'number' && args.saleValue > 0;
    if (given || args.valueSkipped === true) return;
    if (!(await this.settings.moduleOn(organizationId))) return;
    throw new BadRequestException(
      'Ask the user for the sale amount and pass saleValue, or pass valueSkipped: true when they choose to skip it',
    );
  }

  private viewer(actor: McpActor): SalesViewer {
    return {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
  }

  private filters(a: Record<string, unknown>): SalesListFilters {
    const link = str(a, 'link');
    return {
      from: str(a, 'from'),
      to: str(a, 'to'),
      status: str(a, 'status'),
      source: str(a, 'source'),
      link: link === 'linked' || link === 'unlinked' ? link : undefined,
      salespersonId: str(a, 'salespersonId'),
      customerId: str(a, 'customerId'),
      leadId: str(a, 'leadId'),
      family: str(a, 'family'),
      leadSource: str(a, 'leadSource'),
      winState: str(a, 'winState'),
      valueStanding: str(a, 'valueStanding'),
      q: str(a, 'q'),
      limit: numOf(a, 'limit'),
      offset: numOf(a, 'offset'),
    };
  }

  private saleInput(a: Record<string, unknown>): ManualSaleInput {
    return definedOnly({
      leadId: a.leadId === null ? null : str(a, 'leadId'),
      saleDate: str(a, 'saleDate'),
      value: a.value === null ? null : numOf(a, 'value'),
      valueEstimated:
        typeof a.valueEstimated === 'boolean' ? a.valueEstimated : undefined,
      currency: str(a, 'currency'),
      items: Array.isArray(a.items)
        ? (a.items as ManualSaleInput['items'])
        : undefined,
      salespersonId: str(a, 'salespersonId'),
      status: str(a, 'status') as ManualSaleInput['status'],
      customerName: str(a, 'customerName'),
      customerPhone: str(a, 'customerPhone'),
      city: str(a, 'city'),
      notes: str(a, 'notes'),
    });
  }

  private need(a: Record<string, unknown>, k: string): string {
    const v = str(a, k);
    if (!v) {
      if (k === 'saleId') throw new BadRequestException('saleId is required');
      if (k === 'leadId') throw new BadRequestException('leadId is required');
      if (k === 'customerId')
        throw new BadRequestException('customerId is required');
      if (k === 'formId') throw new BadRequestException('formId is required');
      throw new BadRequestException('A required field is missing');
    }
    return v;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v = this.viewer(actor);
    switch (name) {
      case 'list_sales':
        return this.sales.list(v, this.filters(args));
      case 'get_sales_totals': {
        const p = str(args, 'period');
        return this.sales.totals(
          v,
          (str(args, 'groupBy') || 'period') as SalesGroupBy,
          {
            ...this.filters(args),
            period: p === 'day' || p === 'week' ? p : 'month',
          },
        );
      }
      case 'get_sale':
        return this.sales.detail(v, this.need(args, 'saleId'));
      case 'get_lead_sales':
        return this.sales.historyForLead(v, this.need(args, 'leadId'));
      case 'get_customer_sales':
        return this.sales.historyForCustomer(v, this.need(args, 'customerId'));
      case 'record_sale':
        return this.sales.createManual(v, this.saleInput(args));
      case 'update_sale':
        return this.sales.updateSale(
          v,
          this.need(args, 'saleId'),
          this.saleInput(args),
        );
      case 'cancel_sale':
        return this.sales.cancelSale(
          v,
          this.need(args, 'saleId'),
          str(args, 'reason'),
        );
      case 'link_sale_to_lead':
        return this.sales.linkToLead(
          v.organizationId,
          this.need(args, 'saleId'),
          this.need(args, 'leadId'),
          v.userId,
          v,
        );
      case 'confirm_sale_won':
        return this.effects.confirmWon(v, this.need(args, 'saleId'));
      case 'dismiss_sale_won':
        return this.effects.dismissWon(v, this.need(args, 'saleId'));
      case 'get_sales_settings':
        return this.settings.get(v.organizationId);
      case 'update_sales_settings':
        return this.settings.update(
          v.organizationId,
          v.role,
          definedOnly({
            moduleOn:
              typeof args.moduleOn === 'boolean' ? args.moduleOn : undefined,
            autoMarkWon:
              typeof args.autoMarkWon === 'boolean'
                ? args.autoMarkWon
                : undefined,
            repeatSaleGapDays:
              typeof args.repeatSaleGapDays === 'number'
                ? Math.round(args.repeatSaleGapDays)
                : undefined,
            defaultCurrency: str(args, 'defaultCurrency'),
            wonNoticeOn:
              typeof args.wonNoticeOn === 'boolean'
                ? args.wonNoticeOn
                : undefined,
            wonNoticeTo:
              args.wonNoticeTo === 'owner' ||
              args.wonNoticeTo === 'owner_admins'
                ? args.wonNoticeTo
                : undefined,
            wonNoticeChannel:
              args.wonNoticeChannel === 'inapp' ||
              args.wonNoticeChannel === 'inapp_whatsapp'
                ? args.wonNoticeChannel
                : undefined,
          }),
        );
      case 'list_sale_forms':
        await this.sales.assertOn(v.organizationId);
        return this.sales.listForms(v.organizationId);
      case 'update_sale_form_mapping':
        await this.sales.assertOn(v.organizationId);
        return this.sales.saveFormMapping(v, this.need(args, 'formId'), {
          recordsSale:
            typeof args.recordsSale === 'boolean'
              ? args.recordsSale
              : undefined,
          mapping:
            args.mapping && typeof args.mapping === 'object'
              ? (args.mapping as Record<string, unknown>)
              : undefined,
        });
      default:
        throw new BadRequestException('Unknown sales tool');
    }
  }
}
