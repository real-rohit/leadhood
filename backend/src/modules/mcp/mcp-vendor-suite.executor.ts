import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { VendorsService, assertVendorManager } from '../vendors/vendors.service.js';
import { VendorVerdictService } from '../vendors/vendor-verdict.service.js';
import { VendorProfilerService } from '../vendors/vendor-profiler.service.js';
import { VendorMediaService } from '../vendors/vendor-media.service.js';
import { VendorCatalogueService } from '../vendors/vendor-catalogue.service.js';
import { VendorPhotoMatchService } from '../vendors/vendor-photo-match.service.js';
import { VendorOutreachService } from '../vendors/vendor-outreach.service.js';
import { VendorCatalogPublishService } from '../vendors/vendor-catalog-publish.service.js';
import { VendorProductsService } from '../vendors/vendor-products.service.js';
import { assertVendorsAccess } from '../vendors/vendor-access.util.js';
import {
  CatalogPublishDto,
  MergeVendorsDto,
  ReprofileVendorDto,
  UpdateVendorSuiteSettingsDto,
  VendorBulkActionDto,
  VendorExportQueryDto,
  VendorProductsQueryDto,
  VendorQueryDto,
  VendorVerdictDecisionDto,
} from '../vendors/dto/vendor.dto.js';
import {
  AddVendorCatalogueDto,
  AddVendorMediaDto,
  UpdateVendorMediaDto,
  VendorMediaQueryDto,
  VendorPhotoSearchDto,
} from '../vendors/dto/vendor-media.dto.js';
import {
  CreateVendorOutreachDto,
  PreviewVendorOutreachDto,
  UpdateVendorOutreachDto,
  VendorOutreachListQueryDto,
  VendorOutreachOutcomeDto,
  VendorOutreachSendDto,
} from '../vendors/dto/vendor-outreach.dto.js';
import { MCP_VENDOR_SUITE_TOOLS } from './mcp-vendor-suite.tools.js';
import { validateMcpDto } from './mcp-upload.schemas.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_VENDOR_SUITE_TOOLS.map((t) => t.name));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** MCP export cap (contracts §6); the REST export allows 5,000. */
const MCP_EXPORT_MAX_ROWS = 2000;

/** list_vendors filter keys shared by export_vendors. */
const FILTER_KEYS = [
  'search',
  'product',
  'category',
  'city',
  'kind',
  'status',
  'offeringStatus',
  'verdict',
  'source',
  'hasOfferings',
  'verified',
  'hasPhotos',
  'hasCatalogue',
  'noChat',
  'tab',
];

/**
 * Vendor suite over MCP (docs/vendors/contracts.md §6). Same services, same Vendors page gate
 * (assertVendorsAccess) and same role rules as the REST controllers (vendors / vendor-media /
 * vendor-outreach / vendor-photo-match). Args go through validateMcpDto with the REST DTOs, so a
 * partial update only carries the fields that were sent (the services apply definedOnly).
 */
