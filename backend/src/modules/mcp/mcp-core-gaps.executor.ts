import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { isAgent } from '../../core/auth/rbac/scope.util.js';
import { redactChannelSecretsForMcp } from '../../shared/utils/channel-secrets.util.js';
import { InboxService } from '../inbox/inbox.service.js';
import { StageProgressionService } from '../leads/stage-progression.service.js';
import { FormLeadLinkService } from '../leads/form-lead-link.service.js';
import { ProductsService } from '../products/products.service.js';
import { ProductMediaGenerationService } from '../products/product-media-generation.service.js';
import { ProductEmbeddingService } from '../products/product-embedding.service.js';
import { SocialCompetitorsService } from '../social/growth/social-competitors.service.js';
import { SocialBoostService } from '../social/growth/social-boost.service.js';
import { DocumentSettingsService } from '../documents/document-settings.service.js';
import { MemberConfigService } from '../organizations/member-config.service.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import { WhatsappGroupsService } from '../evolution/services/whatsapp-groups.service.js';
import { GroupActionService } from '../block-bot/group-action.service.js';
import { BroadcastsService } from '../broadcasts/broadcasts.service.js';
import { MetaAdsConnectionsService } from '../meta-ads/meta-ads-connections.service.js';
import { MetaCatalogService } from '../meta-ads/meta-catalog.service.js';
import { InstagramInstancesService } from '../instagram/services/instagram-instances.service.js';
import { MessengerInstancesService } from '../messenger/services/messenger-instances.service.js';
import { FollowupCampaignsService } from '../followups/followup-campaigns.service.js';
import { FollowupsService } from '../followups/followups.service.js';
import { OpenLeadBackfillService } from '../followups/open-lead-backfill.service.js';
import {
  COMMAND_CENTER_PERIODS,
  CommandCenterService,
  type CommandCenterPeriod,
} from '../analytics/command-center.service.js';
import { OpsStockService } from '../operations/forms/stock.service.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { MCP_CORE_GAPS_TOOLS } from './mcp-core-gaps.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CORE_GAPS_TOOLS.map((t) => t.name));

/** Tool → the role permission its web route requires (PermissionsGuard on the controller / route). */
const PERMISSIONS: Record<string, Permission[]> = {
  seed_stage_progression_rules: [Permission.MANAGE_WORKFLOWS],
  get_product_needs: [Permission.MANAGE_PRODUCTS],
  retry_product_media_generation: [
    Permission.MANAGE_PRODUCTS,
    Permission.MANAGE_SETTINGS,
  ],
  backfill_product_embeddings: [Permission.MANAGE_PRODUCTS],
  refresh_social_competitors: [Permission.MANAGE_MARKETING],
  social_list_boosts: [Permission.MANAGE_MARKETING],
  upload_document_image: [Permission.MANAGE_SETTINGS],
  save_member_config: [Permission.MANAGE_SETTINGS],
  upload_org_logo: [Permission.MANAGE_SETTINGS],
  list_ops_stock_units: [Permission.VIEW_OPERATIONS],
  create_ops_stock_unit: [Permission.MANAGE_OPERATIONS],
  delete_ops_stock_unit: [Permission.MANAGE_OPERATIONS],
  create_ops_stock_receipt_form: [Permission.MANAGE_OPERATIONS],
  record_ops_stock_purchase: [Permission.MANAGE_OPERATIONS],
  preview_ops_stock_import: [Permission.MANAGE_OPERATIONS],
  import_ops_stock_lines: [Permission.MANAGE_OPERATIONS],
  undo_ops_stock_import: [Permission.MANAGE_OPERATIONS],
  list_ops_worker_log: [Permission.MANAGE_OPERATIONS],
  list_deleted_ops_forms: [Permission.MANAGE_OPERATIONS],
  list_ops_lookup_filter_values: [Permission.VIEW_OPERATIONS],
};

/**
 * Not for agents: the web routes refuse them (broadcasts, follow-up campaigns, Meta Ads and the
 * WhatsApp / Instagram / Messenger connections), or they change org-wide setup.
 */
const NOT_FOR_AGENTS = new Set([
  'get_whatsapp_instance_dependencies',
  'delete_whatsapp_instance',
  'get_broadcast_delivery',
  'get_meta_ads_connection',
  'update_meta_ads_connection',
  'test_meta_ads_connection',
  'connect_instagram_account',
  'delete_instagram_instance',
  'generate_instagram_verify_token',
  'connect_messenger_page',
  'delete_messenger_instance',
  'generate_messenger_verify_token',
  'test_followup_rule',
  'preview_followup_campaign_query',
  'get_followup_campaign_queues',
  'run_followup_open_lead_backfill',
]);

