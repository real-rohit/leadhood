import { cityArgToCsv } from '../inbox/utils/inbox-city.util.js';
import { ImportLeadsDto } from '../leads/dto/import-leads.dto.js';
import { PreviewBroadcastDto } from '../broadcasts/dto/broadcast.dto.js';
import {
  validateImportExtraFields,
  validateMcpDto,
} from './mcp-upload.schemas.js';
import { ruleAudience } from './mcp-orchestration.service.js';
/**
 * Dispatch for MCP_COVERAGE_TOOLS. Same service calls as the app's
 * controllers, with the MCP actor's user + role.
 */
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { CatalogsService } from '../products/catalogs.service.js';
import { MarketingMaterialsService } from '../marketing-materials/marketing-materials.service.js';
import { ProductsService } from '../products/products.service.js';
import { CatalogSyncService } from '../products/catalog-sync.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { LeadEnquiriesService } from '../leads/lead-enquiries.service.js';
import { LeadStagesService } from '../leads/lead-stages.service.js';
import { StageProgressionService } from '../leads/stage-progression.service.js';
import { LeadFilterService } from '../leads/filter/lead-filter.service.js';
import { LeadFilterPresetsService } from '../leads/filter/lead-filter-presets.service.js';
import { LeadFieldInsightsService } from '../leads/filter/lead-field-insights.service.js';
import { FollowupsService } from '../followups/followups.service.js';
import { FollowupBucketService } from '../followups/followup-bucket.service.js';
import { FollowupCampaignsService } from '../followups/followup-campaigns.service.js';
import { FollowupsMonitorService } from '../followups/followups-monitor.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import {
  canAccessAssignedUser,
  isAgent,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { OrgPhoneNumbersService } from '../organizations/org-phone-numbers.service.js';
import {
  orgPhoneKey,
  orgPhoneKeysMatch,
} from '../organizations/org-phone-hide.util.js';
import { TaskAgentBriefService } from '../tasks/task-agent-brief.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { TaskLoadService } from '../organizations/task-load.service.js';
import { EscalationRoutingService } from '../organizations/escalation-routing.service.js';
import { TeamService } from '../team/team.service.js';
import { WorkTargetsService } from '../work-targets/work-targets.service.js';
import { resolveWorkTargetPeriod } from '../work-targets/work-targets.service.js';
import { AgentReportsService } from '../agent-reports/agent-reports.service.js';
import { AgentReportsDetailsService } from '../agent-reports/agent-reports-details.service.js';
import { CallReportService } from '../agent-reports/call-report.service.js';
import { minSecondsForDurationBucket } from '../agent-reports/agent-reports-advanced.metrics.js';
import { AiRulesService } from '../ai/services/ai-rules.service.js';
import { AiMistakesService } from '../ai/services/ai-mistakes.service.js';
import { RuleReplayService } from '../ai/services/rule-replay.service.js';
import { RuleWatchService } from '../ai/services/rule-watch.service.js';
import { RuleAutoHealService } from '../ai/services/rule-auto-heal.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { TranscriptionBackfillService } from '../ai/services/transcription-backfill.service.js';
import {
  SttProvidersService,
  transcribeWithSttChoice,
} from '../ai/services/stt-providers.service.js';
import { LeadAiStateService } from '../ai/services/lead-ai-state/lead-ai-state.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { extractStorageKeyFromUrl } from '../../infrastructure/storage/media-url.util.js';
import { publicAiModelSettings } from '../ai/utils/ai-model-settings.util.js';
import { BroadcastsService } from '../broadcasts/broadcasts.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { EscalationsService } from '../escalations/escalations.service.js';
import { KnowledgeSourcesService } from '../knowledge-sources/knowledge-sources.service.js';
import { NurtureVocabService } from '../nurture/services/nurture-vocab.service.js';
import { NurtureChannelSettingsService } from '../nurture/services/nurture-channel-settings.service.js';
import { NurturePlaybookService } from '../nurture/services/nurture-playbook.service.js';
import { SegmentCriteriaSuggestService } from '../nurture/services/segment-criteria-suggest.service.js';
import { SegmentReplayService } from '../nurture/services/segment-replay.service.js';
import { SegmentSourceBackfillService } from '../nurture/services/segment-source-backfill.service.js';
import { BusinessRulesService } from '../business-rules/business-rules.service.js';
import { BusinessRulesGenerationService } from '../business-rules/business-rules-generation.service.js';
import { ObjectionIntelligenceEngine } from '../ai/services/objection-intelligence.engine.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import { MetaCloudHealthService } from '../evolution/services/meta-cloud-health.service.js';
import { WhatsappBalanceService } from '../evolution/services/whatsapp-balance.service.js';
import { WhatsappSendSafetyService } from '../evolution/services/whatsapp-send-safety.service.js';
import { WhatsappTemplatesService } from '../evolution/services/whatsapp-templates.service.js';
import { WHATSAPP_TEMPLATE_PURPOSES } from '../evolution/utils/whatsapp-template.util.js';
import { WhatsappTemplateSendService } from '../evolution/services/whatsapp-template-send.service.js';
import { InstagramInstancesService } from '../instagram/services/instagram-instances.service.js';
import { MessengerInstancesService } from '../messenger/services/messenger-instances.service.js';
import { IndiamartConnectionsService } from '../indiamart/indiamart-connections.service.js';
import { MetaAdsDashboardService } from '../meta-ads/meta-ads-dashboard.service.js';
import { MetaCapiService } from '../meta-ads/meta-capi.service.js';
import { MetaCplAlertsService } from '../meta-ads/meta-cpl-alerts.service.js';
import { MetaLeadFormsService } from '../meta-ads/meta-lead-forms.service.js';
import { MetaLeadgenSettingsService } from '../meta-leadgen/meta-leadgen-settings.service.js';
import { MetaLeadgenService } from '../meta-leadgen/meta-leadgen.service.js';
import { MetaCatalogService } from '../meta-ads/meta-catalog.service.js';
import { SocialCompetitorsService } from '../social/growth/social-competitors.service.js';
import { localDayBounds } from '../meta-ads/meta-ads-timezone.util.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { AnalyticsService } from '../analytics/analytics.service.js';
import { MediaService } from '../products/media.service.js';
import { ProductMediaGenerationService } from '../products/product-media-generation.service.js';
import { CategoriesService } from '../products/categories.service.js';
import { WhatsappGroupsService } from '../evolution/services/whatsapp-groups.service.js';
import { VendorsService } from '../vendors/vendors.service.js';
import { VendorCaptureService } from '../vendors/vendor-capture.service.js';
import {
  CaptureVendorsDto,
  CreateVendorOfferingDto,
  UpdateVendorDto,
  UpdateVendorOfferingDto,
  VendorQueryDto,
} from '../vendors/dto/vendor.dto.js';
import { assertVendorsAccess } from '../vendors/vendor-access.util.js';
import {
  PRIMARY_MEDIA_KIND,
  mediaKindKey,
} from '../products/product-media-settings.util.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';
import {
  organizations,
  productMedia,
  whatsappGroups,
} from '../../core/database/schema/index.js';
import { and, eq } from 'drizzle-orm';
import {
  fieldKey,
  listTouched,
  mergeListArg,
  textKey,
} from './mcp-list-merge.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { MCP_COVERAGE_TOOLS } from './mcp-coverage.tools.js';
import {
  type Actor as ConfigActor,
  MemberConfigService,
} from '../organizations/member-config.service.js';
import {
  isAiCaller,
  requireConfirm,
  requirePersonDecision,
  type McpActor,
} from './mcp-tool.util.js';
import { WebMcpSettingsService } from './webmcp-settings.service.js';
import { AiLogInspectService } from '../ai/services/ai-log-inspect.service.js';
import { AiTuneupService } from '../ai-tuneup/ai-tuneup.service.js';
import type { TuneupActor as AiTuneupActor } from '../ai-tuneup/ai-tuneup.types.js';
import {
  AI_TUNEUP_GUIDE,
  AI_TUNEUP_LOG_TOOLS,
  buildAiTuneupPrompt,
} from './ai-orchestration-guide.js';
import {
  isAppLanguage,
  APP_LANGUAGE_LIST,
} from '../../shared/i18n/app-languages.js';

/** Vendor tools: same Vendors page gate as /vendors* (vendor-access.util.ts). */
const VENDOR_PAGE_TOOLS = new Set([
  'list_vendors',
  'get_vendor',
  'get_vendor_review_queue',
  'get_vendor_for_lead',
  'find_suppliers_for_product',
  'reindex_vendor_offerings',
  'match_vendor_supply',
  'update_vendor',
  'add_vendor_offering',
  'update_vendor_offering',
  'delete_vendor_offering',
  'import_vendors',
  'delete_vendor',
]);

const NAMES = new Set(MCP_COVERAGE_TOOLS.map((t) => t.name));
/** Tool → the role permission its app route requires (PermissionsGuard). */
const PERMISSIONS: Record<string, Permission> = {
  // Changing the pipeline is owner / admin / manager, as on the web (lead-stages controller).
  reorder_lead_stages: Permission.MANAGE_WORKFLOWS,
  create_stage_progression_rule: Permission.MANAGE_WORKFLOWS,
  update_stage_progression_rule: Permission.MANAGE_WORKFLOWS,
  disable_stage_progression_rule: Permission.MANAGE_WORKFLOWS,
  list_org_phone_numbers: Permission.MANAGE_SETTINGS,
  get_webmcp_settings: Permission.MANAGE_SETTINGS,
  get_ai_model_settings: Permission.MANAGE_SETTINGS,
  get_transcription_backfill_status: Permission.MANAGE_SETTINGS,
  start_transcription_backfill: Permission.MANAGE_SETTINGS,
  cancel_transcription_backfill: Permission.MANAGE_SETTINGS,
  list_ai_models: Permission.MANAGE_SETTINGS,
  update_ai_model_settings: Permission.MANAGE_SETTINGS,
  update_webmcp_settings: Permission.MANAGE_SETTINGS,
  set_task_brief_language: Permission.MANAGE_SETTINGS,
  set_ops_menu_names: Permission.MANAGE_SETTINGS,
  rewrite_task_briefs: Permission.MANAGE_SETTINGS,
  update_org_phone_numbers: Permission.MANAGE_SETTINGS,
  cleanup_org_phone_numbers: Permission.MANAGE_SETTINGS,
  update_ai_stop_labels: Permission.MANAGE_WORKFLOWS,
  update_paused_reply_ignore_words: Permission.MANAGE_WORKFLOWS,
  create_catalog: Permission.MANAGE_PRODUCTS,
  update_catalog: Permission.MANAGE_PRODUCTS,
  delete_catalog: Permission.MANAGE_PRODUCTS,
  add_catalog_products: Permission.MANAGE_PRODUCTS,
  remove_catalog_product: Permission.MANAGE_PRODUCTS,
  sync_catalog: Permission.MANAGE_PRODUCTS,
  update_member: Permission.MANAGE_SETTINGS,
  get_member_config: Permission.MANAGE_SETTINGS,
  get_member_app_preview: Permission.MANAGE_SETTINGS,
  list_member_templates: Permission.MANAGE_SETTINGS,
  save_member_template: Permission.MANAGE_SETTINGS,
  delete_member_template: Permission.MANAGE_SETTINGS,
  apply_member_template: Permission.MANAGE_SETTINGS,
  reset_member_to_template: Permission.MANAGE_SETTINGS,
  detach_member_template: Permission.MANAGE_SETTINGS,
  change_member_role: Permission.MANAGE_SETTINGS,
  remove_member: Permission.MANAGE_SETTINGS,
  block_member: Permission.MANAGE_SETTINGS,
  unblock_member: Permission.MANAGE_SETTINGS,
  get_escalation_pool_today: Permission.MANAGE_SETTINGS,
  get_task_load: Permission.MANAGE_SETTINGS,
  update_task_load_settings: Permission.MANAGE_SETTINGS,
  suspend_user: Permission.SUSPEND_USERS,
  get_team_activity: Permission.MANAGE_TEAM,
  list_ai_rule_reviews: Permission.MANAGE_WORKFLOWS,
  create_ai_rule_review: Permission.MANAGE_WORKFLOWS,
  run_rule_replay: Permission.MANAGE_WORKFLOWS,
  get_rule_replay: Permission.MANAGE_WORKFLOWS,
  list_rule_replays: Permission.MANAGE_WORKFLOWS,
  run_segment_replay: Permission.MANAGE_WORKFLOWS,
  get_segment_replay: Permission.MANAGE_WORKFLOWS,
  list_segment_replays: Permission.MANAGE_WORKFLOWS,
  backfill_segment_sources: Permission.MANAGE_WORKFLOWS,
  log_ai_mistake: Permission.MANAGE_WORKFLOWS,
  list_ai_mistakes: Permission.MANAGE_WORKFLOWS,
  get_ai_mistake_clusters: Permission.MANAGE_WORKFLOWS,
  update_ai_mistake: Permission.MANAGE_WORKFLOWS,
  list_rule_watches: Permission.MANAGE_WORKFLOWS,
  get_rule_effect: Permission.MANAGE_WORKFLOWS,
  check_rule_watch: Permission.MANAGE_WORKFLOWS,
  approve_ai_rule_review: Permission.MANAGE_WORKFLOWS,
  check_rule_conflicts: Permission.MANAGE_WORKFLOWS,
  rollback_ai_rule_review: Permission.MANAGE_WORKFLOWS,
  list_auto_approved_ai_rule_reviews: Permission.MANAGE_WORKFLOWS,
  reject_ai_rule_review: Permission.MANAGE_WORKFLOWS,
  update_ai_rule_review: Permission.MANAGE_WORKFLOWS,
  delete_ai_rule_review: Permission.MANAGE_WORKFLOWS,
  refine_ai_rule: Permission.MANAGE_WORKFLOWS,
  get_ai_rule: Permission.MANAGE_WORKFLOWS,
  get_ai_spend_cap: Permission.MANAGE_WORKFLOWS,
  get_ai_monitoring: Permission.READ_ANALYTICS,
  get_ai_usage_logs: Permission.MANAGE_WORKFLOWS,
  // AI Tune-up: managers may read the week (MANAGE_WORKFLOWS); acting is owner/admin (OWNER_ADMIN_ONLY).
  get_ai_tuneup: Permission.MANAGE_WORKFLOWS,
  list_ai_tuneup_history: Permission.MANAGE_WORKFLOWS,
  run_ai_tuneup_task: Permission.MANAGE_WORKFLOWS,
  decide_ai_tuneup_task: Permission.MANAGE_WORKFLOWS,
  complete_ai_tuneup_task: Permission.MANAGE_WORKFLOWS,
  skip_ai_tuneup_task: Permission.MANAGE_WORKFLOWS,
  get_ai_tuneup_settings: Permission.MANAGE_WORKFLOWS,
  update_ai_tuneup_settings: Permission.MANAGE_WORKFLOWS,
  inspect_ai_calls: Permission.MANAGE_WORKFLOWS,
  get_ai_decision_trace: Permission.MANAGE_WORKFLOWS,
  get_ai_harness_stats: Permission.MANAGE_WORKFLOWS,
  list_ai_reply_samples: Permission.MANAGE_WORKFLOWS,
  counter_approval_request: Permission.MANAGE_WORKFLOWS,
  update_testimonial: Permission.MANAGE_WORKFLOWS,
  update_case_study: Permission.MANAGE_WORKFLOWS,
  update_battlecard: Permission.MANAGE_WORKFLOWS,
  generate_business_rule: Permission.MANAGE_WORKFLOWS,
  seed_custom_intents: Permission.MANAGE_WORKFLOWS,
  test_custom_intent: Permission.MANAGE_WORKFLOWS,
  export_ops_form_csv: Permission.VIEW_OPERATIONS,
  set_product_cover_image: Permission.MANAGE_PRODUCTS,
  update_group_actions: Permission.MANAGE_SETTINGS,
  remove_product_media: Permission.MANAGE_PRODUCTS,
  upload_product_media: Permission.MANAGE_PRODUCTS,
  update_product_media: Permission.MANAGE_PRODUCTS,
  get_product_needs_counts: Permission.MANAGE_PRODUCTS,
  restore_product: Permission.MANAGE_PRODUCTS,
  get_product_history: Permission.MANAGE_PRODUCTS,
  // AI photos cost money: owner / admin only.
  generate_product_media: Permission.MANAGE_SETTINGS,
  cancel_product_media_generation: Permission.MANAGE_SETTINGS,
  get_product_media_generation_status: Permission.MANAGE_PRODUCTS,
  update_product_media_settings: Permission.MANAGE_SETTINGS,
  get_product_media_settings: Permission.READ_PRODUCTS,
  list_product_media: Permission.READ_PRODUCTS,
  list_products_missing_media: Permission.READ_PRODUCTS,
  list_marketing_materials: Permission.READ_PRODUCTS,
  upload_marketing_material: Permission.MANAGE_MARKETING,
  update_marketing_material: Permission.MANAGE_MARKETING,
  delete_marketing_material: Permission.MANAGE_MARKETING,
  send_marketing_material: Permission.WRITE_INBOX,
  restore_ops_form_submission: Permission.MANAGE_OPERATIONS,
};
/** Tools only an owner or admin may run (super-admin "View tenant" counts as owner). */
const OWNER_ADMIN_ONLY: Record<string, string> = {
  run_ai_tuneup_task: 'Only an owner or admin can run the AI Tune-up',
  decide_ai_tuneup_task: 'Only an owner or admin can run the AI Tune-up',
  complete_ai_tuneup_task: 'Only an owner or admin can run the AI Tune-up',
  skip_ai_tuneup_task: 'Only an owner or admin can run the AI Tune-up',
  get_ai_tuneup_settings:
    'Only an owner or admin can change AI Tune-up settings',
  update_ai_tuneup_settings:
    'Only an owner or admin can change AI Tune-up settings',
  inspect_ai_calls: 'Only an owner or admin can inspect AI logs',
  get_ai_decision_trace: 'Only an owner or admin can inspect AI logs',
  get_ai_harness_stats: 'Only an owner or admin can inspect AI logs',
  list_ai_reply_samples: 'Only an owner or admin can inspect AI logs',
};
const TUNEUP_SETTINGS_FIELDS = [
  'enabled',
  'weekday',
  'hour',
  'recipients',
  'whatsapp',
  'notifierInstanceId',
  'reminder',
  'anchorWeekStart',
];
const RULE_FIELDS = [
  'ruleName',
  'triggerCondition',
  'triggerValue',
  'delayHours',
  'messageTemplate',
  'aiAssisted',
  'isActive',
  'priority',
];
const CAMPAIGN_FIELDS = [
  'name',
  'isActive',
  'priority',
  'leadQuery',
  'filterSpec',
  'productSource',
  'productIds',
  'categoryId',
  'maxFollowupsPerLead',
  'gapMinutes',
  'channel',
  'emailTemplateId',
];

