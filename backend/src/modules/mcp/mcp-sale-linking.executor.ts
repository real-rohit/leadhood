import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import type { SalesViewer } from '../sales/contracts.js';
import { SaleLinkingSettingsService } from '../sales/linking/linking-settings.service.js';
import { LeadMergeService } from '../sales/linking/lead-merge.service.js';
import { SaleLinkBackfillService } from '../sales/linking/sale-link-backfill.service.js';
import { SaleLinkingService } from '../sales/linking/sale-linking.service.js';
import { MCP_SALE_LINKING_TOOLS } from './mcp-sale-linking.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SALE_LINKING_TOOLS.map((t) => t.name));
const str = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'string' && a[k].trim() ? a[k].trim() : undefined;
const numOf = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'number' && Number.isFinite(a[k]) ? a[k] : undefined;
const boolOf = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'boolean' ? a[k] : undefined;
const strList = (v: unknown) =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && !!x.trim())
    : undefined;

/**
 * Link every sale over MCP: the same services as the REST API (sale-linking.controller.ts). Reached
 * through ModuleRef (strict: false), so McpModule does not import the sales modules.
 */
@Injectable()
export class McpSaleLinkingExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get linking(): SaleLinkingService {
    return this.moduleRef.get(SaleLinkingService, { strict: false });
  }
  private get backfill(): SaleLinkBackfillService {
    return this.moduleRef.get(SaleLinkBackfillService, { strict: false });
  }
  private get merges(): LeadMergeService {
    return this.moduleRef.get(LeadMergeService, { strict: false });
  }
  private get settings(): SaleLinkingSettingsService {
    return this.moduleRef.get(SaleLinkingSettingsService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private need(a: Record<string, unknown>, k: string): string {
    const v = str(a, k);
    if (v) return v;
    if (k === 'saleId') throw new BadRequestException('saleId is required');
    if (k === 'leadId') throw new BadRequestException('leadId is required');
    if (k === 'proposalId')
      throw new BadRequestException('proposalId is required');
    if (k === 'mergeId') throw new BadRequestException('mergeId is required');
    if (k === 'survivorLeadId' || k === 'mergedLeadId')
      throw new BadRequestException(
        'survivorLeadId and mergedLeadId are required',
      );
    throw new BadRequestException('A required field is missing');
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v: SalesViewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
    switch (name) {
      case 'list_unlinked_sales':
        return this.linking.listUnlinked(v, {
          q: str(args, 'q'),
          band: str(args, 'band'),
          limit: numOf(args, 'limit'),
          offset: numOf(args, 'offset'),
        });
      case 'get_sale_link_candidates':
        return this.linking.rematch(
          v,
          this.need(args, 'saleId'),
          boolOf(args, 'useAi') === true,
        );
      case 'link_unlinked_sale':
        return this.linking.linkByPerson(
          v,
          this.need(args, 'saleId'),
          this.need(args, 'leadId'),
        );
      case 'create_customer_for_sale':
        return this.linking.createLeadAndLink(
          v,
          this.need(args, 'saleId'),
          definedOnly({
            name: str(args, 'name'),
            phone: str(args, 'phone'),
            city: str(args, 'city'),
          }),
        );
      case 'mark_sale_not_customer_sale':
        return this.linking.markNotSale(
          v,
          this.need(args, 'saleId'),
          str(args, 'reason'),
        );
      case 'list_sale_link_proposals':
        return this.linking.listProposals(v, {
          origin: str(args, 'origin'),
          band: str(args, 'band'),
          status: str(args, 'status'),
          limit: numOf(args, 'limit'),
          offset: numOf(args, 'offset'),
        });
      case 'run_sale_link_backfill': {
        await this.linking.assertOn(v.organizationId);
        if (!['owner', 'admin', 'super_admin'].includes(v.role))
          return this.backfill.approve(v, {}); // throws the owner / admin message
        return this.backfill.run(v.organizationId, {
          dryRun: boolOf(args, 'dryRun') !== false,
          formIds: strList(args.formIds),
        });
      }
      case 'approve_sale_link_proposals': {
        const band = str(args, 'band');
        return this.backfill.approve(
          v,
          definedOnly({
            ids: strList(args.ids),
            band:
              band === 'high' || band === 'medium' || band === 'low'
                ? band
                : undefined,
            origin: str(args, 'origin'),
            leadOverrides:
              args.leadOverrides && typeof args.leadOverrides === 'object'
                ? (args.leadOverrides as Record<string, string>)
                : undefined,
          }),
        );
      }
      case 'reject_sale_link_proposal':
        return this.linking.rejectProposal(v, this.need(args, 'proposalId'));
      case 'preview_lead_merge':
        return this.merges.preview(
          v,
          this.need(args, 'survivorLeadId'),
          this.need(args, 'mergedLeadId'),
        );
      case 'merge_leads':
        return this.merges.merge(
          v,
          this.need(args, 'survivorLeadId'),
          this.need(args, 'mergedLeadId'),
          str(args, 'reason'),
        );
      case 'undo_lead_merge':
        return this.merges.undo(v, this.need(args, 'mergeId'));
      case 'list_lead_merges':
        return this.merges.list(v, str(args, 'leadId'));
      case 'get_sale_linking_settings':
        return this.settings.get(v.organizationId);
      case 'update_sale_linking_settings':
        return this.settings.update(
          v.organizationId,
          v.role,
          definedOnly({
            autoLinkAt: numOf(args, 'autoLinkAt'),
            suggestAt: numOf(args, 'suggestAt'),
            autoLinkMargin: numOf(args, 'autoLinkMargin'),
            aiTieBreak: boolOf(args, 'aiTieBreak'),
            askInGroup: boolOf(args, 'askInGroup'),
            senderIsSalesperson: boolOf(args, 'senderIsSalesperson'),
          }),
        );
      default:
        throw new BadRequestException('Unknown tool');
    }
  }
}