/** The Meta catalogue sync changes what ads target: owner / admin only (as the web route). */
const OWNER_ADMIN = new Set(['sync_meta_catalog']);

const redact = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map((r) => redactChannelSecretsForMcp(r))
    : v && typeof v === 'object'
      ? redactChannelSecretsForMcp(v as Record<string, string | null>)
      : v;

/** Dispatch for MCP_CORE_GAPS_TOOLS: the same service calls as the app's controllers. */
@Injectable()
export class McpCoreGapsExecutor {
  constructor(
    private readonly inbox: InboxService,
    private readonly stageProgression: StageProgressionService,
    private readonly formLeadLink: FormLeadLinkService,
    private readonly products: ProductsService,
    private readonly generation: ProductMediaGenerationService,
    private readonly embeddings: ProductEmbeddingService,
    private readonly competitors: SocialCompetitorsService,
    private readonly boosts: SocialBoostService,
    private readonly documentSettings: DocumentSettingsService,
    private readonly memberConfig: MemberConfigService,
    private readonly organizations: OrganizationsService,
    private readonly whatsapp: WhatsappInstancesService,
    private readonly groups: WhatsappGroupsService,
    private readonly groupActions: GroupActionService,
    private readonly broadcasts: BroadcastsService,
    private readonly metaAds: MetaAdsConnectionsService,
    private readonly metaCatalog: MetaCatalogService,
    private readonly instagram: InstagramInstancesService,
    private readonly messenger: MessengerInstancesService,
    private readonly campaigns: FollowupCampaignsService,
    private readonly followups: FollowupsService,
    private readonly openLeadBackfill: OpenLeadBackfillService,
    private readonly commandCenter: CommandCenterService,
    private readonly stock: OpsStockService,
    private readonly opsForms: OpsFormsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private str(args: Record<string, unknown>, key: string): string | undefined {
    const v = args[key];
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  }

  private req(args: Record<string, unknown>, key: string): string {
    const v = this.str(args, key);
    if (!v) throw new BadRequestException(`${key} is required`);
    return v;
  }

  private num(args: Record<string, unknown>, key: string): number | undefined {
    const v = args[key];
    const n =
      typeof v === 'number'
        ? v
        : typeof v === 'string' && v.trim()
          ? Number(v)
          : NaN;
    return Number.isFinite(n) ? n : undefined;
  }

  private gate(actor: McpActor, name: string) {
    for (const p of PERMISSIONS[name] ?? [])
      if (
        actor.role !== 'owner' &&
        !hasEffectivePermission(actor.role, actor.grantedPermissions, p)
      )
        throw new ForbiddenException(
          `Your role (${actor.role}) cannot do this in Leadhood either`,
        );
    if (NOT_FOR_AGENTS.has(name) && isAgent(actor.role))
      throw new ForbiddenException('Agents cannot do this in Leadhood either');
    if (
      OWNER_ADMIN.has(name) &&
      !['owner', 'admin', 'super_admin'].includes(actor.role)
    )
      throw new ForbiddenException('Only an owner or admin can change this');
  }

  async dispatch(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    this.gate(actor, name);
    const org = actor.organizationId;
    const scope = { userId: actor.userId, role: actor.role };
    switch (name) {
      // ── Inbox: call recordings ──
      case 'delete_call_recording': {
        requireConfirm(args, name);
        const noteId = this.str(args, 'noteId');
        if (noteId)
          return this.inbox.deleteCallRecordingNote(
            org,
            actor.userId,
            noteId,
            scope,
          );
        const activityId = this.str(args, 'activityId');
        if (!activityId)
          throw new BadRequestException('Give noteId or activityId');
        return this.inbox.deleteCallRecordingByActivity(
          org,
          actor.userId,
          activityId,
          scope,
        );
      }
      case 'reassign_call_recording':
        return this.inbox.reassignCallRecordingNote(
          org,
          actor.userId,
          this.req(args, 'noteId'),
          {
            conversationId: this.req(args, 'conversationId'),
            leadId: this.str(args, 'leadId'),
          },
          scope,
        );
      case 'repair_call_recordings':
        return this.inbox.repairMismatchedCallRecordings(
          org,
          actor.userId,
          {
            dryRun: args.dryRun !== false,
            limit: this.num(args, 'limit'),
            phone: this.str(args, 'phone'),
          },
          scope,
        );

      // ── Leads ──
      case 'seed_stage_progression_rules':
        return this.stageProgression.seedRulesForOrganization(org, {
          includeStoneTemplate: args.includeStoneTemplate === true,
          includeMarbleTemplate: args.includeMarbleTemplate === true,
        });
      case 'list_lead_linked_forms':
        return this.formLeadLink.listLinkedForms(org, scope);

      // ── Products ──
      case 'get_product_needs':
        return this.products.getProductNeeds(org, this.req(args, 'productId'));
      case 'retry_product_media_generation':
        return this.generation.retryFailed(
          org,
          { userId: actor.userId, source: 'mcp' },
          this.req(args, 'runId'),
        );
      case 'backfill_product_embeddings':
        return {
          enqueued: await this.embeddings.backfillPendingForOrg(org, {
            force: args.force === true,
          }),
          multimodalEmbeddingEnabled:
            await this.embeddings.isMultimodalEmbeddingEnabled(org),
        };

      // ── Social ──
      case 'refresh_social_competitors':
        return this.competitors.refresh(org);
      case 'social_list_boosts':
        return this.boosts.listBoosts(org, this.req(args, 'postId'));

      // ── Documents ──
      case 'upload_document_image': {
        const kind = this.req(args, 'kind');
        if (kind !== 'logo' && kind !== 'signature')
          throw new BadRequestException('kind must be logo or signature');
        return this.documentSettings.uploadImage(org, actor.userId || null, {
          kind,
          fileData: this.req(args, 'fileData'),
          mimeType: this.req(args, 'mimeType'),
          fileName: this.str(args, 'fileName')?.slice(0, 255),
          firmId: this.str(args, 'firmId')?.slice(0, 60),
        });
      }

      // ── Team ──
      case 'save_member_config':
        return this.memberConfig.saveMemberConfig(
          {
            organizationId: org,
            userId: actor.userId,
            role: actor.role,
            isSuperAdmin: false,
          },
          this.req(args, 'userId'),
          args.config ?? {},
        );
      case 'upload_org_logo':
        return this.organizations.uploadLogo(
          org,
          this.str(args, 'fileName') || 'logo.png',
          this.str(args, 'mimeType') || 'image/png',
          this.req(args, 'base64Data'),
        );

      // ── WhatsApp numbers and groups ──
      case 'get_whatsapp_instance_dependencies':
        return this.whatsapp.getInstanceDependencies(
          org,
          this.req(args, 'instanceId'),
        );
      case 'delete_whatsapp_instance':
        requireConfirm(args, name);
        return this.whatsapp.deleteInstance(
          org,
          this.req(args, 'instanceId'),
          this.str(args, 'migrateToId'),
        );
      case 'resume_group_action_run': {
        const groupId = this.req(args, 'groupId');
        await this.groups.assertActionManager(org, groupId, scope);
        return this.groupActions.resumeRun(
          org,
          groupId,
          this.req(args, 'runId'),
          actor.userId,
          this.str(args, 'correction')?.slice(0, 2000),
        );
      }

      // ── Broadcasts ──
      case 'get_broadcast_delivery': {
        const id = this.req(args, 'broadcastId');
        const view = this.str(args, 'view') ?? 'breakdown';
        if (view === 'timeline') return this.broadcasts.sendTimeline(org, id);
        if (view === 'events')
          return this.broadcasts.listEvents(org, id, this.num(args, 'limit'));
        if (view === 'recipients') {
          const status = this.str(args, 'status');
          if (
            status !== 'failed' &&
            status !== 'skipped' &&
            status !== 'pending'
          )
            throw new BadRequestException(
              'status must be one of: failed, skipped, pending',
            );
          return this.broadcasts.listRecipients(org, id, status);
        }
        if (view !== 'breakdown')
          throw new BadRequestException(
            'view must be breakdown, timeline, recipients or events',
          );
        return this.broadcasts.deliveryBreakdown(org, id);
      }

      // ── Meta Ads / Instagram / Messenger ──
      case 'get_meta_ads_connection':
        return this.metaAds.getOrCreate(org);
      case 'update_meta_ads_connection': {
        const dto: Record<string, unknown> = {};
        if (typeof args.enabled === 'boolean') dto.enabled = args.enabled;
        for (const k of ['adAccountId', 'pageId', 'accessToken'])
          if (args[k] === null) dto[k] = null;
          else if (typeof args[k] === 'string') dto[k] = args[k].trim();
        if (args.syncIntervalMinutes !== undefined)
          dto.syncIntervalMinutes = this.num(args, 'syncIntervalMinutes');
        return this.metaAds.update(org, dto);
      }
      case 'test_meta_ads_connection':
        return this.metaAds.testConnection(org);
      case 'sync_meta_catalog':
        return this.metaCatalog.syncNow(org);
      case 'connect_instagram_account':
        return redact(
          await this.instagram.createOrUpdateInstance(
            org,
            this.str(args, 'name') || 'Instagram',
            this.req(args, 'appId'),
            this.str(args, 'appSecret') ?? '',
            this.req(args, 'pageId'),
            this.req(args, 'instagramAccountId'),
            this.str(args, 'pageAccessToken') ?? '',
          ),
        );
      case 'delete_instagram_instance':
        requireConfirm(args, name);
        await this.instagram.deleteInstance(org, this.req(args, 'instanceId'));
        return { ok: true };
      case 'generate_instagram_verify_token':
        return this.verifyToken(
          await this.instagram.generateVerifyToken(
            org,
            this.req(args, 'instanceId'),
          ),
        );
      case 'connect_messenger_page':
        return redact(
          await this.messenger.createOrUpdateInstance(
            org,
            this.str(args, 'name') || 'Facebook Messenger',
            this.req(args, 'appId'),
            this.str(args, 'appSecret') ?? '',
            this.req(args, 'pageId'),
            this.str(args, 'pageAccessToken') ?? '',
          ),
        );
      case 'delete_messenger_instance':
        requireConfirm(args, name);
        await this.messenger.deleteInstance(org, this.req(args, 'instanceId'));
        return { ok: true };
      case 'generate_messenger_verify_token':
        return this.verifyToken(
          await this.messenger.generateVerifyToken(
            org,
            this.req(args, 'instanceId'),
          ),
        );

      // ── Follow-ups ──
      case 'test_followup_rule':
        return this.followups.testRule(
          org,
          this.req(args, 'condition'),
          args.value,
          this.num(args, 'delayHours'),
        );
      case 'preview_followup_campaign_query':
        return this.campaigns.previewQuery(
          org,
          (args.leadQuery as any) ?? undefined,
          (args.filterSpec as any) ?? null,
        );
      case 'get_followup_campaign_queues':
        return this.campaigns.instanceQueuedCounts(org);
      case 'run_followup_open_lead_backfill':
        return this.openLeadBackfill.runBackfill({
          dryRun: args.dryRun !== false,
          // Same as the web route: a manual run does not wait for the env switch.
          forceRun: true,
          organizationId: org,
          batchSize: this.num(args, 'batchSize'),
        });

      // ── Analytics ──
      case 'get_command_center': {
        const p = this.str(args, 'period');
        const period: CommandCenterPeriod = COMMAND_CENTER_PERIODS.includes(
          p as CommandCenterPeriod,
        )
          ? (p as CommandCenterPeriod)
          : 'day';
        return this.commandCenter.getSnapshot(
          org,
          actor.userId,
          actor.role,
          period,
        );
      }

      // ── Operations: stock ──
      case 'list_ops_stock_units':
        return this.stock.listUnits(org);
      case 'create_ops_stock_unit':
        return this.stock.createUnit(org, {
          code: this.req(args, 'code'),
          label: this.str(args, 'label'),
          family: this.str(args, 'family'),
        });
      case 'delete_ops_stock_unit':
        requireConfirm(args, name);
        return this.stock.deleteUnit(org, this.req(args, 'unitId'));
      case 'create_ops_stock_receipt_form':
        return this.stock.ensureReceiptForm(org, actor.userId);
      case 'record_ops_stock_purchase': {
        const qty = this.num(args, 'qty');
        const rate = this.num(args, 'rate');
        if (qty === undefined || rate === undefined)
          throw new BadRequestException('qty and rate are numbers');
        return this.stock.purchase(
          org,
          this.req(args, 'itemId'),
          qty,
          rate,
          this.str(args, 'note'),
        );
      }
      case 'preview_ops_stock_import':
        return this.stock.previewImport(org, this.req(args, 'formId'));
      case 'import_ops_stock_lines':
        if (!Array.isArray(args.lines))
          throw new BadRequestException('lines must be a list');
        return this.stock.importLines(
          org,
          this.req(args, 'formId'),
          args.lines,
          actor.userId,
        );
      case 'undo_ops_stock_import':
        return this.stock.undoImport(
          org,
          this.req(args, 'submissionId'),
          this.req(args, 'slot'),
          actor.userId,
        );

      // ── Operations: forms ──
      case 'list_ops_worker_log':
        return this.opsForms.listWorkerLog(org);
      case 'list_deleted_ops_forms':
        return this.opsForms.listDeletedForms(org, actor.userId);
      case 'list_ops_lookup_filter_values':
        return this.opsForms.listLookupFilterValues(
          org,
          this.req(args, 'formId'),
          this.req(args, 'key'),
        );
    }
    throw new BadRequestException(`Unknown tool: ${name}`);
  }

  /** The new token is shown once so the owner can paste it in the Meta app; app secrets never are. */
  private verifyToken(rows: unknown) {
    const row = (Array.isArray(rows) ? rows[0] : rows) as
      { id?: string; verifyToken?: string | null } | undefined;
    if (!row) throw new BadRequestException('Connection not found');
    return { instanceId: row.id, verifyToken: row.verifyToken ?? null };
  }
}