/** A tool argument as text: strings and numbers as they are, anything else empty (never "[object Object]"). */
const textOf = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : '';

@Injectable()
export class McpCoverageExecutor {
  constructor(
    private readonly catalogs: CatalogsService,
    private readonly products: ProductsService,
    private readonly catalogSync: CatalogSyncService,
    private readonly leads: LeadsService,
    private readonly enquiries: LeadEnquiriesService,
    private readonly stages: LeadStagesService,
    private readonly progression: StageProgressionService,
    private readonly leadFilter: LeadFilterService,
    private readonly filterPresets: LeadFilterPresetsService,
    private readonly fieldInsights: LeadFieldInsightsService,
    private readonly followups: FollowupsService,
    private readonly buckets: FollowupBucketService,
    private readonly campaigns: FollowupCampaignsService,
    private readonly monitor: FollowupsMonitorService,
    private readonly inbox: InboxService,
    private readonly tasks: EscalationTaskService,
    private readonly database: DatabaseService,
    private readonly organizations: OrganizationsService,
    private readonly memberConfig: MemberConfigService,
    private readonly escalationRouting: EscalationRoutingService,
    private readonly team: TeamService,
    private readonly workTargets: WorkTargetsService,
    private readonly agentReports: AgentReportsService,
    private readonly reportDetails: AgentReportsDetailsService,
    private readonly callReport: CallReportService,
    private readonly aiRules: AiRulesService,
    private readonly aiMistakes: AiMistakesService,
    private readonly ruleReplays: RuleReplayService,
    private readonly ruleWatches: RuleWatchService,
    private readonly ruleAutoHeal: RuleAutoHealService,
    private readonly aiCore: AiCoreService,
    private readonly broadcasts: BroadcastsService,
    private readonly approvals: ApprovalsService,
    private readonly escalations: EscalationsService,
    private readonly knowledge: KnowledgeSourcesService,
    private readonly nurtureVocab: NurtureVocabService,
    private readonly nurtureChannel: NurtureChannelSettingsService,
    private readonly nurturePlaybooks: NurturePlaybookService,
    private readonly criteriaSuggest: SegmentCriteriaSuggestService,
    private readonly segmentReplays: SegmentReplayService,
    private readonly segmentSourceBackfill: SegmentSourceBackfillService,
    private readonly businessRules: BusinessRulesService,
    private readonly ruleGeneration: BusinessRulesGenerationService,
    @Inject(forwardRef(() => ObjectionIntelligenceEngine))
    private readonly objectionEngine: ObjectionIntelligenceEngine,
    private readonly whatsapp: WhatsappInstancesService,
    @Inject(forwardRef(() => MetaCloudHealthService))
    private readonly metaHealth: MetaCloudHealthService,
    private readonly whatsappBalance: WhatsappBalanceService,
    private readonly whatsappSendSafety: WhatsappSendSafetyService,
    @Inject(forwardRef(() => WhatsappTemplatesService))
    private readonly whatsappTemplates: WhatsappTemplatesService,
    @Inject(forwardRef(() => WhatsappTemplateSendService))
    private readonly whatsappTemplateSend: WhatsappTemplateSendService,
    private readonly instagram: InstagramInstancesService,
    private readonly messenger: MessengerInstancesService,
    private readonly indiamart: IndiamartConnectionsService,
    private readonly metaDashboard: MetaAdsDashboardService,
    private readonly metaCapi: MetaCapiService,
    private readonly metaCpl: MetaCplAlertsService,
    private readonly metaLeadForms: MetaLeadFormsService,
    private readonly metaLeadgenSettings: MetaLeadgenSettingsService,
    private readonly metaLeadgen: MetaLeadgenService,
    private readonly metaCatalog: MetaCatalogService,
    @Inject(forwardRef(() => SocialCompetitorsService))
    private readonly competitors: SocialCompetitorsService,
    private readonly opsForms: OpsFormsService,
    private readonly analytics: AnalyticsService,
    private readonly media: MediaService,
    private readonly generation: ProductMediaGenerationService,
    private readonly categories: CategoriesService,
    private readonly whatsappGroups: WhatsappGroupsService,
    private readonly marketing: MarketingMaterialsService,
    private readonly vendors: VendorsService,
    private readonly vendorCapture: VendorCaptureService,
    private readonly orgPhoneNumbers: OrgPhoneNumbersService,
    private readonly taskBriefs: TaskAgentBriefService,
    private readonly webMcp: WebMcpSettingsService,
    private readonly transcriptionBackfill: TranscriptionBackfillService,
    private readonly stt: SttProvidersService,
    private readonly leadAiState: LeadAiStateService,
    private readonly storage: StorageService,
    private readonly aiLogs: AiLogInspectService,
    private readonly tuneup: AiTuneupService,
    /** Audit R8 task load (daily cap / overflow). */
    @Optional() private readonly taskLoad?: TaskLoadService,
  ) {}

  /** Owner / admin (or super admin viewing a tenant) — the Tune-up and AI log tools. */
  private requireOwnerAdmin(actor: McpActor, message: string) {
    if (
      actor.role === 'owner' ||
      actor.role === 'admin' ||
      actor.role === 'super_admin'
    )
      return;
    throw new ForbiddenException(message);
  }

  private tuneupActor(actor: McpActor): AiTuneupActor {
    return {
      userId: actor.userId,
      role: actor.role,
      via: 'mcp',
      apiKeyId: actor.apiKeyId,
    };
  }

  /** Attaches the guide, the copy prompt and the per-task log tools when the service left them out. */
  private async decorateTuneup(
    org: string,
    payload: Record<string, any>,
  ): Promise<Record<string, unknown>> {
    const weekNo = Number(payload.weekNo) || 1;
    const weekLabel = String(payload.weekLabel || '');
    let prompt =
      typeof payload.prompt === 'string' && payload.prompt
        ? payload.prompt
        : null;
    if (!prompt) {
      // Same text the web page copies (GET /ai/tuneup/prompt).
      const built = await this.tuneup.prompt(org).catch(() => null);
      prompt =
        built?.prompt ||
        buildAiTuneupPrompt('this organization', weekNo, weekLabel);
    }
    const tasks = Array.isArray(payload.tasks)
      ? payload.tasks.map((t: Record<string, unknown>) => ({
          ...t,
          logTools: AI_TUNEUP_LOG_TOOLS[String(t.key)] ?? [],
        }))
      : payload.tasks;
    return {
      ...payload,
      tasks,
      guide: payload.guide || AI_TUNEUP_GUIDE,
      prompt,
      logToolsByTask: AI_TUNEUP_LOG_TOOLS,
    };
  }

  /**
   * Same permission the app route requires (PermissionsGuard): owner always; others need it from
   * their role or from a per-member grant (product / marketing uploads).
   */
  requirePermission(actor: McpActor, permission: Permission) {
    if (actor.role === 'owner') return;
    if (
      !hasEffectivePermission(actor.role, actor.grantedPermissions, permission)
    ) {
      throw new ForbiddenException(
        `Your role (${actor.role}) cannot do this in Leadhood either`,
      );
    }
  }