@Injectable()
export class McpVendorSuiteExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly vendors: VendorsService,
    private readonly verdicts: VendorVerdictService,
    private readonly profiler: VendorProfilerService,
    private readonly vendorMedia: VendorMediaService,
    private readonly catalogues: VendorCatalogueService,
    private readonly photoMatch: VendorPhotoMatchService,
    private readonly outreach: VendorOutreachService,
    private readonly catalogPublish: VendorCatalogPublishService,
    private readonly vendorProducts: VendorProductsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>): Promise<unknown> {
    const org = actor.organizationId;
    const who = { userId: actor.userId, role: actor.role };
    // Same gate as the /vendors* routes: MANAGE_LEADS + the Vendors page.
    if (
      actor.role !== 'owner' &&
      actor.role !== 'super_admin' &&
      !hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_LEADS)
    ) {
      throw new ForbiddenException(`Your role (${actor.role}) cannot do this in Leadhood either`);
    }
    await assertVendorsAccess(this.database, org, { ...who, isSuperAdmin: actor.role === 'super_admin' });

    const pick = (keys: string[]): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const k of keys) if (args[k] !== undefined) out[k] = args[k];
      return out;
    };
    const id = (key: string): string => {
      const v = typeof args[key] === 'string' ? (args[key] as string).trim() : '';
      if (!UUID_RE.test(v)) throw new BadRequestException(`${key} must be a UUID.`);
      return v;
    };

    switch (name) {
      // ── Overview ──
      case 'get_vendor_stats':
        return this.vendors.stats(org);
      case 'list_vendor_categories':
        return this.vendors.categories(org);
      case 'list_vendor_filters':
        return this.vendors.filterOptions(org);
      case 'list_vendor_duplicates':
        return this.vendors.duplicates(org);
      case 'export_vendors': {
        const raw = pick(FILTER_KEYS);
        if (Array.isArray(args.ids)) raw.ids = (args.ids as unknown[]).map(String).join(',');
        else if (typeof args.ids === 'string') raw.ids = args.ids;
        const q = await validateMcpDto(VendorExportQueryDto, raw);
        const csv = await this.vendors.exportCsv(org, q, { max: MCP_EXPORT_MAX_ROWS });
        const lines = csv.split('\n').filter((l) => l.trim()).length;
        return { rows: Math.max(0, lines - 1), maxRows: MCP_EXPORT_MAX_ROWS, csv };
      }

      // ── Vendor check ──
      case 'review_vendor_verdicts': {
        const q = await validateMcpDto(VendorQueryDto, {
          ...pick(['verdict', 'search', 'sort', 'cursor', 'limit', 'withTotal']),
          tab: args.tab === 'review' ? 'review' : 'suggested_remove',
        });
        const res = await this.vendors.list(org, q);
        return {
          ...res,
          note: 'The AI only suggests. Show these to the user; a person decides with decide_vendor_verdict (not_vendor | keep).',
        };
      }
      case 'check_vendor':
        return this.verdicts.checkVendor(org, id('vendorId'), { force: false });
      case 'decide_vendor_verdict': {
        assertVendorManager(who);
        const ids = Array.isArray(args.vendorIds)
          ? [...new Set((args.vendorIds as unknown[]).map((v) => String(v).trim()))]
          : typeof args.vendorIds === 'string'
            ? [args.vendorIds.trim()]
            : [];
        if (!ids.length || ids.length > 200) throw new BadRequestException('vendorIds: send 1 to 200 vendor ids.');
        if (ids.some((v) => !UUID_RE.test(v))) throw new BadRequestException('vendorIds must be UUIDs.');
        const dto = await validateMcpDto(
          VendorVerdictDecisionDto,
          pick(['decision', 'leadCustomerTypeId', 'clearLeadCustomerType', 'note']),
        );
        const res = await this.verdicts.decide(org, ids, dto.decision, actor.userId ?? null, {
          leadCustomerTypeId: dto.leadCustomerTypeId,
          clearLeadCustomerType: dto.clearLeadCustomerType,
          note: dto.note,
        });
        return { decision: dto.decision, ...res };
      }
      case 'bulk_vendor_action': {
        const dto = await validateMcpDto(
          VendorBulkActionDto,
          pick(['action', 'vendorIds', 'leadCustomerTypeId', 'clearLeadCustomerType']),
        );
        return this.vendors.bulk(org, who, dto);
      }
      case 'merge_vendors': {
        const targetId = id('targetId');
        const dto = await validateMcpDto(MergeVendorsDto, pick(['sourceIds']));
        return this.vendors.merge(org, targetId, dto.sourceIds, who);
      }
      case 'reprofile_vendor': {
        const vendorId = id('vendorId');
        const dto = await validateMcpDto(ReprofileVendorDto, pick(['withVerdict']));
        return this.profiler.requestProfile(org, vendorId, 'manual', { withVerdict: dto.withVerdict === true, force: true });
      }

      // ── Settings ──
      case 'get_vendor_settings':
        return this.vendors.getSuiteSettings(org);
      case 'update_vendor_settings': {
        const dto = await validateMcpDto(
          UpdateVendorSuiteSettingsDto,
          pick(['aiProcessing', 'photoMatch', 'vendorMatches', 'dailyPhotoLimit', 'dailyPageLimit', 'defaultMarginPct', 'defaultMarginFixed', 'groupAutoCatalog', 'autoAskRates']),
        );
        return this.vendors.updateSuiteSettings(org, who, dto);
      }

      case 'list_vendor_products': {
        const q = await validateMcpDto(VendorProductsQueryDto, pick(['search', 'show', 'vendorId', 'page', 'limit']));
        return this.vendorProducts.list(org, q);
      }

      // ── Publish to our catalog ──
      case 'preview_vendor_catalog': {
        assertVendorManager(who);
        const dto = await validateMcpDto(CatalogPublishDto, pick(['items', 'marginPct', 'marginFixed']));
        return this.catalogPublish.preview(org, dto);
      }
      case 'publish_vendor_products_to_catalog': {
        assertVendorManager(who);
        const dto = await validateMcpDto(CatalogPublishDto, pick(['items', 'marginPct', 'marginFixed', 'categoryId']));
        return this.catalogPublish.publish(org, actor.userId ?? null, dto);
      }

      // ── Photo library ──
      case 'list_vendor_photos': {
        const vendorId = id('vendorId');
        const q = await validateMcpDto(VendorMediaQueryDto, pick(['offeringId', 'q', 'cursor', 'limit']));
        return this.vendorMedia.list(org, vendorId, q);
      }
      case 'add_vendor_photos': {
        const vendorId = id('vendorId');
        const dto = await validateMcpDto(AddVendorMediaDto, pick(['files', 'offeringId', 'productName']));
        return this.vendorMedia.addFiles(org, vendorId, dto.files, {
          offeringId: dto.offeringId ?? null,
          productName: dto.productName ?? null,
          userId: actor.userId ?? null,
        });
      }
      case 'update_vendor_photo': {
        const mediaId = id('mediaId');
        const dto = await validateMcpDto(UpdateVendorMediaDto, pick(['productName', 'caption', 'offeringId']));
        return this.vendorMedia.update(org, mediaId, dto, actor.userId ?? null);
      }
      case 'delete_vendor_photo': {
        requireConfirm(args, 'delete_vendor_photo');
        return this.vendorMedia.remove(org, id('mediaId'));
      }
      case 'reembed_vendor_photo':
        return this.vendorMedia.enqueueEmbed(org, id('mediaId'), true);
      case 'search_vendors_by_photo': {
        const dto = await validateMcpDto(
          VendorPhotoSearchDto,
          pick(['messageId', 'mediaId', 'fileData', 'mimeType', 'fileUrl', 'limit']),
        );
        return this.vendorMedia.photoSearch(
          org,
          {
            messageId: dto.messageId ?? null,
            mediaId: dto.mediaId ?? null,
            fileData: dto.fileData ?? null,
            fileUrl: dto.fileUrl ?? null,
            mimeType: dto.mimeType ?? null,
          },
          dto.limit ?? 20,
        );
      }

      // ── Catalogues ──
      case 'list_vendor_catalogues':
        return this.catalogues.list(org, id('vendorId'));
      case 'get_vendor_catalogue':
        return this.catalogues.get(org, id('catalogueId'));
      case 'add_vendor_catalogue': {
        const vendorId = id('vendorId');
        const dto = await validateMcpDto(AddVendorCatalogueDto, pick(['kind', 'url', 'fileName', 'mimeType', 'fileData']));
        if (dto.url && !dto.fileData) {
          return this.catalogues.createFromLink(org, vendorId, dto.url, { source: 'link', userId: actor.userId ?? null });
        }
        return this.catalogues.createFromJson(org, vendorId, dto, actor.userId ?? null);
      }
      case 'retry_vendor_catalogue':
        return this.catalogues.retry(org, id('catalogueId'));

      // ── Photo matches under customer photos ──
      case 'get_message_photo_match':
        return this.photoMatch.getForMessage(org, id('messageId'));
      case 'ask_vendor_draft':
        return this.photoMatch.askVendorDraft(org, id('messageId'), id('vendorId'));

      // ── Outreach ──
      case 'list_vendor_outreach': {
        const q = await validateMcpDto(VendorOutreachListQueryDto, pick(['status']));
        return this.outreach.list(org, q);
      }
      case 'preview_vendor_outreach': {
        const dto = await validateMcpDto(PreviewVendorOutreachDto, pick(['vendorIds', 'filter', 'assigneeIds']));
        return this.outreach.preview(org, dto);
      }
      case 'create_vendor_outreach': {
        const dto = await validateMcpDto(
          CreateVendorOutreachDto,
          pick([
            'vendorIds',
            'filter',
            'assigneeIds',
            'name',
            'goal',
            'messageTemplate',
            'dueAt',
            'repeatDays',
            'priority',
          ]),
        );
        return this.outreach.create(org, who, dto, 'mcp');
      }
      case 'get_vendor_outreach': {
        const campaignId = id('campaignId');
        if (args.progressOnly === true) return this.outreach.progress(org, campaignId);
        return this.outreach.get(org, campaignId);
      }
      case 'update_vendor_outreach': {
        assertVendorManager(who);
        const campaignId = id('campaignId');
        const dto = await validateMcpDto(
          UpdateVendorOutreachDto,
          pick(['name', 'messageTemplate', 'dueAt', 'repeatDays', 'status']),
        );
        return this.outreach.update(org, campaignId, dto, actor.userId ?? null);
      }
      case 'set_vendor_outreach_outcome': {
        const taskId = id('taskId');
        const dto = await validateMcpDto(VendorOutreachOutcomeDto, pick(['outcome', 'note']));
        return this.outreach.setOutcome(org, taskId, dto.outcome, who, dto.note);
      }
      case 'send_vendor_outreach_request': {
        const taskId = id('taskId');
        const dto = await validateMcpDto(VendorOutreachSendDto, pick(['text']));
        return this.outreach.sendRequest(org, taskId, who, dto.text);
      }

      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }
}