  /**
   * Report scope, like the app's report pages: an agent sees only themselves; a manager only their
   * team; owner/admin everyone.
   */
  async reportScope(
    actor: McpActor,
    agentId?: string,
  ): Promise<{ agentId?: string; allowedUserIds?: string[] }> {
    if (isAgent(actor.role)) {
      if (agentId && agentId !== actor.userId) {
        throw new ForbiddenException('Agents may only view their own reports');
      }
      return { agentId: actor.userId };
    }
    const teamScope = await resolveTeamDataScope(
      this.database.db,
      actor.organizationId,
      {
        userId: actor.userId,
        role: actor.role,
      },
    );
    if (teamScope.unrestricted) return { agentId };
    if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
      throw new ForbiddenException('You may only view reports for your team');
    }
    return agentId
      ? { agentId }
      : { allowedUserIds: teamScope.assignedUserIds };
  }

  private dates(args: Record<string, unknown>): {
    fromDate: Date;
    toDate: Date;
  } {
    const fromDate = new Date(textOf(args.from));
    const toDate = new Date(textOf(args.to));
    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
      throw new BadRequestException('from and to must be ISO dates');
    }
    if (fromDate > toDate)
      throw new BadRequestException('"from" must be before "to"');
    if ((toDate.getTime() - fromDate.getTime()) / 86400000 > 90) {
      throw new BadRequestException('Date range cannot exceed 90 days');
    }
    return { fromDate, toDate };
  }

  /** Same rule as the follow-ups page: agents cannot manage rules / campaigns. */
  private notAgent(actor: McpActor) {
    if (isAgent(actor.role))
      throw new ForbiddenException('Agents cannot manage follow-up rules');
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private str(args: Record<string, unknown>, key: string): string | undefined {
    const v = args[key];
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  }

  private num(args: Record<string, unknown>, key: string): number | undefined {
    const v = args[key];
    const n =
      typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : undefined;
  }

  private configActor(actor: McpActor): ConfigActor {
    return {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
      isSuperAdmin: false,
    };
  }

  private pick(
    args: Record<string, unknown>,
    keys: string[],
  ): Record<string, any> {
    const out: Record<string, any> = {};
    for (const k of keys) if (args[k] !== undefined) out[k] = args[k];
    return out;
  }

  async dispatch(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const org = actor.organizationId;
    const who = { userId: actor.userId, role: actor.role };
    if (
      [
        'get_broadcast',
        'preview_broadcast',
        'generate_broadcast_variants',
        'resume_broadcast',
        'retry_broadcast_failed',
        'list_broadcast_instances',
      ].includes(name) &&
      isAgent(actor.role)
    )
      throw new ForbiddenException('Agents cannot manage broadcasts');
    const needs = PERMISSIONS[name];
    if (needs) this.requirePermission(actor, needs);
    if (OWNER_ADMIN_ONLY[name])
      this.requireOwnerAdmin(actor, OWNER_ADMIN_ONLY[name]);
    if (VENDOR_PAGE_TOOLS.has(name)) {
      this.requirePermission(actor, Permission.MANAGE_LEADS);
      await assertVendorsAccess(this.database, org, {
        userId: actor.userId,
        role: actor.role,
        isSuperAdmin: actor.role === 'super_admin',
      });
    }
    switch (name) {
      // ── AI Tune-up (same AiTuneupService methods as the /ai/tuneup controller) ──
      case 'get_ai_tuneup': {
        const week = this.num(args, 'week');
        const payload = await this.tuneup.getCurrent(
          org,
          this.tuneupActor(actor),
          {
            refresh: args.refresh === true,
            ...(week ? { week } : {}),
          },
        );
        return this.decorateTuneup(org, payload);
      }
      case 'run_ai_tuneup_task': {
        const key = this.str(args, 'taskKey');
        if (!key) throw new BadRequestException('taskKey is required');
        const out = await this.tuneup.refreshTask(
          org,
          key,
          this.tuneupActor(actor),
        );
        return { ...out, logTools: AI_TUNEUP_LOG_TOOLS[key] ?? [] };
      }
      case 'decide_ai_tuneup_task': {
        const key = this.str(args, 'taskKey');
        const choiceKey = this.str(args, 'choiceKey');
        if (!key || !choiceKey)
          throw new BadRequestException('taskKey and choiceKey are required');
        const items = Array.isArray(args.items)
          ? (args.items as unknown[])
              .filter(
                (i): i is Record<string, unknown> =>
                  !!i && typeof i === 'object',
              )
              .map((i) => ({
                id: textOf(i.id),
                choiceKey: textOf(i.choiceKey),
              }))
              .filter((i) => i.id && i.choiceKey)
          : undefined;
        return this.tuneup.decide(
          org,
          key,
          { choiceKey, note: this.str(args, 'note'), items },
          this.tuneupActor(actor),
        );
      }
      case 'complete_ai_tuneup_task': {
        const key = this.str(args, 'taskKey');
        const summary = this.str(args, 'summary');
        if (!key || !summary)
          throw new BadRequestException('taskKey and summary are required');
        return this.tuneup.complete(
          org,
          key,
          { summary },
          this.tuneupActor(actor),
        );
      }
      case 'skip_ai_tuneup_task': {
        const key = this.str(args, 'taskKey');
        const reason = this.str(args, 'reason');
        if (!key || !reason)
          throw new BadRequestException('taskKey and reason are required');
        return this.tuneup.skip(org, key, reason, this.tuneupActor(actor));
      }
      case 'list_ai_tuneup_history':
        return this.tuneup.history(
          org,
          Math.min(Math.max(this.num(args, 'weeks') || 8, 1), 26),
        );
      case 'get_ai_tuneup_settings':
        return this.tuneup.getSettings(org);
      case 'update_ai_tuneup_settings': {
        const patch = this.pick(args, TUNEUP_SETTINGS_FIELDS);
        if (!Object.keys(patch).length)
          throw new BadRequestException(
            `Nothing to change: pass one of ${TUNEUP_SETTINGS_FIELDS.join(', ')}`,
          );
        return this.tuneup.updateSettings(org, this.tuneupActor(actor), patch);
      }
      // ── AI log inspection (read-only, owner/admin, phone-masked, small) ──
      case 'inspect_ai_calls':
        return this.aiLogs.inspectCalls(org, {
          sinceHours: this.num(args, 'sinceHours'),
          operationType: this.str(args, 'operationType'),
          model: this.str(args, 'model'),
          conversationId: this.str(args, 'conversationId'),
          leadId: this.str(args, 'leadId'),
          limit: this.num(args, 'limit'),
        });
      case 'get_ai_decision_trace':
        return this.aiLogs.decisionTrace(org, {
          messageId: this.str(args, 'messageId'),
          conversationId: this.str(args, 'conversationId'),
        });
      case 'get_ai_harness_stats':
        return this.aiLogs.harnessStats(org, {
          weeksBack: this.num(args, 'weeksBack'),
        });
      case 'list_ai_reply_samples':
        return this.aiLogs.replySamples(org, {
          sinceDays: this.num(args, 'sinceDays'),
          intent: this.str(args, 'intent'),
          language: this.str(args, 'language'),
          validateOutcome: this.str(args, 'validateOutcome'),
          onlyUnlabelled: args.onlyUnlabelled === true,
          conversationId: this.str(args, 'conversationId'),
          categories: Array.isArray(args.categories)
            ? (args.categories as unknown[]).map(String)
            : typeof args.category === 'string' && args.category.trim()
              ? [args.category]
              : undefined,
          noCategory: args.noCategory === true,
          customerTypes: Array.isArray(args.customerTypes)
            ? (args.customerTypes as unknown[]).map(String)
            : typeof args.customerType === 'string' && args.customerType.trim()
              ? [args.customerType]
              : undefined,
          noCustomerType: args.noCustomerType === true,
          limit: this.num(args, 'limit'),
        });
      // Vendors / suppliers (collect-mode customer types) — same MANAGE_LEADS permission as the page
      case 'list_vendors': {
        const q = await validateMcpDto(
          VendorQueryDto,
          this.pick(args, [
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
            'sort',
            'cursor',
            'withTotal',
            'page',
            'limit',
          ]),
        );
        return this.vendors.list(org, q);
      }
      case 'get_vendor':
        return this.vendors.get(org, this.str(args, 'vendorId')!, {
          includeChat: args.includeChat === true,
        });
      case 'get_vendor_review_queue':
        return this.vendors.reviewQueue(
          org,
          this.pick(args, ['filter', 'includeChat', 'page', 'limit']) as any,
        );
      case 'get_vendor_for_lead':
        return this.vendors.getForLead(org, this.str(args, 'leadId')!);
      case 'find_suppliers_for_product':
        return this.vendors.findSuppliersForProduct(
          org,
          this.str(args, 'name') || '',
          {
            includeDrafts: args.includeDrafts !== false,
            limit: typeof args.limit === 'number' ? args.limit : undefined,
          },
        );
      case 'reindex_vendor_offerings':
        return this.vendors.reindexOfferings(org, {
          force: args.force === true,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'match_vendor_supply':
        return this.vendors.matchDemand(
          org,
          Array.isArray(args.names)
            ? (args.names as unknown[]).map(String)
            : [],
        );
      case 'update_vendor': {
        const dto = await validateMcpDto(
          UpdateVendorDto,
          this.pick(args, [
            'company',
            'contactName',
            'city',
            'state',
            'country',
            'phone',
            'website',
            'vendorKind',
            'notes',
            'verified',
            'aiSummary',
            'status',
            'catalogueStatus',
          ]),
        );
        return this.vendors.updateProfile(
          org,
          this.str(args, 'vendorId')!,
          dto,
          actor.userId ?? null,
          actor.role,
        );
      }
      case 'add_vendor_offering': {
        const dto = await validateMcpDto(
          CreateVendorOfferingDto,
          this.pick(args, [
            'rawName',
            'grade',
            'sizes',
            'thickness',
            'quantity',
            'rate',
            'rateUnit',
            'currency',
            'notes',
            'quotedAt',
            'categoryId',
          ]),
        );
        return this.vendors.addOffering(
          org,
          this.str(args, 'vendorId')!,
          dto,
          actor.userId ?? null,
        );
      }
      case 'update_vendor_offering': {
        const dto = await validateMcpDto(
          UpdateVendorOfferingDto,
          this.pick(args, [
            'rawName',
            'grade',
            'sizes',
            'thickness',
            'quantity',
            'rate',
            'rateUnit',
            'currency',
            'notes',
            'status',
            'quotedAt',
            'categoryId',
          ]),
        );
        return this.vendors.updateOffering(
          org,
          this.str(args, 'offeringId')!,
          dto,
          actor.userId ?? null,
        );
      }
      case 'delete_vendor_offering':
        return this.vendors.deleteOffering(org, this.str(args, 'offeringId')!);
      case 'import_vendors': {
        const dto = await validateMcpDto(CaptureVendorsDto, args);
        return this.vendorCapture.capture(
          org,
          { userId: actor.userId, role: actor.role },
          dto,
        );
      }
      case 'delete_vendor':
        return this.vendors.removeVendor(
          org,
          this.str(args, 'vendorId')!,
          {
            leadCustomerTypeId: this.str(args, 'leadCustomerTypeId'),
            clearLeadCustomerType: args.clearLeadCustomerType === true,
          },
          actor.userId ?? null,
        );
      // Catalogs
      case 'create_catalog':
        return this.catalogs.create(org, {
          name: this.str(args, 'name')!,
          ...this.pick(args, [
            'description',
            'isPublic',
            'categoryId',
            'productIds',
          ]),
        });
      case 'update_catalog':
        return this.catalogs.update(
          org,
          this.str(args, 'catalogId')!,
          this.pick(args, [
            'name',
            'description',
            'isPublic',
            'isActive',
          ]) as any,
        );
      case 'delete_catalog':
        requireConfirm(args, 'delete_catalog');
        return this.catalogs.remove(org, this.str(args, 'catalogId')!);
      case 'add_catalog_products': {
        const catalogId = this.str(args, 'catalogId')!;
        const out: Record<string, unknown> = {};
        const ids = Array.isArray(args.productIds)
          ? (args.productIds as string[])
          : [];
        if (ids.length) {
          out.added = await this.catalogs.addProducts(
            org,
            catalogId,
            ids.map((productId) => ({ productId })),
          );
        }
        const categoryId = this.str(args, 'categoryId');
        if (categoryId)
          out.fromCategory = await this.catalogs.addProductsFromCategory(
            org,
            catalogId,
            categoryId,
          );
        return out;
      }
      case 'remove_catalog_product':
        return this.catalogs.removeProduct(
          org,
          this.str(args, 'catalogId')!,
          this.str(args, 'productId')!,
        );
      case 'get_catalog_sync_status':
        return this.products.getCatalogSyncStatus(org);
      case 'sync_catalog':
        return this.catalogSync.enqueueOrgSync(org, true);

      // Leads
      case 'import_leads': {
        const dto = await validateMcpDto(ImportLeadsDto, args);
        validateImportExtraFields(dto.rows);
        if (
          dto.defaultCountryCode !== undefined &&
          !/^[0-9]{1,5}$/.test(dto.defaultCountryCode)
        )
          throw new BadRequestException(
            'defaultCountryCode must contain 1–5 digits',
          );
        return this.leads.importLeads(org, actor.userId, dto, who);
      }
      case 'upload_product_media': {
        const labels = {
          kind: this.str(args, 'kind'),
          tags: args.tags,
          caption: this.str(args, 'caption'),
          aiGenerated: args.aiGenerated === true,
        };
        const fileUrl = this.str(args, 'fileUrl');
        const productId = this.str(args, 'productId')!;
        let media;
        if (fileUrl) {
          media = await this.media.uploadProductMediaFromUrl(
            org,
            productId,
            fileUrl,
            {
              ...labels,
              fileName: this.str(args, 'fileName'),
              mimeType: this.str(args, 'mimeType'),
            },
          );
        } else {
          if (
            !this.str(args, 'fileData') ||
            !this.str(args, 'fileName') ||
            !this.str(args, 'mimeType')
          ) {
            throw new BadRequestException(
              'Give fileUrl, or fileName + mimeType + fileData',
            );
          }
          media = await this.media.uploadProductMedia(
            org,
            productId,
            this.str(args, 'fileName')!,
            this.str(args, 'mimeType')!,
            this.str(args, 'fileData')!,
            labels,
          );
        }
        await this.products.recordChange(
          org,
          productId,
          { userId: actor.userId, via: 'mcp' as const },
          'photo_added',
          { kind: media.kind, fileName: media.fileName },
        );
        return media;
      }
      case 'get_product_media_settings':
        return {
          ...(await this.media.getMediaSettings(org)),
          builtInKind: {
            key: PRIMARY_MEDIA_KIND,
            label: 'Product photos',
            description:
              'The product itself. The first one is the cover; these drive photo search.',
          },
        };
      case 'update_product_media_settings': {
        const patch: Record<string, unknown> = this.pick(args, [
          'aiGeneratedDisclosure',
          'aiGeneratedLabel',
          'maxPhotosPerReply',
        ]);
        // kinds merge into the saved photo types by key (mcp-list-merge.util.ts); listRemove / listReplace for the rest.
        if (listTouched(args, 'kinds')) {
          const savedKinds = (await this.media.getMediaSettings(org))
            .kinds as unknown as Array<Record<string, unknown>>;
          patch.kinds = mergeListArg(args, 'kinds', savedKinds, (k) =>
            mediaKindKey(k?.key || k?.label),
          );
        }
        if (typeof args.generationStyle === 'string')
          patch.generationStyle = args.generationStyle;
        if (args.watermark && typeof args.watermark === 'object')
          patch.watermark = args.watermark;
        if (Object.keys(patch).length === 0)
          throw new BadRequestException('Nothing to change');
        const saved = (await this.organizations.updateSettings(org, {
          productMedia: patch,
        })) as any;
        return saved?.productMedia ?? this.media.getMediaSettings(org);
      }
      case 'list_product_media':
        return this.media.listProductMedia(
          org,
          this.str(args, 'productId')!,
          this.str(args, 'kind'),
        );
      case 'list_products_missing_media':
        return this.media.listProductsMissingMedia(org, {
          kind: this.str(args, 'kind'),
          tag: this.str(args, 'tag'),
          categoryId: this.str(args, 'categoryId'),
          minCount: this.num(args, 'minCount'),
          includeInactive: args.includeInactive === true,
          limit: this.num(args, 'limit'),
          offset: this.num(args, 'offset'),
        });
      case 'get_product_needs_counts':
        return this.products.getNeedsCounts(org);
      case 'restore_product':
        return this.products.restore(org, this.str(args, 'productId')!, {
          userId: actor.userId,
          via: 'mcp',
        });
      case 'get_product_history':
        return this.products.getHistory(
          org,
          this.str(args, 'productId')!,
          this.num(args, 'limit') ?? 50,
        );
      case 'generate_product_media':
        return this.generation.start(
          org,
          { userId: actor.userId, source: 'mcp' },
          {
            plan: Array.isArray(args.plan) ? args.plan : [],
            productIds: Array.isArray(args.productIds)
              ? (args.productIds as string[])
              : undefined,
            onlyMissing: args.onlyMissing === true,
            categoryId: this.str(args, 'categoryId'),
            categoryIds: Array.isArray(args.categoryIds)
              ? (args.categoryIds as unknown[]).map(String)
              : undefined,
            limit: this.num(args, 'limit'),
            instructions: this.str(args, 'instructions'),
            watermark:
              args.watermark === undefined
                ? (await this.media.getMediaSettings(org)).watermark.enabled
                : args.watermark === true ||
                    (!!args.watermark && typeof args.watermark === 'object')
                  ? args.watermark
                  : false,
          },
          args.dryRun === true,
        );
      case 'get_product_media_generation_status': {
        const runId = this.str(args, 'runId');
        return runId
          ? this.generation.getRun(org, runId)
          : {
              runs: await this.generation.listRuns(
                org,
                this.num(args, 'limit') ?? 10,
              ),
            };
      }
      case 'cancel_product_media_generation':
        return this.generation.cancel(org, this.str(args, 'runId')!);
      case 'update_product_media': {
        const mediaId = this.str(args, 'mediaId')!;
        // Tags merge into the photo's saved tags (sending one tag never drops the others).
        let tags: unknown[] | undefined;
        if (listTouched(args, 'tags')) {
          const [row] = await this.database.db
            .select({ tags: productMedia.tags })
            .from(productMedia)
            .where(
              and(
                eq(productMedia.organizationId, org),
                eq(productMedia.id, mediaId),
              ),
            )
            .limit(1);
          tags = mergeListArg(
            args,
            'tags',
            Array.isArray(row?.tags) ? (row.tags as unknown[]) : [],
            textKey,
          );
        }
        const media = await this.media.updateProductMedia(org, mediaId, {
          ...(args.kind !== undefined ? { kind: this.str(args, 'kind') } : {}),
          ...(tags !== undefined ? { tags } : {}),
          ...(args.caption !== undefined
            ? { caption: this.str(args, 'caption') ?? null }
            : {}),
          ...(typeof args.aiGenerated === 'boolean'
            ? { aiGenerated: args.aiGenerated }
            : {}),
          ...(this.num(args, 'position') !== undefined
            ? { position: this.num(args, 'position') }
            : {}),
        });
        await this.products.recordChange(
          org,
          media.productId,
          { userId: actor.userId, via: 'mcp' as const },
          'photo_changed',
          { kind: media.kind, tags: media.tags, caption: media.caption },
        );
        return media;
      }
      case 'list_marketing_materials':
        return this.marketing.list(org);
      case 'upload_marketing_material':
        return this.marketing.create(
          org,
          actor.userId ?? null,
          this.pick(args, [
            'name',
            'description',
            'tags',
            'isActive',
            'fileName',
            'mimeType',
            'fileData',
            'fileUrl',
          ]) as any,
        );
      case 'update_marketing_material': {
        const materialId = this.str(args, 'materialId')!;
        const input = this.pick(args, ['name', 'description', 'isActive']);
        // Tags merge into the saved tags (sending one tag never drops the others).
        if (listTouched(args, 'tags')) {
          input.tags = mergeListArg(
            args,
            'tags',
            (await this.marketing.get(org, materialId)).tags || [],
            textKey,
          );
        }
        return this.marketing.update(org, materialId, input as any);
      }
      case 'send_marketing_material':
        return this.marketing.sendToConversation(
          org,
          { userId: actor.userId, role: actor.role },
          this.str(args, 'materialId')!,
          {
            conversationId: this.str(args, 'conversationId')!,
            message: this.str(args, 'message'),
          },
          { client: 'unknown' },
        );
      case 'delete_marketing_material':
        requireConfirm(args, 'delete_marketing_material');
        return this.marketing.remove(org, this.str(args, 'materialId')!);
      case 'list_broadcast_instances':
        if (isAgent(actor.role))
          throw new ForbiddenException('Agents cannot manage broadcasts');
        if (this.str(args, 'provider') === 'doubletick')
          return this.broadcasts.listDoubletickInstances(org);
        return this.broadcasts.listEvolutionInstances(org);
      case 'list_doubletick_templates':
        return this.whatsapp.getTemplatesForInstance(
          org,
          this.str(args, 'instanceId')!,
        );
      case 'list_meta_templates':
        return this.whatsapp.listMetaTemplates(
          org,
          this.str(args, 'instanceId')!,
        );
      case 'create_meta_template': {
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp templates',
          );
        const strList = (key: string) => {
          const v = args[key];
          if (v === undefined) return undefined;
          if (!Array.isArray(v) || v.some((x) => typeof x !== 'string'))
            throw new BadRequestException(`${key} must be a list of strings`);
          return v as string[];
        };
        const category = this.str(args, 'category');
        if (
          !category ||
          !['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(category)
        )
          throw new BadRequestException(
            'category must be MARKETING, UTILITY or AUTHENTICATION',
          );
        return this.whatsapp.createMetaTemplate(
          org,
          this.str(args, 'instanceId')!,
          {
            name: this.str(args, 'name')!,
            language: this.str(args, 'language')!,
            category: category as 'MARKETING' | 'UTILITY' | 'AUTHENTICATION',
            bodyText: this.str(args, 'bodyText')!,
            bodyExamples: strList('bodyExamples'),
            headerText: this.str(args, 'headerText'),
            footerText: this.str(args, 'footerText'),
            quickReplies: strList('quickReplies'),
          },
        );
      }
      case 'delete_meta_template':
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp templates',
          );
        requireConfirm(args, 'delete_meta_template');
        return this.whatsapp.deleteMetaTemplate(
          org,
          this.str(args, 'instanceId')!,
          this.str(args, 'name')!,
        );
      case 'get_whatsapp_template_options': {
        const fallback = await this.whatsappTemplates.getProductFallback(org);
        return {
          purposes: WHATSAPP_TEMPLATE_PURPOSES,
          variableSources: await this.whatsappTemplates.variableSourcesFor(org),
          productFallback: fallback.productFallback,
          productFallbackCustom: fallback.custom,
          productFallbackSource: fallback.source,
          instances: await this.whatsappTemplates.listTemplateInstances(org),
        };
      }
      case 'set_template_product_fallback':
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp templates',
          );
        return this.whatsappTemplates.setProductFallback(
          org,
          this.str(args, 'productFallback') || null,
        );
      case 'list_whatsapp_templates':
        return {
          templates: await this.whatsappTemplates.list(org, {
            instanceId: this.str(args, 'instanceId'),
            status: this.str(args, 'status'),
            purpose: this.str(args, 'purpose'),
          }),
        };
      case 'sync_whatsapp_templates':
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp templates',
          );
        return this.whatsappTemplates.sync(org, this.str(args, 'instanceId')!);
      case 'create_whatsapp_template':
      case 'edit_whatsapp_template': {
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp templates',
          );
        const objArg = (key: string) => {
          const v = args[key];
          if (v === undefined || v === null) return undefined;
          if (typeof v !== 'object' || Array.isArray(v))
            throw new BadRequestException(`${key} must be an object`);
          return v as Record<string, string>;
        };
        const buttons = args.buttons;
        if (buttons !== undefined && !Array.isArray(buttons))
          throw new BadRequestException('buttons must be a list');
        const category = this.str(args, 'category');
        if (category !== 'UTILITY' && category !== 'MARKETING')
          throw new BadRequestException(
            'category must be UTILITY or MARKETING',
          );
        const content = {
          category: category as 'UTILITY' | 'MARKETING',
          bodyText: this.str(args, 'bodyText')!,
          bodyExamples: objArg('bodyExamples'),
          headerFormat: this.str(args, 'headerFormat') as any,
          headerText: this.str(args, 'headerText'),
          headerMediaUrl: this.str(args, 'headerMediaUrl'),
          footerText: this.str(args, 'footerText'),
          buttons: buttons as any,
          ...(args.allowCategoryUpdate !== undefined
            ? { allowCategoryUpdate: !!args.allowCategoryUpdate }
            : {}),
          ...(args.purpose !== undefined
            ? { purpose: this.str(args, 'purpose') || null }
            : {}),
          ...(args.variableMap !== undefined
            ? { variableMap: objArg('variableMap') }
            : {}),
          ...(args.autoFollowup !== undefined
            ? { autoFollowup: !!args.autoFollowup }
            : {}),
        };
        if (name === 'edit_whatsapp_template') {
          return this.whatsappTemplates.edit(
            org,
            this.str(args, 'templateId')!,
            content,
          );
        }
        return this.whatsappTemplates.create(
          org,
          actor.userId || null,
          this.str(args, 'instanceId')!,
          {
            ...content,
            name: this.str(args, 'name')!,
            language: this.str(args, 'language') || 'en',
          },
        );
      }
      case 'update_whatsapp_template_settings': {
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp templates',
          );
        const map = args.variableMap;
        if (
          map !== undefined &&
          (typeof map !== 'object' || map === null || Array.isArray(map))
        )
          throw new BadRequestException('variableMap must be an object');
        return this.whatsappTemplates.updateSettings(
          org,
          this.str(args, 'templateId')!,
          {
            ...(args.purpose !== undefined
              ? { purpose: this.str(args, 'purpose') || null }
              : {}),
            ...(map !== undefined
              ? { variableMap: map as Record<string, string> }
              : {}),
            ...(args.autoFollowup !== undefined
              ? { autoFollowup: !!args.autoFollowup }
              : {}),
            ...(args.headerMediaUrl !== undefined
              ? { headerMediaUrl: this.str(args, 'headerMediaUrl') || null }
              : {}),
          },
        );
      }
      case 'delete_whatsapp_template':
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp templates',
          );
        requireConfirm(args, 'delete_whatsapp_template');
        return this.whatsappTemplates.remove(
          org,
          this.str(args, 'templateId')!,
        );
      case 'send_whatsapp_template': {
        const values = args.values;
        if (
          values !== undefined &&
          (typeof values !== 'object' ||
            values === null ||
            Array.isArray(values))
        )
          throw new BadRequestException('values must be an object');
        const result = await this.whatsappTemplateSend.send({
          organizationId: org,
          userId: actor.userId,
          conversationId: this.str(args, 'conversationId')!,
          templateId: this.str(args, 'templateId')!,
          values: values as Record<string, string> | undefined,
          scope: { userId: actor.userId, role: actor.role },
        });
        return {
          sent: true,
          templateName: result.templateName,
          text: result.text,
          fallbacks: result.fallbacks,
          messageId: (result.message as any)?.id,
        };
      }
      case 'broadcast_template': {
        const ids = args.leadIds;
        if (
          !Array.isArray(ids) ||
          ids.length < 1 ||
          ids.length > 1000 ||
          ids.some(
            (id) =>
              typeof id !== 'string' ||
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                id,
              ),
          )
        )
          throw new BadRequestException('Provide 1–1000 lead UUIDs');
        if (
          !this.str(args, 'templateName') ||
          !this.str(args, 'whatsappInstanceId')
        )
          throw new BadRequestException(
            'templateName and whatsappInstanceId are required',
          );
        if (
          args.templateBodyVars !== undefined &&
          (!Array.isArray(args.templateBodyVars) ||
            args.templateBodyVars.some((v) => typeof v !== 'string'))
        )
          throw new BadRequestException('templateBodyVars must be strings');
        return this.inbox.broadcast(org, actor.userId, actor.role, {
          leadIds: ids as string[],
          content: this.str(args, 'content')!,
          templateName: this.str(args, 'templateName')!,
          whatsappInstanceId: this.str(args, 'whatsappInstanceId')!,
          templateLanguage: this.str(args, 'templateLanguage'),
          templateBodyVars: args.templateBodyVars as string[] | undefined,
        });
      }
      case 'ai_filter_leads': {
        const query = this.str(args, 'query') || '';
        if (args.execute === false)
          return this.leadFilter.parseQuery(org, query);
        return this.leadFilter.searchWithNaturalLanguage(
          org,
          query,
          { page: 1, limit: 15 },
          who,
        );
      }
      case 'list_lead_filter_presets':
        return this.filterPresets.list(org, actor.userId, actor.role);
      case 'create_lead_filter_preset':
        return this.filterPresets.create(org, actor.userId, actor.role, {
          name: this.str(args, 'name')!,
          filterSpec: (args.filterSpec || {}) as Record<string, unknown>,
          isShared: args.isShared === true,
        });
      case 'delete_lead_filter_preset':
        requireConfirm(args, 'delete_lead_filter_preset');
        return this.filterPresets.remove(
          org,
          actor.userId,
          actor.role,
          this.str(args, 'presetId')!,
        );
      case 'set_lead_products':
        return this.leads.updateProducts(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          {
            products: (Array.isArray(args.products)
              ? args.products
              : []) as any,
          },
          who,
        );
      case 'create_lead_enquiry':
        return this.enquiries.createManual(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          this.pick(args, [
            'requestedName',
            'quantity',
            'unit',
            'timeline',
            'productId',
          ]) as any,
          who,
        );
      case 'set_lead_field_values':
        return this.leads.updateLeadFields(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          (args.values && typeof args.values === 'object'
            ? args.values
            : {}) as Record<string, unknown>,
          who,
        );
      case 'resolve_lead_field_conflict': {
        const pick = this.str(args, 'pick');
        if (pick !== 'kept' && pick !== 'proposed' && pick !== 'dismiss')
          throw new BadRequestException(
            'pick must be kept, proposed or dismiss',
          );
        return this.leads.resolveFieldConflict(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          this.str(args, 'key')!,
          pick,
          who,
        );
      }
      case 'update_lead_ai_facts':
        return this.leads.updateAiFacts(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          this.pick(args, [
            'contact_name',
            'budget',
            'location',
            'timeline',
            'property_type',
            'quantity_sqft',
          ]) as any,
          who,
        );
      case 'get_sourcing_queue':
        return this.enquiries.listSourcingQueue(org, actor.userId, actor.role);
      case 'get_lead_field_insights':
        return this.fieldInsights.getInsights(org, actor.userId, actor.role);

      // Stages
      case 'reorder_lead_stages':
        return this.stages.reorder(
          org,
          (Array.isArray(args.stages) ? args.stages : []) as any,
        );
      case 'list_stage_progression_rules':
        return this.progression.listRules(org);
      case 'get_stage_progression_stats':
        return this.progression.progressionStats(org);
      case 'create_stage_progression_rule':
        return this.progression.createRule(
          org,
          this.pick(args, [
            'toStageSlug',
            'fromStageSlug',
            'trigger',
            'config',
            'minConfidence',
            'priority',
            'enabled',
            'forwardOnly',
          ]) as any,
        );
      case 'update_stage_progression_rule':
        return this.progression.updateRule(
          org,
          this.str(args, 'ruleId')!,
          this.pick(args, [
            'toStageSlug',
            'fromStageSlug',
            'trigger',
            'config',
            'minConfidence',
            'priority',
            'enabled',
            'forwardOnly',
          ]) as any,
        );
      case 'disable_stage_progression_rule':
        return this.progression.disableRule(org, this.str(args, 'ruleId')!);

      // Follow-ups
      case 'get_followup_buckets':
        this.notAgent(actor);
        return this.buckets.overview(org);
      case 'list_followup_rules':
        this.notAgent(actor);
        return this.followups.getRules(org);
      case 'create_followup_rule':
        this.notAgent(actor);
        return this.followups.createRule(org, this.pick(args, RULE_FIELDS));
      case 'update_followup_rule':
        this.notAgent(actor);
        return this.followups.updateRule(
          org,
          this.str(args, 'ruleId')!,
          this.pick(args, RULE_FIELDS),
        );
      case 'delete_followup_rule':
        this.notAgent(actor);
        requireConfirm(args, 'delete_followup_rule');
        return this.followups.deleteRule(org, this.str(args, 'ruleId')!);
      case 'get_followup_campaign_settings':
        this.notAgent(actor);
        return this.campaigns.getAudience(org);
      case 'update_followup_campaign_settings': {
        this.notAgent(actor);
        const audience = this.str(args, 'followupAudience');
        if (audience !== 'campaign_only' && audience !== 'all_leads') {
          throw new BadRequestException(
            'followupAudience must be campaign_only or all_leads',
          );
        }
        return this.campaigns.updateAudience(org, audience);
      }
      case 'create_followup_campaign': {
        this.notAgent(actor);
        const campaign = await this.campaigns.create(
          org,
          this.pick(args, CAMPAIGN_FIELDS) as any,
          actor.userId,
        );
        let kickoffStarted = false;
        if (campaign.isActive) {
          this.campaigns.startKickoff(org, campaign.id);
          kickoffStarted = true;
        }
        return { ...campaign, kickoffStarted };
      }
      case 'update_followup_campaign':
        this.notAgent(actor);
        return this.campaigns.update(
          org,
          this.str(args, 'campaignId')!,
          this.pick(args, CAMPAIGN_FIELDS) as any,
        );
      case 'delete_followup_campaign':
        this.notAgent(actor);
        requireConfirm(args, 'delete_followup_campaign');
        return this.campaigns.remove(org, this.str(args, 'campaignId')!);
      case 'preview_followup_campaign':
        this.notAgent(actor);
        return this.campaigns.preview(org, this.str(args, 'campaignId')!);
      case 'kickoff_followup_campaign': {
        this.notAgent(actor);
        const id = this.str(args, 'campaignId')!;
        const campaign = await this.campaigns.get(org, id);
        if (!campaign.isActive)
          throw new BadRequestException('Campaign is not active');
        return this.campaigns.startKickoff(org, id);
      }
      case 'get_cold_leads':
        return this.monitor.getColdLeads(
          org,
          this.pick(args, [
            'page',
            'limit',
            'sort',
            'stage',
            'channel',
            'bucket',
            'chainReason',
            'silentMinHours',
            'followupCountMin',
            'followupCountMax',
            'waitingOnAi',
            'search',
          ]) as any,
          who,
        );
      case 'bulk_nudge_cold_leads':
        this.notAgent(actor);
        return this.monitor.bulkNudge(
          org,
          (Array.isArray(args.leadIds) ? args.leadIds : []) as string[],
          who,
        );
      case 'get_followup':
        return this.followups.getFollowup(
          org,
          this.str(args, 'followupId')!,
          who,
        );
      case 'update_followup':
        return this.followups.updateFollowup(
          org,
          this.str(args, 'followupId')!,
          this.pick(args, [
            'subject',
            'plannedMessage',
            'dueAt',
            'assignedToId',
          ]),
          who,
        );

      // Inbox
      case 'list_inbox_labels':
        return this.inbox.getLabelCatalog(org);
      case 'get_ai_stop_labels':
        return this.inbox.getAiStopLabels(org);
      case 'update_ai_stop_labels': {
        // Merged by text (mcp-list-merge.util.ts): sending one label never drops the others.
        const labels = mergeListArg(
          args,
          'labels',
          (await this.inbox.getAiStopLabels(org)).labels,
          textKey,
        );
        if (labels === undefined)
          throw new BadRequestException(
            'Send labels, listRemove or listReplace',
          );
        return this.inbox.updateAiStopLabels(org, labels);
      }
      case 'get_paused_reply_ignore_words':
        return this.inbox.getPausedReplyIgnoreWords(org);
      case 'update_paused_reply_ignore_words': {
        const ack =
          typeof args.ackTaskOnlyAfterQuestion === 'boolean'
            ? args.ackTaskOnlyAfterQuestion
            : undefined;
        if (args.reset === true) {
          return this.inbox.updatePausedReplyIgnoreWords(
            org,
            definedOnly({ reset: true, ackTaskOnlyAfterQuestion: ack }),
          );
        }
        // Merged by text into the words in use now (the default list when none was saved).
        const words = mergeListArg(
          args,
          'words',
          (await this.inbox.getPausedReplyIgnoreWords(org)).words,
          textKey,
        );
        if (words === undefined && ack === undefined) {
          throw new BadRequestException(
            'Send words, listRemove, listReplace, reset=true or ackTaskOnlyAfterQuestion',
          );
        }
        return this.inbox.updatePausedReplyIgnoreWords(
          org,
          definedOnly({ words, ackTaskOnlyAfterQuestion: ack }),
        );
      }
      case 'update_inbox_labels': {
        const saved = (
          (await this.inbox.getLabelCatalog(org)) as unknown[]
        ).filter((l): l is string => typeof l === 'string');
        const labels = mergeListArg(args, 'labels', saved, textKey);
        if (labels === undefined)
          throw new BadRequestException(
            'Send labels, listRemove or listReplace',
          );
        return this.inbox.updateLabelCatalog(org, labels.map(String), who);
      }
      case 'get_quick_notes':
        return this.inbox.getQuickNotes(org);
      case 'update_quick_notes': {
        const notes = mergeListArg(
          args,
          'notes',
          (await this.inbox.getQuickNotes(org)).notes,
          textKey,
        );
        if (notes === undefined)
          throw new BadRequestException(
            'Send notes, listRemove or listReplace',
          );
        return this.inbox.updateQuickNotes(org, notes, who);
      }
      case 'get_conversation_notes':
        return this.inbox.getNotes(
          org,
          this.str(args, 'conversationId')!,
          who,
          {
            limit: this.num(args, 'limit'),
            before: this.str(args, 'before'),
          },
        );
      case 'mark_conversation_read':
        return this.inbox.markAsRead(
          org,
          this.str(args, 'conversationId')!,
          who,
        );
      case 'retry_failed_message':
        return this.inbox.retryFailedMessage(
          org,
          actor.userId,
          this.str(args, 'conversationId')!,
          this.str(args, 'messageId')!,
          who,
          undefined,
        );
      case 'list_blocked_conversations':
        return this.inbox.listBlockedConversations(org, who);
      case 'get_conversation_facets':
        return this.inbox.getConversationFacets(
          org,
          {
            search: this.str(args, 'search'),
            status: this.str(args, 'status'),
            aiStatus: this.str(args, 'aiStatus'),
            assignedUserId: this.str(args, 'assignedUserId'),
            channel: this.str(args, 'channel'),
            label: this.str(args, 'label'),
            stageId: this.str(args, 'stageId'),
            segmentId: this.str(args, 'segmentId'),
            originInstanceId: this.str(args, 'originInstanceId'),
            phoneCountryCode: this.str(args, 'phoneCountryCode'),
            city: cityArgToCsv(args.city),
            filledFormId: this.str(args, 'filledFormId'),
            followupDue: this.str(args, 'followupDue'),
            filters:
              args.filters && typeof args.filters === 'object'
                ? JSON.stringify(args.filters)
                : this.str(args, 'filters'),
          },
          who,
        );

      case 'list_lead_sources':
        return this.leads.getLeadSourceOptions(org, {
          userId: actor.userId,
          role: actor.role,
        });

      case 'get_lead_source_breakdown':
        return this.leads.getLeadSourceBreakdown(
          org,
          { period: this.str(args, 'period'), from: this.str(args, 'from'), to: this.str(args, 'to') },
          { userId: actor.userId, role: actor.role },
        );

      case 'set_task_brief_language': {
        const language = this.str(args, 'language');
        if (!isAppLanguage(language)) {
          throw new BadRequestException(
            `language must be one of: ${APP_LANGUAGE_LIST}`,
          );
        }
        await this.organizations.updateSettings(org, {
          taskBriefLanguage: language,
        });
        this.taskBriefs.clearLanguageCache(org);
        return { ok: true, taskBriefLanguage: language };
      }
      case 'set_ops_menu_names': {
        const names = args.names;
        if (!names || typeof names !== 'object' || Array.isArray(names)) {
          throw new BadRequestException(
            'names must be an object of entry id → name',
          );
        }
        const saved = await this.organizations.updateSettings(org, {
          opsNavLabels: names as Record<string, string>,
        });
        return { ok: true, opsNavLabels: (saved as any)?.opsNavLabels ?? {} };
      }
      case 'set_ad_roi_visit_form': {
        const formId =
          args.formId === null ? null : (this.str(args, 'formId') ?? null);
        await this.organizations.updateSettings(org, {
          adRoiVisitFormId: formId,
        });
        return { ok: true, adRoiVisitFormId: formId };
      }
      case 'rewrite_task_briefs':
        return args.statusOnly === true
          ? this.taskBriefs.regenerateStatus(org)
          : this.taskBriefs.startRegenerateOpenBriefs(org);
      case 'list_ai_provider_waiting':
        return this.leads.listAiProviderWaiting(org, {
          userId: actor.userId,
          role: actor.role,
        });
      case 'resume_ai_provider_waiting':
        return this.leads.resumeAiProviderWaiting(
          org,
          actor.userId,
          { userId: actor.userId, role: actor.role },
          {
            leadIds: Array.isArray(args.leadIds)
              ? args.leadIds.map(String)
              : undefined,
            limit: typeof args.limit === 'number' ? args.limit : undefined,
          },
        );
      case 'get_webmcp_settings':
        return this.webMcp.get(org);
      case 'update_webmcp_settings':
        return this.webMcp.update(org, {
          ...(typeof args.enabled === 'boolean' && { enabled: args.enabled }),
          ...(typeof args.allowChanges === 'boolean' && {
            allowChanges: args.allowChanges,
          }),
        });
      case 'list_org_phone_numbers':
        return this.orgPhoneNumbers.list(org);
      case 'update_org_phone_numbers': {
        const current = (await this.orgPhoneNumbers.list(org)).extra;
        // Same matching as the hide: a different country code is a different number.
        const removing = (Array.isArray(args.remove) ? args.remove : [])
          .map((p: unknown) => orgPhoneKey(textOf(p)))
          .filter((k: string | null): k is string => !!k);
        const isRemoved = (phone: string) => {
          const key = orgPhoneKey(phone);
          return (
            !!key && removing.some((k: string) => orgPhoneKeysMatch(key, k))
          );
        };
        const adding = Array.isArray(args.add)
          ? (args.add as Array<{ phone?: unknown; label?: unknown }>)
          : [];
        return this.orgPhoneNumbers.setExtra(
          org,
          [...current.filter((p) => !isRemoved(p.phone)), ...adding],
          actor.userId,
        );
      }

      case 'cleanup_org_phone_numbers':
        return this.orgPhoneNumbers.cleanupExisting(
          org,
          actor.userId,
          args.dryRun === true || args.dryRun === 'true',
        );

      // Tasks
      case 'list_task_categories':
        return this.tasks.getTaskCategories(org);
      case 'update_task_categories': {
        if (!['owner', 'admin', 'manager'].includes(actor.role)) {
          throw new ForbiddenException(
            'Only managers can edit task categories',
          );
        }
        const categories = mergeListArg(
          args,
          'categories',
          await this.tasks.getTaskCategories(org),
          textKey,
        );
        if (categories === undefined)
          throw new BadRequestException(
            'Send categories, listRemove or listReplace',
          );
        return this.tasks.updateTaskCategories(org, categories.map(String));
      }
      case 'update_task_remarks':
        return this.tasks.updateTaskRemarks(
          org,
          actor.userId,
          actor.role,
          this.str(args, 'taskId')!,
          textOf(args.remarks),
        );

      // Team / organization
      case 'list_members':
        return this.organizations.getMembers(org, who);
      case 'get_assignable_agents':
        return this.organizations.getAssignableAgents(org, who);
      case 'get_member_whatsapp_instances':
        return this.organizations.getMemberWhatsappInstances(
          org,
          who,
          this.str(args, 'userId')!,
        );
      case 'set_member_whatsapp_instances':
        return this.organizations.setMemberWhatsappInstances(
          org,
          who,
          this.str(args, 'userId')!,
          (Array.isArray(args.instanceIds) ? args.instanceIds : []) as string[],
        );
      case 'update_member':
        return this.organizations.updateMember(
          org,
          actor.role,
          actor.userId,
          this.str(args, 'userId')!,
          this.pick(args, [
            'name',
            'email',
            'whatsappNumber',
            'extraWhatsappNumbers',
            'isDefaultEscalationAgent',
            'isSourcingAgent',
            'allowedNavSections',
            'reportsToUserId',
            'canSeeUnassigned',
            'skipDeviceHealthGate',
            'grantedPermissions',
            'app',
            'workLanguage',
            'designation',
          ]) as any,
        );
      case 'bulk_add_team_members':
        this.requirePermission(actor, Permission.MANAGE_SETTINGS);
        return this.organizations.bulkAddMembers(
          org,
          {
            members: (Array.isArray(args.members) ? args.members : []) as any[],
            role: this.str(args, 'role') || undefined,
            password: this.str(args, 'password') || undefined,
          },
          { userId: actor.userId, role: actor.role },
        );
      case 'update_my_agent_settings':
        return this.organizations.updateMyAppSettings(
          org,
          actor.userId,
          actor.role,
          args.app,
        );
      case 'get_member_config':
        return this.memberConfig.getMemberConfig(
          org,
          this.str(args, 'userId')!,
        );
      case 'get_member_app_preview': {
        const userId = this.str(args, 'userId');
        return userId
          ? this.memberConfig.previewMember(org, userId, args.config)
          : this.memberConfig.previewTemplate(
              args.config,
              this.str(args, 'role') ?? 'agent',
            );
      }
      case 'list_member_templates':
        return this.memberConfig.listTemplates(org);
      case 'save_member_template': {
        const id = this.str(args, 'id');
        const body = this.pick(args, [
          'name',
          'description',
          'config',
          'fromUserId',
        ]);
        return id
          ? this.memberConfig.updateTemplate(this.configActor(actor), id, body)
          : this.memberConfig.createTemplate(this.configActor(actor), body);
      }
      case 'delete_member_template':
        requireConfirm(args, 'delete_member_template');
        return this.memberConfig.deleteTemplate(
          this.configActor(actor),
          this.str(args, 'id')!,
        );
      case 'apply_member_template':
        return this.memberConfig.applyTemplate(
          this.configActor(actor),
          this.str(args, 'templateId')!,
          (Array.isArray(args.userIds) ? args.userIds : []) as string[],
        );
      case 'reset_member_to_template':
        return this.memberConfig.resetToTemplate(
          this.configActor(actor),
          this.str(args, 'userId')!,
          Array.isArray(args.keys) ? (args.keys as string[]) : undefined,
        );
      case 'detach_member_template':
        return this.memberConfig.detach(
          this.configActor(actor),
          this.str(args, 'userId')!,
        );
      case 'change_member_role': {
        const role = this.str(args, 'role');
        if (!role || !['owner', 'admin', 'manager', 'agent'].includes(role)) {
          throw new BadRequestException(
            'role must be owner, admin, manager or agent',
          );
        }
        return this.organizations.changeMemberRole(
          org,
          actor.role,
          actor.userId,
          this.str(args, 'userId')!,
          role as any,
        );
      }
      case 'remove_member': {
        requireConfirm(args, 'remove_member');
        const mode = this.str(args, 'mode') === 'hard' ? 'hard' : 'soft';
        return this.organizations.deleteMember(
          org,
          actor.role,
          actor.userId,
          this.str(args, 'userId')!,
          mode,
        );
      }
      case 'block_member':
        requireConfirm(args, 'block_member');
        return this.organizations.blockMember(
          org,
          actor.role,
          actor.userId,
          this.str(args, 'userId')!,
          this.str(args, 'reason'),
        );
      case 'unblock_member':
        return this.organizations.unblockMember(
          org,
          actor.role,
          actor.userId,
          this.str(args, 'userId')!,
        );
      case 'suspend_user':
        return this.team.suspendUser(
          org,
          actor.userId,
          this.str(args, 'userId')!,
        );
      case 'get_team_activity':
        return this.team.listActivityLogs(org);
      case 'get_org_settings': {
        const all = (await this.organizations.getSettings(org)) as Record<
          string,
          unknown
        >;
        const SAFE = [
          'businessProfile',
          'timezone',
          'businessHours',
          'defaultCountryCode',
          'productSharing',
          'escalationSla',
          'escalationRouting',
          'escalationAutoPool',
          'notificationDefaults',
          'workflowDefaults',
          'enabledModules',
          'productEnquiries',
          'taskBriefLanguage',
          'adRoiVisitFormId',
          'opsNavLabels',
        ];
        return Object.fromEntries(
          SAFE.filter((k) => all[k] !== undefined).map((k) => [k, all[k]]),
        );
      }
      case 'get_task_load':
        if (!this.taskLoad)
          throw new BadRequestException('Task load is not available');
        return this.taskLoad.getTodayLoad(org);
      case 'update_task_load_settings': {
        if (!this.taskLoad)
          throw new BadRequestException('Task load is not available');
        const patch: Record<string, unknown> = {};
        for (const k of ['dailyCap', 'workStart', 'workEnd', 'members'])
          if (k in args) patch[k] = args[k];
        try {
          await this.taskLoad.updateSettings(org, patch);
        } catch (err: any) {
          throw new BadRequestException(
            err?.message || 'Invalid task load settings',
          );
        }
        return this.taskLoad.getTodayLoad(org);
      }
      case 'get_escalation_pool_today': {
        const [pool, queue] = await Promise.all([
          this.escalationRouting.getTodayPool(org),
          this.escalationRouting.getSilentQueueStats(org),
        ]);
        return {
          manual: pool.manual,
          auto: pool.auto,
          dayStart: pool.dayStart,
          settings: pool.autoPool,
          queued: queue.queued,
          openByAgent: queue.openByAgent,
        };
      }
      case 'list_work_targets': {
        const periodType = (this.str(args, 'periodType') || 'day') as any;
        const scope = await this.reportScope(actor, this.str(args, 'userId'));
        const { periodStart } = resolveWorkTargetPeriod(
          periodType,
          this.str(args, 'from'),
        );
        const rows = await this.workTargets.listTargets(org, {
          periodType,
          periodStart,
          userId: scope.agentId,
        });
        if (scope.allowedUserIds && Array.isArray(rows)) {
          const allow = new Set(scope.allowedUserIds);
          return rows.filter((r: { userId?: string }) =>
            r.userId ? allow.has(r.userId) : true,
          );
        }
        return rows;
      }

      // Reports
      case 'get_agent_activity': {
        const { fromDate, toDate } = this.dates(args);
        const scope = await this.reportScope(actor, this.str(args, 'agentId'));
        return this.agentReports.getActivityDashboard(org, fromDate, toDate, {
          ...scope,
          granularity: this.str(args, 'granularity'),
          minDurationSeconds: minSecondsForDurationBucket(
            this.str(args, 'durationBucket'),
          ),
        });
      }
      case 'get_agent_activity_details': {
        const { fromDate, toDate } = this.dates(args);
        const scope = await this.reportScope(actor, this.str(args, 'agentId'));
        return this.reportDetails.getActivityDetails(org, fromDate, toDate, {
          metric: this.str(args, 'metric')!,
          ...scope,
          bucket: this.str(args, 'bucket'),
          granularity: this.str(args, 'granularity'),
          hour: this.str(args, 'hour'),
          day: this.str(args, 'day'),
          page: this.num(args, 'page'),
          limit: this.num(args, 'limit'),
          minDurationSeconds: minSecondsForDurationBucket(
            this.str(args, 'durationBucket'),
          ),
        });
      }
      case 'get_team_pulse_details': {
        const { fromDate, toDate } = this.dates(args);
        const scope = await this.reportScope(actor, this.str(args, 'agentId'));
        const opts = {
          ...scope,
          page: Math.max(1, Math.min(this.num(args, 'page') || 1, 500)),
          limit: Math.max(1, Math.min(this.num(args, 'limit') || 40, 100)),
          search: this.str(args, 'search'),
        };
        switch (this.str(args, 'list')) {
          case 'stage_changes':
            return this.agentReports.getPulseStageChanges(
              org,
              fromDate,
              toDate,
              opts,
            );
          case 'photos_sent':
            return this.agentReports.getPulsePhotosSent(
              org,
              fromDate,
              toDate,
              opts,
            );
          case 'tag_updates':
            return this.agentReports.getPulseTagUpdates(
              org,
              fromDate,
              toDate,
              opts,
            );
          case 'lead_type_changes':
            return this.agentReports.getPulseLeadTypeChanges(
              org,
              fromDate,
              toDate,
              opts,
            );
          case 'leads_touched':
            return this.agentReports.getPulseLeadsTouched(
              org,
              fromDate,
              toDate,
              opts,
            );
          default:
            throw new BadRequestException(
              'list must be stage_changes, photos_sent, tag_updates, lead_type_changes or leads_touched',
            );
        }
      }
      case 'get_agent_logs': {
        const { fromDate, toDate } = this.dates(args);
        const agentId = this.str(args, 'agentId')!;
        if (agentId === this.agentReports.SYSTEM_AGENT_ID) {
          if (isAgent(actor.role))
            throw new ForbiddenException(
              'Agents may only view their own activity logs',
            );
        } else {
          await this.reportScope(actor, agentId);
        }
        return this.agentReports.getAgentLogs(
          org,
          agentId,
          fromDate,
          toDate,
          Math.max(1, Math.min(this.num(args, 'page') || 1, 500)),
          Math.max(1, Math.min(this.num(args, 'limit') || 25, 100)),
          this.str(args, 'eventType'),
        );
      }
      case 'get_call_report_leads':
        return this.callReport.listLeads(org, {
          search: this.str(args, 'search'),
          limit: this.num(args, 'limit'),
          offset: this.num(args, 'offset'),
        });
      case 'get_lead_calls':
        return this.callReport.listCallsForLead(
          org,
          this.str(args, 'leadId')!,
          this.str(args, 'conversationId'),
        );
      case 'save_call_transcript':
        // An agent saving the owner's corrections: a human-corrected (gold) transcript.
        return this.callReport.saveRecordingTranscript(
          org,
          this.str(args, 'noteId')!,
          textOf(args.transcript),
          { source: 'human' },
        );

      // AI rules / usage
      case 'list_ai_rule_reviews':
        return this.aiRules.getPendingReviews(org);
      case 'create_ai_rule_review':
        return this.aiRules.createReview(org, {
          action: this.str(args, 'action') as any,
          ruleName: this.str(args, 'ruleName'),
          proposedRule: this.str(args, 'proposedRule'),
          category: this.str(args, 'category'),
          targetRuleId: this.str(args, 'targetRuleId'),
          mergeRuleIds: Array.isArray(args.mergeRuleIds)
            ? (args.mergeRuleIds as unknown[]).map(String)
            : undefined,
          isCoreRule:
            typeof args.isCoreRule === 'boolean' ? args.isCoreRule : undefined,
          priority: this.num(args, 'priority'),
          audience: ruleAudience(args),
          rationale: this.str(args, 'rationale'),
          confidenceScore: this.num(args, 'confidenceScore'),
          externalRef: this.str(args, 'externalRef'),
          mistakeClusterKey: this.str(args, 'mistakeClusterKey'),
          autoReplay:
            typeof args.autoReplay === 'boolean' ? args.autoReplay : undefined,
          // An AI-made proposal is only a draft: the owner approves it, auto-approve never does.
          source: isAiCaller() ? 'ai_actor' : 'mcp',
          ...(isAiCaller() ? { ownerOnly: true } : {}),
        });
      case 'run_rule_replay':
        return this.ruleReplays.start(org, this.str(args, 'reviewId')!, {
          maxCases: this.num(args, 'maxCases'),
          wait: args.wait === true,
          sinceDays: this.num(args, 'sinceDays'),
        });
      case 'get_rule_replay': {
        const replayId = this.str(args, 'replayId');
        if (replayId) return this.ruleReplays.getById(org, replayId);
        const reviewId = this.str(args, 'reviewId');
        if (!reviewId)
          throw new BadRequestException('Pass reviewId or replayId');
        return (
          (await this.ruleReplays.getLatest(org, reviewId)) ?? {
            replay: null,
            message: 'No replay for this review yet',
          }
        );
      }
      case 'list_rule_replays':
        return this.ruleReplays.list(org, this.num(args, 'limit') ?? 20);
      case 'log_ai_mistake':
        return this.aiMistakes.log(org, {
          description: this.str(args, 'description') ?? '',
          conversationId: this.str(args, 'conversationId'),
          messageId: this.str(args, 'messageId'),
          kind: this.str(args, 'kind'),
          clusterKey: this.str(args, 'clusterKey'),
          evidence: this.str(args, 'evidence'),
          externalRef: this.str(args, 'externalRef'),
          source: 'galti_zero',
        });
      case 'list_ai_mistakes':
        return this.aiMistakes.list(org, {
          status: this.str(args, 'status'),
          kind: this.str(args, 'kind'),
          source: this.str(args, 'source'),
          clusterKey: this.str(args, 'clusterKey'),
          sinceDays: this.num(args, 'sinceDays'),
          limit: this.num(args, 'limit'),
        });
      case 'get_ai_mistake_clusters':
        return this.aiMistakes.clusters(org, {
          days: this.num(args, 'days'),
          status: this.str(args, 'status'),
        });
      case 'update_ai_mistake':
        return this.aiMistakes.update(org, this.str(args, 'mistakeId')!, {
          kind: this.str(args, 'kind'),
          clusterKey: this.str(args, 'clusterKey'),
          status: this.str(args, 'status'),
          description: this.str(args, 'description'),
          reviewVerdict: this.str(args, 'reviewVerdict'),
          reviewedBy: actor.userId || null,
        });
      case 'list_rule_watches':
        return this.ruleWatches.list(org, {
          verdict: this.str(args, 'verdict'),
          ruleId: this.str(args, 'ruleId'),
          limit: this.num(args, 'limit'),
        });
      case 'get_rule_effect':
        return this.ruleWatches.ruleEffect(org, this.str(args, 'ruleId')!);
      case 'retag_general_rules': {
        if (!['owner', 'admin', 'super_admin'].includes(String(actor.role))) {
          throw new ForbiddenException(
            'Only an owner or admin can re-tag rules',
          );
        }
        return this.ruleAutoHeal.retagGeneralOnlyRules(org, {
          dryRun: args.dryRun === true,
          limit: this.num(args, 'limit'),
        });
      }
      case 'check_rule_watch':
        return this.ruleWatches.checkNow(org, this.str(args, 'watchId')!);
      case 'approve_ai_rule_review':
        requirePersonDecision(name);
        return this.aiRules.approveReview(org, this.str(args, 'reviewId')!);
      case 'check_rule_conflicts':
        return this.aiRules.checkRuleConflicts(org, {
          ruleText: textOf(args.ruleText),
          ruleName: this.str(args, 'ruleName'),
          category: this.str(args, 'category'),
          action: this.str(args, 'action') as any,
          targetRuleId: this.str(args, 'targetRuleId'),
          mergeRuleIds: Array.isArray(args.mergeRuleIds)
            ? (args.mergeRuleIds as unknown[]).map(String)
            : undefined,
          isCoreRule:
            typeof args.isCoreRule === 'boolean' ? args.isCoreRule : undefined,
        });
      case 'rollback_ai_rule_review':
        requirePersonDecision(name);
        return this.aiRules.rollbackReview(
          org,
          this.str(args, 'reviewId')!,
          'owner',
        );
      case 'list_auto_approved_ai_rule_reviews':
        return this.aiRules.listAutoApprovedReviews(
          org,
          this.num(args, 'days') || 7,
        );
      case 'reject_ai_rule_review':
        requirePersonDecision(name);
        return this.aiRules.rejectReview(org, this.str(args, 'reviewId')!);
      case 'update_ai_rule_review':
        return this.aiRules.updateReview(org, this.str(args, 'reviewId')!, {
          proposedRule: this.str(args, 'proposedRule'),
          ruleName: this.str(args, 'ruleName'),
          category: this.str(args, 'category'),
          priority: this.num(args, 'priority'),
          isCoreRule:
            typeof args.isCoreRule === 'boolean' ? args.isCoreRule : undefined,
          audience: ruleAudience(args),
        });
      case 'delete_ai_rule_review':
        requireConfirm(args, 'delete_ai_rule_review');
        return this.aiRules.deleteReview(org, this.str(args, 'reviewId')!);
      case 'refine_ai_rule':
        return this.aiRules.refineRule(org, {
          ruleText: this.str(args, 'ruleText'),
          refinementInstruction: textOf(args.refinementInstruction),
        });
      case 'get_ai_rule':
        return this.aiRules.getRule(org, this.str(args, 'ruleId')!);
      case 'get_ai_spend_cap':
        return this.aiCore.getSpendCapStatus(org);
      case 'get_transcription_backfill_status':
        return this.transcriptionBackfill.getStatus(org);
      case 'start_transcription_backfill': {
        if (args.confirm !== true) {
          throw new BadRequestException(
            'This spends AI budget: check get_transcription_backfill_status, then call again with confirm=true',
          );
        }
        const type =
          args.type === 'calls' || args.type === 'chat' ? args.type : 'all';
        const limit = this.num(args, 'limit');
        return this.transcriptionBackfill.startBackfill(org, {
          type,
          ...(limit !== undefined
            ? { limit: Math.max(1, Math.min(5000, Math.round(limit))) }
            : {}),
        });
      }
      case 'cancel_transcription_backfill':
        return this.transcriptionBackfill.cancelBackfill(org);
      case 'list_stt_models':
        return this.stt.listPublicModels();
      case 'transcribe_call_recording': {
        const noteId = this.str(args, 'noteId');
        if (!noteId) throw new BadRequestException('noteId is required');
        // Same access check as get_call_recording (agents: own leads only).
        const note = await this.inbox.getCallRecordingNote(org, noteId, who);
        const key =
          (note.storageKey && note.storageKey.replace(/^\/+/, '')) ||
          extractStorageKeyFromUrl(note.mediaUrl) ||
          null;
        const file = key ? await this.storage.readObject(key) : null;
        let buffer = file?.buffer;
        if (!buffer && file?.path) {
          const { promises: fs } = await import('node:fs');
          buffer = await fs.readFile(file.path);
        }
        if (!buffer?.length)
          throw new BadRequestException(
            'This recording has no audio file in storage',
          );
        const result = await transcribeWithSttChoice(
          { stt: this.stt, aiCore: this.aiCore },
          org,
          {
            buffer,
            fileName: note.fileName || key!.split('/').pop() || 'recording.m4a',
            mimeType: note.mimeType || file?.mimeType || 'audio/mpeg',
          },
          this.str(args, 'modelId'),
        );
        if (args.save === true && result.text?.trim()) {
          await this.callReport.saveRecordingTranscript(
            org,
            noteId,
            result.text,
            { source: 'server' },
          );
        }
        return {
          noteId,
          ...result,
          saved: args.save === true && !!result.text?.trim(),
        };
      }
      case 'get_lead_ai_state': {
        const leadId = this.str(args, 'leadId');
        if (!leadId) throw new BadRequestException('leadId is required');
        await this.leads.findOne(org, leadId, who); // same access as get_lead
        return this.leadAiState.get(org, leadId);
      }
      case 'get_ai_model_settings':
        return publicAiModelSettings(await this.aiCore.getSettings(org));
      case 'list_ai_models': {
        const purpose =
          args.purpose === 'image' || args.purpose === 'transcription'
            ? args.purpose
            : 'chat';
        const provider =
          purpose === 'chat'
            ? this.str(args, 'provider') ||
              (await this.aiCore.getSettings(org))?.provider ||
              'openai'
            : 'gemini';
        return {
          provider,
          purpose,
          models: await this.aiCore.getAvailableModels(
            org,
            provider,
            undefined,
            purpose,
          ),
        };
      }
      case 'update_ai_model_settings': {
        const { saved, changed, keyChecks, embeddingChanged } =
          await this.aiCore.applyModelSettings(org, args);
        return {
          ok: true,
          changed,
          keyChecks,
          settings: publicAiModelSettings(saved),
          ...(embeddingChanged
            ? {
                nextStep:
                  'Open Settings → AI and click "Re-embed now" so search uses the new embedding model.',
              }
            : {}),
        };
      }
      case 'get_ai_monitoring':
        return this.aiCore.getMonitoringStats(
          org,
          this.str(args, 'startDate'),
          this.str(args, 'endDate'),
        );
      case 'get_ai_usage_logs':
        return this.aiCore.getUsageLogs(
          org,
          this.str(args, 'startDate'),
          this.str(args, 'endDate'),
          Math.min(this.num(args, 'limit') || 100, 500),
          this.num(args, 'offset') || 0,
          {
            // Column-listed by default: no prompt / response jsonb unless asked for.
            includeBodies: args.includeBodies === true,
            operationType: this.str(args, 'operationType'),
            leadId: this.str(args, 'leadId'),
            conversationId: this.str(args, 'conversationId'),
          },
        );

      // Broadcasts
      case 'get_broadcast':
        return this.broadcasts.get(org, this.str(args, 'broadcastId')!);
      case 'preview_broadcast':
        if (isAgent(actor.role))
          throw new ForbiddenException('Agents cannot manage broadcasts');
        return this.broadcasts.preview(
          org,
          await validateMcpDto(PreviewBroadcastDto, args),
        );
      case 'generate_broadcast_variants': {
        const id = this.str(args, 'broadcastId');
        const base = id ? await this.broadcasts.get(org, id) : null;
        return this.broadcasts.generateVariants(org, {
          messageBody: this.str(args, 'messageBody') || base?.messageBody,
          count: this.num(args, 'count'),
        });
      }
      case 'resume_broadcast':
        return this.broadcasts.resume(org, this.str(args, 'broadcastId')!);
      case 'retry_broadcast_failed':
        return this.broadcasts.retryFailed(
          org,
          this.str(args, 'broadcastId')!,
          this.str(args, 'errorContains'),
        );

      // Approvals
      case 'counter_approval_request':
        return this.approvals.counterRequest(
          org,
          this.str(args, 'requestId')!,
          actor.userId,
          this.num(args, 'newDiscountPercent')!,
          this.str(args, 'reason'),
        );

      // Escalations
      case 'get_escalation_counts':
        return this.escalations.getCounts(org, who);
      case 'get_escalation_timeline':
        return this.escalations.getTimeline(
          org,
          this.str(args, 'leadId')!,
          who,
        );
      case 'renotify_escalation_agent':
        return this.escalations.reNotifyAgent(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          who,
        );

      // Knowledge
      case 'update_testimonial':
        return this.knowledge.updateTestimonial(
          org,
          this.str(args, 'testimonialId')!,
          this.pick(args, ['title', 'content', 'approved']) as any,
        );
      case 'update_case_study':
        return this.knowledge.updateCaseStudy(
          org,
          this.str(args, 'caseStudyId')!,
          this.pick(args, ['title', 'summary', 'approved']) as any,
        );
      // Nurture
      case 'delete_nurture_segment':
        requireConfirm(args, 'delete_nurture_segment');
        return this.nurtureVocab.deleteSegment(
          org,
          this.str(args, 'segmentId')!,
        );
      case 'list_nurture_intents':
        return this.nurtureVocab.findAllIntents(org);
      case 'suggest_customer_type_criteria':
        return this.criteriaSuggest.suggestCriteria(
          org,
          this.str(args, 'segmentId')!,
        );
      case 'run_segment_replay':
        return this.segmentReplays.start(org, {
          maxCases: this.num(args, 'maxCases'),
          wait: args.wait === true,
        });
      case 'get_segment_replay':
        return this.segmentReplays.getById(org, this.str(args, 'replayId')!);
      case 'list_segment_replays':
        return this.segmentReplays.list(org, this.num(args, 'limit') ?? 20);
      case 'backfill_segment_sources': {
        if (!['owner', 'admin', 'super_admin'].includes(String(actor.role))) {
          throw new ForbiddenException(
            'Only an owner or admin can backfill customer type sources',
          );
        }
        if (args.undo === true)
          return this.segmentSourceBackfill.undo(
            org,
            this.str(args, 'marker') ?? '',
          );
        return this.segmentSourceBackfill.run(org, {
          dryRun: args.dryRun === true,
          limit: this.num(args, 'limit'),
          marker: this.str(args, 'marker'),
        });
      }
      case 'create_nurture_intent':
        return this.nurtureVocab.createIntent(
          org,
          this.pick(args, [
            'slug',
            'label',
            'description',
            'sortOrder',
            'isActive',
          ]) as any,
        );
      case 'update_nurture_intent':
        return this.nurtureVocab.updateIntent(
          org,
          this.str(args, 'intentId')!,
          this.pick(args, [
            'label',
            'description',
            'sortOrder',
            'isActive',
          ]) as any,
        );
      case 'delete_nurture_intent':
        requireConfirm(args, 'delete_nurture_intent');
        return this.nurtureVocab.deleteIntent(org, this.str(args, 'intentId')!);
      case 'list_engagement_statuses':
        return this.nurtureVocab.findAllEngagementStatuses(org);
      case 'create_engagement_status':
        return this.nurtureVocab.createEngagementStatus(
          org,
          this.pick(args, [
            'slug',
            'label',
            'description',
            'isTerminal',
            'sortOrder',
            'isActive',
          ]) as any,
        );
      case 'update_engagement_status':
        return this.nurtureVocab.updateEngagementStatus(
          org,
          this.str(args, 'statusId')!,
          this.pick(args, [
            'label',
            'description',
            'isTerminal',
            'sortOrder',
            'isActive',
          ]) as any,
        );
      case 'delete_engagement_status':
        requireConfirm(args, 'delete_engagement_status');
        return this.nurtureVocab.deleteEngagementStatus(
          org,
          this.str(args, 'statusId')!,
        );
      case 'import_nurture_starter':
        return this.nurtureVocab.importStarterTemplate(
          org,
          this.str(args, 'templateId')!,
        );
      case 'get_nurture_channel_settings':
        return this.nurtureChannel.findOne(org);
      case 'update_nurture_channel_settings':
        return this.nurtureChannel.update(
          org,
          this.pick(args, [
            'sessionKeeperEnabled',
            'sessionKeeperMaxTouches',
            'sessionKeeperGapMinutes',
            'windowClosedAction',
            'evolutionBridgeInstanceId',
            'bridgeIntroTemplate',
            'playbookEnabled',
            'templateFollowupMaxPerSilence',
            'templateFollowupGapHours',
          ]) as any,
        );
      case 'create_nurture_playbook':
        return this.nurturePlaybooks.create(
          org,
          this.pick(args, ['segmentId', 'name', 'isActive', 'steps']) as any,
        );
      case 'delete_nurture_playbook':
        requireConfirm(args, 'delete_nurture_playbook');
        return this.nurturePlaybooks.remove(org, this.str(args, 'playbookId')!);
      case 'preview_nurture_playbook':
        return this.nurturePlaybooks.preview(org, this.str(args, 'leadId')!, {
          stepId: this.str(args, 'stepId'),
          playbookId: this.str(args, 'playbookId'),
          steps: Array.isArray(args.steps) ? args.steps : undefined,
        });

      // Business rules
      case 'generate_business_rule':
        return this.ruleGeneration.generate(
          org,
          this.str(args, 'type') as any,
          textOf(args.prompt),
          args.existingContent as any,
        );
      case 'seed_custom_intents':
        return this.businessRules.seedCustomIntents(org);
      case 'test_custom_intent':
        return this.objectionEngine.testCustomIntent(org, textOf(args.text));

      // Channels
      case 'get_whatsapp_instance_status':
        return this.whatsapp.getConnectionStatus(
          org,
          this.str(args, 'instanceId')!,
        );
      case 'get_whatsapp_number_health': {
        const instanceId = this.str(args, 'instanceId');
        return instanceId
          ? this.metaHealth.get(org, instanceId)
          : this.metaHealth.list(org);
      }
      case 'get_whatsapp_balance': {
        // Same rule as the app route: provider billing is owner / admin information.
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can see WhatsApp provider balance',
          );
        const instanceId = this.str(args, 'instanceId');
        const refresh = args?.refresh === true || args?.refresh === 'true';
        return instanceId
          ? this.whatsappBalance.get(org, instanceId, refresh)
          : this.whatsappBalance.list(org, refresh);
      }
      case 'get_whatsapp_send_safety':
        return this.whatsappSendSafety.get(org);
      case 'update_whatsapp_send_safety':
        // Same rule as the app route: number management is admin work.
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp numbers',
          );
        return this.whatsappSendSafety.update(org, {
          deafWatchdog: args.deafWatchdog,
          burstGuard: args.burstGuard,
          perChatPerMinute: args.perChatPerMinute,
          perNumberPerMinute: args.perNumberPerMinute,
          sameTextPer10Min: args.sameTextPer10Min,
        });
      case 'relink_whatsapp_instance':
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp numbers',
          );
        requireConfirm(args, 'relink_whatsapp_instance');
        return this.whatsapp.startRelink(org, this.str(args, 'instanceId')!);
      case 'refresh_whatsapp_number_health':
        // Same rule as the app route: number management is admin work.
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp numbers',
          );
        return this.metaHealth.refresh(org, this.str(args, 'instanceId')!);
      case 'update_whatsapp_instance':
        return this.whatsapp.updateInstance(
          org,
          this.str(args, 'instanceId')!,
          {
            name: this.str(args, 'name'),
            phoneNumber: this.str(args, 'phoneNumber'),
          },
        );
      case 'reregister_whatsapp_webhook':
        // Same rule as the app route: connecting numbers is admin work.
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp numbers',
          );
        return this.whatsapp.reregisterWebhook(
          org,
          this.str(args, 'instanceId')!,
          {
            baseUrl: this.str(args, 'baseUrl'),
            dryRun: args.dryRun === true,
          },
        );
      case 'update_whatsapp_followup_settings':
        return this.whatsapp.updateFollowupSettings(
          org,
          this.str(args, 'instanceId')!,
          this.pick(args, [
            'followupsEnabled',
            'followupMaxPerHour',
            'followupMinGapSeconds',
            'followupMaxPerDay',
            'followupStartTime',
            'followupEndTime',
            'followupTimezone',
          ]) as any,
        );
      case 'set_whatsapp_default_notifier':
        // Same rule as the app route: number settings are admin work.
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp numbers',
          );
        return this.whatsapp.updateDefaultNotifier(
          org,
          this.str(args, 'instanceId')!,
          args.isDefaultAgentNotifier === true,
        );
      case 'get_whatsapp_number_roles':
        return this.whatsapp.getNumberRoles(org);
      case 'set_whatsapp_number_roles': {
        if (isAgent(actor.role))
          throw new ForbiddenException(
            'Only admins can manage WhatsApp numbers',
          );
        const flag = (k: string) =>
          typeof args[k] === 'boolean' ? args[k] : undefined;
        return this.whatsapp.setNumberRoles(
          org,
          this.str(args, 'instanceId')!,
          {
            sales: flag('sales'),
            operations: flag('operations'),
            otpSender: flag('otpSender'),
          },
        );
      }
      case 'set_whatsapp_instance_owner':
        return this.whatsapp.updateOwner(
          org,
          this.str(args, 'instanceId')!,
          this.str(args, 'ownedByUserId') || null,
        );
      case 'set_instagram_ai_mode':
        return this.instagram.updateAiMode(
          org,
          this.str(args, 'instanceId')!,
          this.str(args, 'aiMode')!,
        );
      case 'set_messenger_ai_mode':
        return this.messenger.updateAiMode(
          org,
          this.str(args, 'instanceId')!,
          this.str(args, 'aiMode')!,
        );
      case 'update_indiamart_settings':
        // Never through MCP: the IndiaMART CRM key.
        return this.indiamart.update(
          org,
          this.pick(args, [
            'enabled',
            'pullIntervalMinutes',
            'acceptedQueryTypes',
            'defaultStageId',
            'welcomeEnabled',
            'welcomeWhatsappInstanceId',
            'welcomeMessageText',
            'welcomeTemplateName',
            'welcomeTemplateLanguage',
            'welcomeTemplateBodyVars',
          ]) as any,
        );
      case 'get_indiamart_pull_details':
        return this.indiamart.getPullDetails(org);
      case 'get_meta_cost_alerts':
        return this.metaCpl.warnings(org);
      case 'update_meta_cost_alerts':
        this.requireOwnerAdmin(
          actor,
          'Only an owner or admin can change cost warnings',
        );
        return this.metaCpl.updateSettings(org, {
          enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
          maxCostPerLead:
            args.maxCostPerLead !== undefined
              ? args.maxCostPerLead === null
                ? null
                : Number(args.maxCostPerLead)
              : undefined,
          maxCostPerQualified:
            args.maxCostPerQualified !== undefined
              ? args.maxCostPerQualified === null
                ? null
                : Number(args.maxCostPerQualified)
              : undefined,
          windowDays:
            args.windowDays !== undefined ? Number(args.windowDays) : undefined,
          minSpend:
            args.minSpend !== undefined ? Number(args.minSpend) : undefined,
        });
      case 'pause_meta_ad':
        if (args.confirm !== true)
          throw new BadRequestException(
            'Confirm with the owner first (confirm: true)',
          );
        return this.metaCpl.pauseAd(org, actor.role, textOf(args.adId));
      case 'get_meta_lead_forms':
        return this.metaLeadForms.list(org);
      case 'update_meta_lead_form_mapping':
        this.requireOwnerAdmin(
          actor,
          'Only an owner or admin can change lead form mapping',
        );
        return this.metaLeadForms.saveMapping(
          org,
          textOf(args.formId),
          (args.mapping ?? {}) as any,
        );
      case 'get_lead_form_settings': {
        const view = await this.metaLeadgenSettings.get(org);
        const instanceId = this.str(args, 'instanceId');
        return instanceId
          ? {
              ...view,
              templates: await this.metaLeadgenSettings.templatesFor(
                org,
                instanceId,
              ),
            }
          : view;
      }
      case 'update_lead_form_settings': {
        this.requireOwnerAdmin(
          actor,
          'Only an owner or admin can change Meta lead form settings',
        );
        const a = (
          args.autoReply && typeof args.autoReply === 'object'
            ? args.autoReply
            : undefined
        ) as Record<string, unknown> | undefined;
        return this.metaLeadgenSettings.update(org, {
          createLeads:
            typeof args.createLeads === 'boolean'
              ? args.createLeads
              : undefined,
          serviceAreas: Array.isArray(args.serviceAreas)
            ? args.serviceAreas.map(String)
            : undefined,
          autoReply: a
            ? {
                enabled: typeof a.enabled === 'boolean' ? a.enabled : undefined,
                whatsappInstanceId:
                  a.whatsappInstanceId === undefined
                    ? undefined
                    : (a.whatsappInstanceId as string | null),
                templateId:
                  a.templateId === undefined
                    ? undefined
                    : (a.templateId as string | null),
                templateName:
                  a.templateName === undefined
                    ? undefined
                    : (a.templateName as string | null),
                templateLanguage:
                  a.templateLanguage === undefined
                    ? undefined
                    : (a.templateLanguage as string | null),
                templateBodyVars: Array.isArray(a.templateBodyVars)
                  ? a.templateBodyVars.map(String)
                  : undefined,
                text:
                  a.text === undefined ? undefined : (a.text as string | null),
              }
            : undefined,
        });
      }
      case 'import_meta_form_leads':
        this.requireOwnerAdmin(
          actor,
          'Only an owner or admin can import Meta form leads',
        );
        return this.metaLeadgen.importFormLeads(org, {
          days: args.days !== undefined ? Number(args.days) : undefined,
          // Dry run unless dryRun is exactly false.
          dryRun: args.dryRun !== false,
          limit: args.limit !== undefined ? Number(args.limit) : undefined,
        });
      case 'get_meta_catalog':
        return this.metaCatalog.status(org);
      case 'update_meta_catalog':
        this.requireOwnerAdmin(
          actor,
          'Only an owner or admin can change the catalog sync',
        );
        return this.metaCatalog.setEnabled(org, args.enabled === true);
      case 'get_social_competitors':
        return this.competitors.get(org);
      case 'update_social_competitors':
        return this.competitors.setUsernames(
          org,
          actor.role,
          Array.isArray(args.usernames) ? args.usernames.map(String) : [],
        );
      case 'get_meta_capi_status':
        return this.metaCapi.getStatus(org);
      case 'update_meta_capi_settings':
        return this.metaCapi.updateSettings(
          org,
          this.pick(args, [
            'enabled',
            'datasetId',
            'wabaId',
            'whatsappDatasetId',
            'whatsappAccessToken',
            'messagingDatasetId',
            'testEventCode',
            'currency',
            'realtime',
            'sendCheckout',
            'paymentEvent',
            'sendDisqualified',
            'skipLowQuality',
            'sendHighIntent',
            'noReplyDays',
            'salesLedgerPurchases',
            'saleValueMode',
            'personAttribution',
            'personAttributionDays',
            'extraIdentifiers',
            'ctwaHashedFallback',
            'ctwaPageId',
          ]) as any,
        );
      case 'find_meta_capi_whatsapp_dataset':
        return this.metaCapi.findWhatsappDataset(org);
      case 'send_meta_capi_events':
        return this.metaCapi.sendPending(org, {
          dryRun: args.dryRun === true,
          manual: true,
          resendFailed: args.resendFailed === true,
        });
      case 'send_meta_capi_test':
        return this.metaCapi.sendTest(org);
      case 'get_lead_ad_source': {
        const leadId = this.str(args, 'leadId') || '';
        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            leadId,
          )
        ) {
          throw new BadRequestException('leadId must be a lead id');
        }
        return this.metaDashboard.getLeadAdSource(org, leadId);
      }
      case 'get_meta_ads_attributions': {
        const level = this.str(args, 'level');
        if (level !== 'ad' && level !== 'adset' && level !== 'campaign')
          throw new BadRequestException('level must be ad, adset or campaign');
        const from = this.str(args, 'from') || '';
        const to = this.str(args, 'to') || '';
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(to)
        ) {
          throw new BadRequestException('from and to must be YYYY-MM-DD');
        }
        const tz = await loadOrgTimezone(this.database.db, org);
        const bounds = localDayBounds(from, to, tz);
        return this.metaDashboard.getAttributions(org, {
          level,
          objectId: this.str(args, 'objectId')!,
          from: bounds.start,
          to: bounds.end,
          page: Math.max(1, this.num(args, 'page') || 1),
          limit: Math.min(100, Math.max(1, this.num(args, 'limit') || 25)),
          stageId: this.str(args, 'stageId'),
          scoreBand: this.str(args, 'scoreBand'),
        } as any);
      }

      // Operations / analytics
      case 'export_ops_form_csv':
        return this.opsForms.exportSubmissionsCsv(
          org,
          this.str(args, 'formId')!,
          actor.userId,
        );
      case 'restore_ops_form_submission':
        return this.opsForms.restoreSubmission(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'submissionId')!,
        );
      case 'get_recent_conversations':
        return this.analytics.getRecentConversations(
          org,
          actor.userId,
          actor.role,
          args.mine === true,
        );
      case 'get_extraction_insights':
        return this.analytics.getLeadsExtractionInsights(
          org,
          actor.userId,
          actor.role,
          args.full === true,
          {},
        );
      case 'get_ops_dashboards':
        return this.analytics.getOpsDashboards(
          org,
          actor.userId,
          actor.role,
          args.mine === true,
        );

      // Smaller app features
      case 'set_product_cover_image': {
        const res = await this.media.setCoverImage(
          org,
          this.str(args, 'productId')!,
          this.str(args, 'url')!,
        );
        await this.products.recordChange(
          org,
          this.str(args, 'productId')!,
          { userId: actor.userId, via: 'mcp' as const },
          'cover_changed',
          { url: this.str(args, 'url') },
        );
        return res;
      }
      case 'remove_product_media': {
        const mediaId = this.str(args, 'mediaId');
        if (mediaId) {
          const res = await this.media.removeMedia(org, mediaId);
          await this.products.recordChange(
            org,
            res.productId,
            { userId: actor.userId, via: 'mcp' as const },
            'photo_removed',
            { url: res.url },
          );
          return { success: res.success };
        }
        if (!this.str(args, 'productId') || !this.str(args, 'url')) {
          throw new BadRequestException('Give mediaId, or productId + url');
        }
        const res = await this.media.removeProductMediaByUrl(
          org,
          this.str(args, 'productId')!,
          this.str(args, 'url')!,
        );
        await this.products.recordChange(
          org,
          this.str(args, 'productId')!,
          { userId: actor.userId, via: 'mcp' as const },
          'photo_removed',
          { url: this.str(args, 'url') },
        );
        return res;
      }
      case 'get_category':
        return this.categories.findOne(org, this.str(args, 'categoryId')!);
      case 'update_lead_nurture': {
        const dto: Record<string, unknown> = this.pick(args, [
          'intentIds',
          'nurtureDeliveryState',
          'unlockSegment',
          'dismissConflict',
          'rejectSegment',
        ]);
        if (args.segmentId !== undefined)
          dto.segmentId = this.str(args, 'segmentId') || null;
        if (args.engagementStatusId !== undefined)
          dto.engagementStatusId = this.str(args, 'engagementStatusId') || null;
        return this.leads.updateNurtureFields(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          dto,
          who,
        );
      }
      case 'submit_enquiry_market_quote':
        return this.enquiries.submitMarketQuote(
          org,
          actor.userId,
          actor.role,
          this.str(args, 'leadId')!,
          this.str(args, 'enquiryId')!,
          this.pick(args, [
            'price',
            'currency',
            'unit',
            'vendorName',
            'leadTime',
            'notes',
            'photoUrls',
          ]) as any,
        );
      case 'get_lead_filter_fields':
        return this.leadFilter.getCatalog(org);
      case 'get_cold_lead_timeline':
        return this.monitor.getColdLeadTimeline(
          org,
          this.str(args, 'leadId')!,
          who,
        );
      case 'get_followup_ai_insights':
        return this.followups.getAIInsights(org);
      case 'update_instagram_followup_settings':
        return this.instagram.updateFollowupSettings(
          org,
          this.str(args, 'instanceId')!,
          this.pick(args, [
            'followupsEnabled',
            'followupMaxPerHour',
            'followupMinGapSeconds',
            'followupMaxPerDay',
            'followupStartTime',
            'followupEndTime',
            'followupTimezone',
          ]) as any,
        );
      case 'update_messenger_followup_settings':
        return this.messenger.updateFollowupSettings(
          org,
          this.str(args, 'instanceId')!,
          this.pick(args, [
            'followupsEnabled',
            'followupMaxPerHour',
            'followupMinGapSeconds',
            'followupMaxPerDay',
            'followupStartTime',
            'followupEndTime',
            'followupTimezone',
          ]) as any,
        );
      case 'mark_whatsapp_group_read':
        return this.whatsappGroups.markRead(
          org,
          this.str(args, 'groupId')!,
          who,
        );
      case 'get_group_actions':
        return this.whatsappGroups.getParticipants(
          org,
          this.str(args, 'groupId')!,
          who,
        );
      case 'list_group_action_runs':
        return this.whatsappGroups.listActionRuns(
          org,
          this.str(args, 'groupId')!,
          who,
          this.num(args, 'limit') || 30,
        );
      case 'update_group_actions': {
        const groupId = this.str(args, 'groupId')!;
        const input = this.pick(args, [
          'type',
          'supportOrgId',
          'formId',
          'extraFormIds',
          'templateId',
          'packPiLink',
          'packSendPdf',
          'packSendCsv',
          'packModel',
          'mode',
          'waitSeconds',
          'instructions',
          'shortMessages',
          'reportMissing',
          'showAnswers',
          'sameEntryKeys',
          'silent',
          'replyLanguage',
          'allowedMembers',
          'listenToAll',
          'senderIsVendor',
          'defaultAssigneeUserId',
          'alsoTellUserIds',
          'remindBeforeMinutes',
          'remindLateEveryHours',
          'remindNoDateEveryDays',
          'itemUpdates',
          'botReview',
        ]);
        // aliases merge by term into the saved vocabulary (allowedMembers stays a full list: it sets exactly who).
        if (listTouched(args, 'aliases')) {
          const [group] = await this.database.db
            .select({ actionConfig: whatsappGroups.actionConfig })
            .from(whatsappGroups)
            .where(
              and(
                eq(whatsappGroups.organizationId, org),
                eq(whatsappGroups.id, groupId),
              ),
            )
            .limit(1);
          const saved = resolveGroupActionConfig(group?.actionConfig)
            .aliases as unknown as Array<Record<string, unknown>>;
          input.aliases = mergeListArg(
            args,
            'aliases',
            saved,
            fieldKey('term'),
          );
        }
        return this.whatsappGroups.updateActionConfig(
          org,
          groupId,
          input as any,
          who,
        );
      }
      case 'get_conversation_escalation':
        return this.inbox.getConversationEscalationState(
          org,
          this.str(args, 'conversationId')!,
          who,
        );

      case 'update_battlecard':
        return this.knowledge.updateBattlecard(
          org,
          this.str(args, 'battlecardId')!,
          this.pick(args, [
            'competitorName',
            'strengths',
            'differentiators',
            'approved',
          ]) as any,
        );
      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }
}
