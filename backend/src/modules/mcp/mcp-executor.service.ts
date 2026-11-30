import {
  DEFAULT_PRODUCT_DISCOVERY,
  resolveProductDiscoverySettings,
  type DiscoverySynonym,
} from '../products/discovery/product-discovery-settings.util.js';
import {
  BUDGET_SETTING_FIELDS,
  buildBudgetPatch,
} from '../ai/utils/ai-spend-cap.util.js';
import { textOf } from '../../shared/utils/text-of.util.js';
import {
  buildSalesGuardPatch,
  resolveSalesGuardSettings,
} from '../ai/utils/sales-guards.util.js';
import { cityArgToCsv } from '../inbox/utils/inbox-city.util.js';
import { captureToolAllowed, hasMcpScope } from './mcp.constants.js';
import { MobileAppReleaseService } from '../admin/mobile-app-release.service.js';
import { runWithActorChannel } from '../../shared/utils/actor-context.js';
import {
  actorChannelFor,
  mcpCallContextFor,
  runWithMcpCallContext,
} from './mcp-call-context.js';
import { canReviewNonCrmRecordings } from '../../shared/policies/non-crm-recordings.policy.js';
import { IMPORT_LEADS_SCHEMA } from './mcp-upload.schemas.js';
import { IMPORT_LEAD_PRIORITIES } from '../leads/dto/import-leads.dto.js';
import { CreateBroadcastDto } from '../broadcasts/dto/broadcast.dto.js';
import { validateMcpDto } from './mcp-upload.schemas.js';
import { isAgent } from '../../core/auth/rbac/scope.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  EasyStoneLotService,
  type EasyStoneLotAction,
} from '../products/easystone-lot.service.js';
import {
  PRODUCT_FIELD_PRESETS,
  resolveProductFieldSettings,
} from '../products/product-fields-settings.util.js';
import { LeadsService } from '../leads/leads.service.js';
import { LeadStagesService } from '../leads/lead-stages.service.js';
import { LeadEnquiriesService } from '../leads/lead-enquiries.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { ProductsService } from '../products/products.service.js';
import { ProductDiscoveryLabelsService } from '../products/discovery/product-discovery-labels.service.js';
import { CategoriesService } from '../products/categories.service.js';
import { CatalogsService } from '../products/catalogs.service.js';
import { ProductEmbeddingService } from '../products/product-embedding.service.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { McpCoverageExecutor } from './mcp-coverage.executor.js';
import { McpTaskEngineExecutor } from './mcp-task-engine.executor.js';
import { McpRoutingExecutor } from './mcp-routing.executor.js';
import { McpFormsAiExecutor } from './mcp-forms-ai.executor.js';
import { readOpsAi } from '../operations/ai/ops-ai-settings.js';
import { McpAdAiExecutor } from './mcp-ad-ai.executor.js';
import { McpAssistantExecutor } from './mcp-assistant.executor.js';
import { McpAssistantWorkdayExecutor } from './mcp-assistant-workday.executor.js';
import { McpMorningEmExecutor } from './mcp-morning-em.executor.js';
import { McpAiEmployeesExecutor } from './mcp-ai-employees.executor.js';
import { McpBrowserExecutor } from './mcp-browser.executor.js';
import { McpBrowserAdminExecutor } from './mcp-browser-admin.executor.js';
import { MCP_BROWSER_TOOLS } from './mcp-browser.tools.js';
import { MCP_BROWSER_ADMIN_TOOLS } from './mcp-browser-admin.tools.js';
import { MCP_GUIDE_VIDEO_ADMIN_TOOLS } from './mcp-guide-videos.tools.js';
import { McpGuideVideosExecutor } from './mcp-guide-videos.executor.js';
import { McpTradingSourcingExecutor } from './mcp-trading-sourcing.executor.js';
import {
  AI_EMPLOYEES_V2_FLAG,
  resolveActorKind,
} from '../ai-employees/contracts.js';
import {
  BROWSER_EMPLOYEES_READY,
  BROWSER_HANDS_EMPLOYEES_FLAG,
  BROWSER_HANDS_FLAG,
} from '../ai-employees/device/device.constants.js';
import { PolicyGateService } from '../ai-employees/policy/policy-gate.service.js';
import { McpVastuExecutor } from './mcp-vastu.executor.js';
import { McpRecordsExecutor } from './mcp-records.executor.js';
import { MCP_VASTU_TOOLS } from './mcp-vastu.tools.js';
import { vastuEnabled } from '../vastu/vastu-flags.js';
import { McpPitchExecutor } from './mcp-pitch.executor.js';
import { McpCatalogAnalyticsExecutor } from './mcp-catalog-analytics.executor.js';
import { McpBlogExecutor } from './mcp-blog.executor.js';
import { McpAppDomainExecutor } from './mcp-app-domain.executor.js';
import { McpDevAccessExecutor } from './mcp-dev-access.executor.js';
import { McpAppUsageExecutor } from './mcp-app-usage.executor.js';
import { McpCollectionsExecutor } from './mcp-collections.executor.js';
import { McpDashboardDesksExecutor } from './mcp-dashboard-desks.executor.js';
import { McpCustomWidgetsExecutor } from './mcp-custom-widgets.executor.js';
import { McpDesktopPrefsExecutor } from './mcp-desktop-prefs.executor.js';
import { McpOnboardingFlowExecutor } from './mcp-onboarding-flow.executor.js';
import { McpSiteFormsExecutor } from './mcp-site-forms.executor.js';
import { MCP_PITCH_TOOLS } from './mcp-pitch.tools.js';
import { McpPlatformExecutor } from './mcp-platform.executor.js';
import { McpColonyExecutor } from './mcp-colony.executor.js';
import { MCP_PLATFORM_TOOLS } from './mcp-platform.tools.js';
import {
  isModuleOn,
  moduleForMcpTool,
  offGated,
  orgModule,
} from '../admin/org-modules.registry.js';
import { pitchesEnabled } from '../pitches/pitch-flags.js';
import { McpBillingExecutor } from './mcp-billing.executor.js';
import { McpAiCreditsExecutor } from './mcp-ai-credits.executor.js';
import { McpTenantsUsageExecutor } from './mcp-tenants-usage.executor.js';
import { McpAgentRefusalsExecutor } from './mcp-agent-refusals.executor.js';
import { McpAiEvalExecutor } from './mcp-ai-eval.executor.js';
import { McpDiscoveryRepairExecutor } from './mcp-discovery-repair.executor.js';
import { McpCatalogKnowledgeExecutor } from './mcp-catalog-knowledge.executor.js';
import { McpSearchFeedbackExecutor } from './mcp-search-feedback.executor.js';
import { McpDiscoveryV2Executor } from './mcp-discovery-v2.executor.js';
import { McpTruthCardExecutor } from './mcp-truth-card.executor.js';
import { McpDiscoveryMediaExecutor } from './mcp-discovery-media.executor.js';
import { McpConnectedAppsExecutor } from './mcp-connected-apps.executor.js';
import { McpWhatsappStatusExecutor } from './mcp-whatsapp-status.executor.js';
import { McpTradingCloseExecutor } from './mcp-trading-close.executor.js';
import { McpCoreGapsExecutor } from './mcp-core-gaps.executor.js';
import { McpHeygenVideosExecutor } from './mcp-heygen-videos.executor.js';
import { McpHeygenPlanExecutor } from './mcp-heygen-plan.executor.js';
import { McpVideoStudioExecutor } from './mcp-video-studio.executor.js';
import { McpStudioAgentExecutor } from './mcp-studio-agent.executor.js';
import { MCP_STUDIO_AGENT_TOOLS } from './mcp-studio-agent.tools.js';
import { MCP_VIDEO_STUDIO_TOOLS } from './mcp-video-studio.tools.js';
import { MCP_STUDIO_LIBRARY_TOOLS } from './mcp-video-studio-library.tools.js';
import { MCP_STUDIO_REVIEW_TOOLS } from './mcp-video-studio-review.tools.js';
import { MCP_STUDIO_TRANSLATE_TOOLS } from './mcp-video-studio-translate.tools.js';
import { MCP_STUDIO_BACKGROUND_TOOLS } from './mcp-video-studio-background.tools.js';
import { MCP_STUDIO_AUTO_EDIT_TOOLS } from './mcp-video-studio-auto-edit.tools.js';
import { MCP_STUDIO_TRUST_TOOLS } from './mcp-video-studio-trust.tools.js';
import { videoStudioEnabled } from '../video-studio/video-studio-flags.js';
import { McpAvatarVideoExecutor } from './mcp-avatar-video.executor.js';
import { MCP_AVATAR_VIDEO_TOOLS } from './mcp-avatar-video.tools.js';
import { MCP_STUDIO_AVATAR_TOOLS } from './mcp-video-studio-avatars.tools.js';
import { McpSocialCommentsExecutor } from './mcp-social-comments.executor.js';
import { McpSocialSuiteExecutor } from './mcp-social-suite.executor.js';
import { McpSocialPostsExecutor } from './mcp-social-posts.executor.js';
import { McpSocialAiExecutor } from './mcp-social-ai.executor.js';
import { McpSocialGrowthExecutor } from './mcp-social-growth.executor.js';
import { McpMetaAdsManagerExecutor } from './mcp-meta-ads-manager.executor.js';
import { McpCommentAssistExecutor } from './mcp-comment-assist.executor.js';
import { McpLinkedinOutreachExecutor } from './mcp-linkedin-outreach.executor.js';
import { McpProspectingExecutor } from './mcp-prospecting.executor.js';
import { McpAiEmployeeEventsExecutor } from './mcp-ai-employee-events.executor.js';
import { McpSocialAccountsExecutor } from './mcp-social-accounts.executor.js';
import { McpDocumentsExecutor } from './mcp-documents.executor.js';
import { McpCommerceExecutor } from './mcp-commerce.executor.js';
import { McpEmailExecutor } from './mcp-email.executor.js';
import { McpEmailMarketingExecutor } from './mcp-email-marketing.executor.js';
import { McpVendorSuiteExecutor } from './mcp-vendor-suite.executor.js';
import { McpBuyLeadExecutor } from './mcp-buylead.executor.js';
import { McpCaptureHealthExecutor } from './mcp-capture-health.executor.js';
import { McpCaptureSourcesExecutor } from './mcp-capture-sources.executor.js';
import { McpOnboardingExecutor } from './mcp-onboarding.executor.js';
import { McpPlaybooksExecutor } from './mcp-playbooks.executor.js';
import { McpOnboardingAgentExecutor } from './mcp-onboarding-agent.executor.js';
import { McpMemoryExecutor } from './mcp-memory.executor.js';
import { McpLedgerExecutor } from './mcp-ledger.executor.js';
import { McpSalesExecutor } from './mcp-sales.executor.js';
import { McpDataQualityExecutor } from './mcp-data-quality.executor.js';
import { McpSaleLinkingExecutor } from './mcp-sale-linking.executor.js';
import { McpSalesValueExecutor } from './mcp-sales-value.executor.js';
import { McpMetaSignalsExecutor } from './mcp-meta-signals.executor.js';
import { McpCreativeLearningExecutor } from './mcp-creative-learning.executor.js';
import { McpMetaEngineExecutor } from './mcp-meta-engine.executor.js';
import { McpSitePixelExecutor } from './mcp-site-pixel.executor.js';
import { McpMetaAudiencesExecutor } from './mcp-meta-audiences.executor.js';
import { McpLearningExecutor } from './mcp-learning.executor.js';
import { McpReflectorExecutor } from './mcp-reflector.executor.js';
import { McpMoveChooserExecutor } from './mcp-move-chooser.executor.js';
import { McpPolicyExecutor } from './mcp-policy.executor.js';
import { McpCustomerFileExecutor } from './mcp-customer-file.executor.js';
import { McpEpisodesExecutor } from './mcp-episodes.executor.js';
import { McpFollowupsV3Executor } from './mcp-followups-v3.executor.js';
import { McpBrainV3Executor } from './mcp-brain-v3.executor.js';
import { McpCallReportsExecutor } from './mcp-call-reports.executor.js';
import { LeadRoutingService } from '../leads/routing/lead-routing.service.js';
import { CustomDashboardsService } from '../custom-dashboards/custom-dashboards.service.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { AnalyticsService } from '../analytics/analytics.service.js';
import { FollowupsService } from '../followups/followups.service.js';
import { FollowupsMonitorService } from '../followups/followups-monitor.service.js';
import { MissedTaskFallbackService } from '../followups/missed-task-fallback.service.js';
import { NotOnWhatsappTaggerService } from '../followups/not-on-whatsapp-tagger.service.js';
import { FollowupCampaignsService } from '../followups/followup-campaigns.service.js';
import { PersonalTaskRemindersService } from '../tasks/personal-task-reminders.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { TeamService } from '../team/team.service.js';
import { KnowledgeSourcesService } from '../knowledge-sources/knowledge-sources.service.js';
import { EscalationsService } from '../escalations/escalations.service.js';
import { BroadcastsService } from '../broadcasts/broadcasts.service.js';
import { OperationsService } from '../operations/operations.service.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import {
  OpsStockService,
  STOCK_DEFAULT_UNIT,
} from '../operations/forms/stock.service.js';
import { OpsCostingService } from '../operations/costing/ops-costing.service.js';
import { OpsPurchaseOrdersService } from '../operations/forms/purchase-orders.service.js';
import { OpsCostingBookingService } from '../operations/costing/ops-costing-booking.service.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import { WhatsappGroupsService } from '../evolution/services/whatsapp-groups.service.js';
import { MetaAdsDashboardService } from '../meta-ads/meta-ads-dashboard.service.js';
import { MetaAdsConnectionsService } from '../meta-ads/meta-ads-connections.service.js';
import { NurturePlaybookService } from '../nurture/services/nurture-playbook.service.js';
import { NurtureVocabService } from '../nurture/services/nurture-vocab.service.js';
import { WorkTargetsService } from '../work-targets/work-targets.service.js';
import { IndiamartConnectionsService } from '../indiamart/indiamart-connections.service.js';
import { AgentReportsService } from '../agent-reports/agent-reports.service.js';
import { CallRecordingsReportService } from '../agent-reports/call-recordings-report.service.js';
import { AgentHealthService } from '../agent-health/agent-health.service.js';
import { AgentDiagnosticsService } from '../agent-health/agent-diagnostics.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AiRulesService } from '../ai/services/ai-rules.service.js';
import { BusinessRulesService } from '../business-rules/business-rules.service.js';
import { InstagramInstancesService } from '../instagram/services/instagram-instances.service.js';
import { InstagramInsightsService } from '../instagram/services/instagram-insights.service.js';
import { MessengerInstancesService } from '../messenger/services/messenger-instances.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { McpKeysService } from './mcp-keys.service.js';
import { McpOrchestrationService } from './mcp-orchestration.service.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { listMcpToolsForActor } from './mcp-tools.list.js';
import {
  assertMcpScope,
  errorToolResult,
  imageToolResult,
  jsonToolResult,
  requireConfirm,
  type McpActor,
  policyBlockedToolResult,
} from './mcp-tool.util.js';
import { buildMcpMediaDownloadUrl } from './mcp-media-token.util.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { extractStorageKeyFromUrl } from '../../infrastructure/storage/media-url.util.js';
import { CalendarService } from '../calendar/calendar.service.js';
import { parseTypes as parseCalendarTypes } from '../calendar/calendar.controller.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { and, eq, inArray } from 'drizzle-orm';
import { assertOwnerChangeAllowed } from './mcp-owner-guard.js';
import {
  AI_GENERATION_MCP_TOOLS,
  resolveProductMediaSettings,
} from '../products/product-media-settings.util.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { runWithOrgTimezone } from '../../shared/utils/request-timezone.context.js';
import { redactChannelSecretsForMcp } from '../../shared/utils/channel-secrets.util.js';
import { redactSecretArgs } from '../ai/utils/ai-model-settings.util.js';
import { filterListedRules } from '../ai/utils/rule-list-filter.util.js';
import {
  fieldKey,
  listRemoveKeys,
  listReplaceRequested,
  listTouched,
  mergeListArg,
  textKey,
} from './mcp-list-merge.util.js';

import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  creditArgsToUsd,
  creditsView,
  isPlatformMoneyTool,
} from './mcp-credits-view.util.js';
import {
  RECORD_CHANGE_EVENT,
  recordChangeFromTool,
} from '../../infrastructure/realtime/record-change.js';

const MCP_AUDIO_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Tools whose USD a Leadhood Super Admin also sees (next to the credits): the org AI spend caps.
 * Customers only ever get credits.
 */
const SUPER_ADMIN_USD_TOOLS = new Set(['get_ai_spend_cap']);

function withSuperAdminUsd(actor: McpActor, name: string, raw: unknown, data: unknown): unknown {
  if (!actor.superAdmin || !SUPER_ADMIN_USD_TOOLS.has(name)) return data;
  if (!raw || typeof raw !== 'object' || !data || typeof data !== 'object') return data;
  const usd = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([k]) => /usd/i.test(k)),
  );
  return { ...(data as Record<string, unknown>), superAdminUsd: usd };
}

@Injectable()
export class McpExecutorService {
  private readonly logger = new Logger(McpExecutorService.name);

  constructor(
    private readonly keys: McpKeysService,
    private readonly leads: LeadsService,
    private readonly stages: LeadStagesService,
    private readonly enquiries: LeadEnquiriesService,
    private readonly inbox: InboxService,
    private readonly customers: CustomersService,
    private readonly products: ProductsService,
    private readonly categories: CategoriesService,
    private readonly easyStoneLots: EasyStoneLotService,
    private readonly catalogs: CatalogsService,
    private readonly analytics: AnalyticsService,
    private readonly followups: FollowupsService,
    private readonly followupMonitor: FollowupsMonitorService,
    private readonly missedTaskFallback: MissedTaskFallbackService,
    private readonly notOnWhatsappTagger: NotOnWhatsappTaggerService,
    private readonly followupCampaigns: FollowupCampaignsService,
    private readonly tasks: EscalationTaskService,
    private readonly personalReminders: PersonalTaskRemindersService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly mobileRelease: MobileAppReleaseService,
    private readonly team: TeamService,
    private readonly knowledge: KnowledgeSourcesService,
    private readonly escalations: EscalationsService,
    private readonly broadcasts: BroadcastsService,
    private readonly operations: OperationsService,
    private readonly opsForms: OpsFormsService,
    private readonly opsStock: OpsStockService,
    private readonly opsPurchaseOrders: OpsPurchaseOrdersService,
    private readonly opsCosting: OpsCostingService,
    private readonly opsCostBooking: OpsCostingBookingService,
    private readonly whatsapp: WhatsappInstancesService,
    private readonly whatsappGroups: WhatsappGroupsService,
    private readonly metaDashboard: MetaAdsDashboardService,
    private readonly metaConnections: MetaAdsConnectionsService,
    private readonly nurturePlaybooks: NurturePlaybookService,
    private readonly nurtureVocab: NurtureVocabService,
    private readonly workTargets: WorkTargetsService,
    private readonly indiamart: IndiamartConnectionsService,
    private readonly agentReports: AgentReportsService,
    private readonly recordingsReport: CallRecordingsReportService,
    private readonly agentHealth: AgentHealthService,
    private readonly agentDiagnostics: AgentDiagnosticsService,
    private readonly notifications: NotificationsService,
    private readonly approvals: ApprovalsService,
    private readonly aiRules: AiRulesService,
    private readonly businessRules: BusinessRulesService,
    private readonly instagram: InstagramInstancesService,
    private readonly messenger: MessengerInstancesService,
    private readonly aiCore: AiCoreService,
    private readonly storage: StorageService,
    private readonly calendar: CalendarService,
    private readonly orchestration: McpOrchestrationService,
    private readonly database: DatabaseService,
    private readonly productEmbedding: ProductEmbeddingService,
    private readonly organizations: OrganizationsService,
    private readonly coverage: McpCoverageExecutor,
    private readonly dashboards: CustomDashboardsService,
    private readonly taskEngine: McpTaskEngineExecutor,
    private readonly routingTools: McpRoutingExecutor,
    private readonly formsAiTools: McpFormsAiExecutor,
    private readonly assistantTools: McpAssistantExecutor,
    private readonly vastuTools: McpVastuExecutor,
    private readonly recordsTools: McpRecordsExecutor,
    private readonly pitchTools: McpPitchExecutor,
    private readonly catalogAnalyticsTools: McpCatalogAnalyticsExecutor,
    private readonly blogTools: McpBlogExecutor,
    private readonly appDomainTools: McpAppDomainExecutor,
    private readonly devAccessTools: McpDevAccessExecutor,
    private readonly appUsageTools: McpAppUsageExecutor,
    private readonly collectionsTools: McpCollectionsExecutor,
    private readonly dashboardDeskTools: McpDashboardDesksExecutor,
    private readonly customWidgetTools: McpCustomWidgetsExecutor,
    private readonly desktopPrefsTools: McpDesktopPrefsExecutor,
    private readonly siteFormsTools: McpSiteFormsExecutor,
    private readonly billingTools: McpBillingExecutor,
    private readonly aiCreditsTools: McpAiCreditsExecutor,
    private readonly tenantsUsageTools: McpTenantsUsageExecutor,
    private readonly platformTools: McpPlatformExecutor,
    private readonly colonyTools: McpColonyExecutor,
    private readonly connectedAppsTools: McpConnectedAppsExecutor,
    private readonly whatsappStatusTools: McpWhatsappStatusExecutor,
    private readonly tradingCloseTools: McpTradingCloseExecutor,
    private readonly coreGapsTools: McpCoreGapsExecutor,
    private readonly heygenVideoTools: McpHeygenVideosExecutor,
    private readonly heygenPlanTools: McpHeygenPlanExecutor,
    private readonly videoStudioTools: McpVideoStudioExecutor,
    private readonly studioAgentTools: McpStudioAgentExecutor,
    private readonly avatarVideoTools: McpAvatarVideoExecutor,
    private readonly socialCommentTools: McpSocialCommentsExecutor,
    private readonly socialSuiteTools: McpSocialSuiteExecutor,
    private readonly socialPostTools: McpSocialPostsExecutor,
    private readonly socialAiTools: McpSocialAiExecutor,
    private readonly socialGrowthTools: McpSocialGrowthExecutor,
    private readonly metaAdsManagerTools: McpMetaAdsManagerExecutor,
    private readonly commentAssistTools: McpCommentAssistExecutor,
    private readonly linkedinOutreachTools: McpLinkedinOutreachExecutor,
    private readonly prospectingTools: McpProspectingExecutor,
    private readonly aiEmployeeEventTools: McpAiEmployeeEventsExecutor,
    private readonly socialAccountTools: McpSocialAccountsExecutor,
    private readonly documentTools: McpDocumentsExecutor,
    private readonly commerceTools: McpCommerceExecutor,
    private readonly emailTools: McpEmailExecutor,
    private readonly emailMarketingTools: McpEmailMarketingExecutor,
    private readonly vendorSuiteTools: McpVendorSuiteExecutor,
    private readonly buyLeadTools: McpBuyLeadExecutor,
    private readonly captureHealthTools: McpCaptureHealthExecutor,
    private readonly captureSourcesTools: McpCaptureSourcesExecutor,
    private readonly onboardingTools: McpOnboardingExecutor,
    private readonly playbookTools: McpPlaybooksExecutor,
    private readonly onboardingAgentTools: McpOnboardingAgentExecutor,
    private readonly memoryTools: McpMemoryExecutor,
    private readonly ledgerTools: McpLedgerExecutor,
    private readonly salesTools: McpSalesExecutor,
    // Data health, package S4 (mcp-data-quality.executor.ts → modules/data-quality).
    private readonly dataQualityTools: McpDataQualityExecutor,
    private readonly saleLinkingTools: McpSaleLinkingExecutor,
    private readonly salesValueTools: McpSalesValueExecutor,
    private readonly metaSignalsTools: McpMetaSignalsExecutor,
    // Creative learning, package M3 (mcp-creative-learning.executor.ts → modules/meta-ads/creative-learning).
    private readonly creativeLearningTools: McpCreativeLearningExecutor,
    // Meta engine, package M4 (mcp-meta-engine.executor.ts → modules/meta-engine).
    private readonly metaEngineTools: McpMetaEngineExecutor,
    private readonly sitePixelTools: McpSitePixelExecutor,
    private readonly metaAudiencesTools: McpMetaAudiencesExecutor,
    private readonly learningTools: McpLearningExecutor,
    // Reflector, lesson tests, simulated customers, chat brain v3 P12 (mcp-reflector.executor.ts).
    private readonly reflectorTools: McpReflectorExecutor,
    // Move chooser, chat brain v3 P13 (mcp-move-chooser.executor.ts).
    private readonly moveChooserTools: McpMoveChooserExecutor,
    private readonly policyTools: McpPolicyExecutor,
    private readonly customerFileTools: McpCustomerFileExecutor,
    private readonly episodesTools: McpEpisodesExecutor,
    private readonly followupsV3Tools: McpFollowupsV3Executor,
    private readonly callReportTools: McpCallReportsExecutor,
    private readonly leadRouting: LeadRoutingService,
    private readonly instagramInsights: InstagramInsightsService,
    @Optional()
    private readonly assistantWorkdayTools?: McpAssistantWorkdayExecutor,
    @Optional()
    private readonly aiEmployeesTools?: McpAiEmployeesExecutor,
    @Optional()
    private readonly policyGate?: PolicyGateService,
    @Optional()
    private readonly browserTools?: McpBrowserExecutor,
    @Optional()
    private readonly browserAdminTools?: McpBrowserAdminExecutor,
    @Optional()
    private readonly adAiTools?: McpAdAiExecutor,
    @Optional()
    private readonly discoveryLabels?: ProductDiscoveryLabelsService,
    @Optional()
    private readonly events?: EventEmitter2,
    // Super Admin onboarding flow (mcp-onboarding-flow.executor.ts).
    @Optional()
    private readonly onboardingFlowTools?: McpOnboardingFlowExecutor,
    // "How it works" guide videos (mcp-guide-videos.executor.ts).
    @Optional()
    private readonly guideVideoTools?: McpGuideVideosExecutor,
    // Trading desk part A (mcp-trading-sourcing.executor.ts).
    @Optional()
    private readonly tradingSourcingTools?: McpTradingSourcingExecutor,
    // Super admin: AI Agent refusals log (mcp-agent-refusals.executor.ts).
    @Optional()
    private readonly agentRefusalTools?: McpAgentRefusalsExecutor,
    // AI test results: golden-set evaluations (mcp-ai-eval.executor.ts).
    @Optional()
    private readonly aiEvalTools?: McpAiEvalExecutor,
    // Discovery data repair: re-embed, dead vectors, colour tidy (mcp-discovery-repair.executor.ts).
    @Optional()
    private readonly discoveryRepairTools?: McpDiscoveryRepairExecutor,
    // Chat brain v3, P4 (mcp-brain-v3.executor.ts → BrainV3SettingsService).
    @Optional()
    private readonly brainV3Tools?: McpBrainV3Executor,
    // Catalog knowledge: not-stocked names, aliases, fit rules (mcp-catalog-knowledge.executor.ts).
    @Optional()
    private readonly catalogKnowledgeTools?: McpCatalogKnowledgeExecutor,
    // Teach product search: feedback, corrections queue, teaching (mcp-search-feedback.executor.ts).
    @Optional()
    private readonly searchFeedbackTools?: McpSearchFeedbackExecutor,
    // Product truth cards (mcp-truth-card.executor.ts).
    @Optional()
    private readonly truthCardTools?: McpTruthCardExecutor,
    // Discovery engine v2: photo / voice note / video (mcp-discovery-media.executor.ts).
    @Optional()
    private readonly discoveryMediaTools?: McpDiscoveryMediaExecutor,
    // Product search engine v2 (mcp-discovery-v2.executor.ts).
    @Optional()
    private readonly discoveryV2Tools?: McpDiscoveryV2Executor,
    @Optional()
    private readonly morningEmTools?: McpMorningEmExecutor,
  ) {
    // Optional only to keep the module graph acyclic: a missing gate must be loud, never silent.
    if (!this.policyGate)
      this.logger.error(
        'PolicyGateService is not wired into McpExecutorService: AI Employees v2 gate is OFF',
      );
  }

  /** Tools this org switched off (e.g. AI photo generation) — hidden from tools/list and refused. */
  async hiddenTools(actor: McpActor): Promise<Set<string>> {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, actor.organizationId))
      .limit(1);
    return this.hiddenToolsForSettings(
      actor,
      org?.settings as Record<string, unknown> | undefined,
    );
  }

  /**
   * Tools a multi-organization connection can list: hidden only when hidden in EVERY organization it
   * can act in. A module that is on in just one organization (e.g. Digital pitches in Leadhood's own
   * workspace) must still be listed, or a client whose default organization is another one can never
   * call it with `organization`. Each call is still checked against its target organization.
   */
  async hiddenToolsAcross(
    actor: McpActor,
    organizationIds: string[],
  ): Promise<Set<string>> {
    const ids = [...new Set([actor.organizationId, ...organizationIds])];
    if (ids.length <= 1) return this.hiddenTools(actor);
    const rows = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(inArray(organizations.id, ids));
    if (!rows.length) return this.hiddenTools(actor);
    const perOrg: Set<string>[] = [];
    for (const row of rows)
      perOrg.push(
        await this.hiddenToolsForSettings(
          actor,
          row.settings as Record<string, unknown> | undefined,
        ),
      );
    const [first, ...rest] = perOrg;
    return new Set<string>(
      [...first].filter((name) => rest.every((s) => s.has(name))),
    );
  }

  private async hiddenToolsForSettings(
    actor: McpActor,
    settings: Record<string, unknown> | undefined,
  ): Promise<Set<string>> {
    const media = resolveProductMediaSettings(settings?.productMedia);
    const hidden = new Set<string>(
      media.aiGenerationEnabled ? [] : AI_GENERATION_MCP_TOOLS,
    );
    // Vastu Map tools only for organizations with the module on (Super Admin → Organization → Modules).
    if (!vastuEnabled(settings))
      for (const t of MCP_VASTU_TOOLS) hidden.add(t.name);
    // Digital pitches only for organizations with the module on (Leadhood's own sales workspace).
    if (!pitchesEnabled(settings))
      for (const t of MCP_PITCH_TOOLS) hidden.add(t.name);
    // AI + Human Video Studio only for organizations a Super Admin switched it on for (off by default).
    if (!videoStudioEnabled(settings))
      for (const t of [
        ...MCP_VIDEO_STUDIO_TOOLS,
        ...MCP_STUDIO_LIBRARY_TOOLS,
        ...MCP_STUDIO_REVIEW_TOOLS,
        ...MCP_STUDIO_TRANSLATE_TOOLS,
        ...MCP_STUDIO_AGENT_TOOLS,
        ...MCP_STUDIO_BACKGROUND_TOOLS,
        ...MCP_STUDIO_AUTO_EDIT_TOOLS,
        ...MCP_STUDIO_TRUST_TOOLS,
      ])
        hidden.add(t.name);
    // Its avatar mode needs the studio AND the avatar module on (both Super Admin, both off by default).
    if (
      !videoStudioEnabled(settings) ||
      !isModuleOn(settings, 'videoStudioAvatar')
    )
      for (const t of [...MCP_AVATAR_VIDEO_TOOLS, ...MCP_STUDIO_AVATAR_TOOLS])
        hidden.add(t.name);
    // Browser hands (WS8): only with the module on (an unregistered key counts as off); the browser_*
    // hands only for a browser task's run (extension) or an AI employee, never in an outside list.
    // The module needs AI Employees v2 on too (DeviceAccessService.orgState). AI employees see the
    // browser_* hands only once they are switched on for them (code switch + module).
    const browserOn =
      !!orgModule(BROWSER_HANDS_FLAG) &&
      isModuleOn(settings, AI_EMPLOYEES_V2_FLAG) &&
      isModuleOn(settings, BROWSER_HANDS_FLAG);
    const employeesBrowserOn =
      browserOn &&
      BROWSER_EMPLOYEES_READY &&
      !!orgModule(BROWSER_HANDS_EMPLOYEES_FLAG) &&
      isModuleOn(settings, BROWSER_HANDS_EMPLOYEES_FLAG);
    const kind = resolveActorKind(actor);
    for (const t of MCP_BROWSER_TOOLS)
      if (
        !browserOn ||
        !(
          kind === 'extension' ||
          (kind === 'ai_employee' && employeesBrowserOn)
        )
      )
        hidden.add(t.name);
    if (!browserOn) for (const t of MCP_BROWSER_ADMIN_TOOLS) hidden.add(t.name);
    // Areas switched off for the org (colony workspaces, Super Admin → Modules): their tools go.
    const off = new Set(offGated(settings).map((m) => m.key));
    if (off.size) {
      for (const t of MCP_TOOLS) {
        const owner = moduleForMcpTool(t.name);
        if (owner && off.has(owner.key)) hidden.add(t.name);
      }
    }
    return hidden;
  }

  /** tools/list for this actor: scopes, minus tools the org switched off. */
  async visibleTools(actor: McpActor, organizationIds: string[] = []) {
    const hidden = await this.hiddenToolsAcross(actor, organizationIds);
    // The Capture extension's key sees only the tools the extension calls.
    for (const t of MCP_TOOLS)
      if (!captureToolAllowed(actor.clientType, t.name)) hidden.add(t.name);
    // Platform tools (create_organization, module switches) only on a Super Admin connection.
    if (!actor.superAdmin)
      for (const t of [...MCP_PLATFORM_TOOLS, ...MCP_GUIDE_VIDEO_ADMIN_TOOLS])
        hidden.add(t.name);
    return listMcpToolsForActor(actor).filter((t) => !hidden.has(t.name));
  }

  /** A successful write → one `record.changed` (live dashboards / widgets). Never fails the call. */
  private emitRecordChange(
    actor: McpActor,
    name: string,
    def: { annotations?: { readOnlyHint?: boolean } },
    args: Record<string, unknown>,
    result: unknown,
  ) {
    if (!this.events || def.annotations?.readOnlyHint === true) return;
    try {
      const change = recordChangeFromTool({
        organizationId: actor.organizationId,
        userId: actor.userId || null,
        name,
        readOnly: false,
        args,
        result,
      });
      if (change) this.events.emit(RECORD_CHANGE_EVENT, change);
    } catch (e) {
      this.logger.debug(
        `record change skipped for ${name}: ${(e as Error).message}`,
      );
    }
  }

  async call(actor: McpActor, name: string, args: Record<string, unknown>) {
    const started = Date.now();
    const def = MCP_TOOLS.find((t) => t.name === name);
    if (!def) return errorToolResult(`Unknown tool: ${name}`);
    if (!captureToolAllowed(actor.clientType, name)) {
      return errorToolResult(
        `"${name}" is not open to the Leadhood Capture extension's sign-in. Use a Live Connect AI connection.`,
      );
    }
    const owner = moduleForMcpTool(name);
    // tools/list on a multi-org connection shows tools that are on in any of its organizations, so
    // every call is checked against the organization it acts in.
    if ((await this.hiddenTools(actor)).has(name)) {
      if (owner && !AI_GENERATION_MCP_TOOLS.has(name)) {
        return errorToolResult(
          `${owner.label} is turned off for this organization (module "${owner.key}"). A Leadhood Super Admin can turn it on.`,
        );
      }
      if (AI_GENERATION_MCP_TOOLS.has(name)) {
        return errorToolResult(
          'AI photo generation is turned off for this organization (AI Orchestration → Product Photos). Photos can still be uploaded with upload_product_media.',
        );
      }
      return errorToolResult(
        `"${name}" is not available in this organization: its module is turned off there. Pass organization for a workspace where it is on (list_organizations), or ask a Leadhood Super Admin to turn the module on.`,
      );
    }
    // Who is calling and what a person approved (AI Employees v2 plan §4): read by requireConfirm,
    // the policy gate and nested calls.
    const callCtx = mcpCallContextFor(actor, name);
    // Super Admin gate (MCP) session: every change and every Super Admin tool call is audited.
    if (
      actor.superAdminElevationId &&
      (!def.annotations?.readOnlyHint || this.platformTools.handles(name))
    ) {
      void this.platformTools.auditGateCall(actor, name);
    }
    try {
      if (def.scope) assertMcpScope(actor, def.scope);
      // AI Employees v2 policy gate (tiers, grants, limits, holds, journal). Cheap for every caller
      // that is not an AI employee.
      const policy = await runWithMcpCallContext(callCtx, () =>
        this.policyGate?.check(actor, name, args || {}),
      );
      if (policy && policy.outcome !== 'allow') {
        return policyBlockedToolResult(policy, name);
      }
      // Org timezone context — reports and "today" in MCP tools use the org's day.
      const timeZone = await loadOrgTimezone(
        this.database.db,
        actor.organizationId,
      );
      // Records written by this tool say it came through MCP (and which client), and which
      // employee run step caused them.
      // Customers see AI money only as credits: credit caps / confirmations in, credits out.
      const keepsUsd = this.keepsUsd(name, def.description);
      const rate = keepsUsd ? 0 : await this.creditsPerUsd();
      const callArgs = creditArgsToUsd(args || {}, rate);
      const raw = await runWithActorChannel(actorChannelFor(actor), () =>
        runWithMcpCallContext(callCtx, () =>
          runWithOrgTimezone(timeZone, () =>
            this.dispatch(actor, name, callArgs),
          ),
        ),
      );
      const data = keepsUsd
        ? raw
        : withSuperAdminUsd(actor, name, raw, creditsView(raw, rate, name));
      await this.keys.logAudit({
        organizationId: actor.organizationId,
        apiKeyId: actor.apiKeyId,
        toolName: name,
        arguments: this.auditArgs(actor, args),
        success: true,
        durationMs: Date.now() - started,
      });
      this.emitRecordChange(actor, name, def, args || {}, data);
      // The picture goes out as an MCP image block, so the caller's AI can look at it.
      if (name === 'get_whatsapp_group_message_image' || name === 'get_whatsapp_group_message_images') {
        return imageToolResult(data);
      }
      // Audio payloads must not be truncated mid-base64.
      if (name === 'get_call_recording') {
        return jsonToolResult(data, 25_000_000, { maxStringLength: 0 });
      }
      // The AI edits dashboard HTML from this text — never cut it.
      if (name === 'get_custom_dashboard') {
        return jsonToolResult(data, 4_000_000, { maxStringLength: 0 });
      }
      return jsonToolResult(data);
    } catch (err: any) {
      this.logger.warn(`MCP ${name} failed: ${err?.message}`);
      await this.keys.logAudit({
        organizationId: actor.organizationId,
        apiKeyId: actor.apiKeyId,
        toolName: name,
        arguments: this.auditArgs(actor, args),
        success: false,
        errorMessage: err?.message,
        durationMs: Date.now() - started,
      });
      return errorToolResult(err?.message || 'Tool failed');
    }
  }

  /** Super Admin / Leadhood-only tools keep their USD (platform cost audit, vendor prices). */
  private keepsUsd(name: string, description: string | undefined): boolean {
    if (isPlatformMoneyTool(description)) return true;
    return [...MCP_PLATFORM_TOOLS, ...MCP_GUIDE_VIDEO_ADMIN_TOOLS].some(
      (t) => t.name === name,
    );
  }

  /** Credits per USD of AI cost (0 = unknown: answers stay as they are). */
  private async creditsPerUsd(): Promise<number> {
    try {
      const rate = await this.aiCore.estimateCredits(1);
      return Number.isFinite(rate) && rate > 0 ? rate : 0;
    } catch {
      return 0;
    }
  }

  /** The AI Agent has no API key: its rows name it and the member (agent impact view). */
  private auditArgs(actor: McpActor, args: Record<string, unknown>) {
    const safe = this.safeArgs(args);
    if (actor.viaSuperAdmin) {
      // Logged in the target org's MCP log as "Super Admin via MCP".
      return { ...safe, _via: 'super_admin_mcp', _userId: actor.userId };
    }
    return actor.clientType === 'assistant'
      ? { ...safe, _via: 'assistant', _userId: actor.userId }
      : safe;
  }

  private safeArgs(args: Record<string, unknown>) {
    // API keys (update_ai_model_settings) and any other secret never reach the audit log.
    const copy = redactSecretArgs({ ...(args || {}) });
    delete copy.content;
    delete copy.plannedMessage;
    delete copy.messageBody;
    if (Array.isArray(copy.rows)) {
      copy.rowCount = copy.rows.length;
      delete copy.rows;
    }
    delete copy.fileData;
    if (Array.isArray(copy.files)) {
      copy.fileCount = copy.files.length;
      delete copy.files;
    }
    return copy;
  }

  /** Org setting (Operations AI): list only core tools + find_tools / use_tool for every client. */
  async wantsCompactTools(actor: McpActor): Promise<boolean> {
    const org = actor.homeOrganizationId || actor.organizationId;
    if (!org) return false;
    try {
      return (await readOpsAi(this.database.db, org)).mcpToolMode === 'compact';
    } catch {
      return false;
    }
  }

  private scope(actor: McpActor) {
    return { userId: actor.userId, role: actor.role };
  }

  /** metadata from an MCP client: a plain object, null values dropped. */
  private productMetadata(raw: unknown): Record<string, unknown> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new BadRequestException('metadata must be an object');
    }
    return Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).filter(
        ([, v]) => v !== null && v !== undefined,
      ),
    );
  }

  private str(args: Record<string, unknown>, key: string) {
    const v = args[key];
    return v == null ? undefined : textOf(v);
  }

  private num(args: Record<string, unknown>, key: string) {
    const v = args[key];
    if (v == null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }

  private rec(args: Record<string, unknown>, key: string) {
    const v = args[key];
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    return v as Record<string, unknown>;
  }

  private dashboardRoles(args: Record<string, unknown>) {
    if (!Array.isArray(args.visibleToRoles)) return undefined;
    return (args.visibleToRoles as unknown[])
      .map(String)
      .filter((r) => r === 'manager' || r === 'agent');
  }

  private dashboardUserIds(args: Record<string, unknown>) {
    if (!Array.isArray(args.visibleToUserIds)) return undefined;
    return (args.visibleToUserIds as unknown[]).map(String).filter(Boolean);
  }

  private async dispatch(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const org = actor.organizationId;
    const scope = this.scope(actor);
    if (
      [
        'list_broadcasts',
        'create_broadcast',
        'start_broadcast',
        'pause_broadcast',
        'cancel_broadcast',
      ].includes(name) &&
      isAgent(actor.role)
    )
      throw new ForbiddenException('Agents cannot manage broadcasts');

    switch (name) {
      case 'list_capabilities': {
        const byName = new Map(MCP_TOOLS.map((t) => [t.name, t]));
        const all = (await this.visibleTools(actor)).map((t) => ({
          name: t.name,
          scope: byName.get(t.name)?.scope || 'always',
          description: t.description,
        }));
        const moduleOf = (scope: string) => scope.split('.')[0] || 'general';
        const wanted = this.str(args, 'module')?.trim().toLowerCase();
        if (!wanted) {
          // Index only: module names and tool names, a few KB instead of every description.
          const modules: Record<string, string[]> = {};
          for (const t of all) (modules[moduleOf(t.scope)] ??= []).push(t.name);
          return {
            count: all.length,
            modules,
            next: 'Call list_capabilities with module=<name> for descriptions, or find_tools with a few words.',
          };
        }
        const tools = all.filter((t) => moduleOf(t.scope) === wanted);
        return {
          clients:
            'Claude and ChatGPT can stay connected at the same time, plus Gemini, Perplexity, Cursor, Copilot, Windsurf, JetBrains, or any other MCP client — each uses its own API key.',
          count: tools.length,
          source: 'tools/list',
          tools,
        };
      }

      case 'get_lead_import_options': {
        const canReadSegments = hasMcpScope(actor.scopes, 'nurture.read');
        const canReadTeam = hasMcpScope(actor.scopes, 'team.read');
        const [stages, segments, assignees, tags] = await Promise.all([
          this.stages.findAll(org),
          canReadSegments
            ? this.nurtureVocab.findAllSegments(org)
            : Promise.resolve(null),
          canReadTeam ? this.team.listUsers(org, scope) : Promise.resolve(null),
          this.leads.listTags(org, scope),
        ]);
        const orchestration = await this.leads.getImportOrchestrationOptions(
          org,
          this.str(args, 'stageId'),
          args.asCustomer === true,
          canReadSegments,
        );
        return {
          orchestration,
          stages,
          segments,
          assignees,
          tags,
          priorities: [...IMPORT_LEAD_PRIORITIES],
          defaultPriority: 'medium',
          priorityPrecedence: 'row.priority > batch.priority > medium',
          permissionsRequired: [
            !canReadSegments && 'nurture.read',
            !canReadTeam && 'team.read',
          ].filter(Boolean),
          fieldDefinitions: IMPORT_LEADS_SCHEMA.properties,
          nativeRowFields: Object.keys(
            IMPORT_LEADS_SCHEMA.properties.rows.items.properties,
          ).filter((k) => k !== 'extraFields'),
          batchOnlyFields: [
            'stageId',
            'segmentId',
            'assignedUserId',
            'assigneeUserIds',
            'assignmentMode',
            'assignStrategy',
            'asCustomer',
          ],
          unsupportedNativeImportFields: [
            'tags',
            'value',
            'source',
            'aiMemory',
            'intentIds',
            'engagementStatusId',
          ],
          guidance:
            'Reuse configured segment labels; stage IDs and assignee IDs must come from current permitted lists. priority is a fixed Leadhood enum, not an org-configured list. Use orchestration.stageFields/fieldsBySegment to map current qualification values into rows[].facts; exact key/label matches in extraFields are also promoted. Other supplied columns remain supplemental. Current facts are stored in lead_states.facts; legacy extraction mirrors are internal. Group different stages/assignees/customer status into separate batches. Agent callers import into their own assignment. Unmatched segment labels create new segments; only use when a new type is intended.',
          limits: {
            rowsPerCall: 10000,
            recommendedRowsPerCall: 1000,
            extraFieldsPerRow: 40,
            extraFieldKeyLength: 80,
            extraFieldValueLength: 2000,
          },
        };
      }

      case 'search_leads':
        return this.leads.findAll(
          org,
          {
            search: this.str(args, 'search'),
            stageId: this.str(args, 'stageId'),
            assignedUserId: this.str(args, 'assignedUserId'),
            tag: this.str(args, 'tag'),
            page: this.num(args, 'page') || 1,
            limit: Math.min(this.num(args, 'limit') || 20, 50),
            startDate: this.str(args, 'startDate'),
            endDate: this.str(args, 'endDate'),
            leadType: this.str(args, 'leadType'),
            segmentId: this.str(args, 'segmentId'),
            segmentClassificationStatus: this.str(
              args,
              'segmentClassificationStatus',
            ),
            segmentReview: this.str(args, 'segmentReview'),
            filledFormId: this.str(args, 'filledFormId'),
          },
          scope,
        );
      case 'get_lead':
        return this.leads.findOne(org, this.str(args, 'leadId')!, scope);
      case 'create_lead': {
        const assignedUserId = this.str(args, 'assignedUserId');
        const created: any = await this.leads.create(
          org,
          actor.userId,
          {
            name: this.str(args, 'name')!,
            phone: this.str(args, 'phone'),
            email: this.str(args, 'email'),
            company: this.str(args, 'company'),
            stageId: this.str(args, 'stageId'),
            assignedUserId,
            tags: Array.isArray(args.tags)
              ? (args.tags as string[])
              : undefined,
            priority: this.str(args, 'priority') as any,
          },
          scope,
        );
        // No agent picked → Lead Routing Rules decide (same as the app).
        if (created?.id && !assignedUserId && actor.role !== 'agent') {
          const routed = await this.leadRouting.onLeadCreated(org, created.id);
          if (routed)
            return { ...created, assignedUserId: routed, routedByRule: true };
        }
        return created;
      }
      case 'update_lead': {
        const leadId = this.str(args, 'leadId')!;
        const { leadId: _id, confirm: _confirm, ...rest } = args;
        if (rest.assignedUserId !== undefined)
          await assertOwnerChangeAllowed(this.database.db, org, name, args, {
            leadIds: [leadId],
            userId: (rest.assignedUserId as string) || null,
          });
        return this.leads.update(org, actor.userId, leadId, rest, scope);
      }
      case 'delete_lead':
        requireConfirm(args, 'delete_lead');
        return this.leads.remove(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          scope,
        );
      case 'assign_lead':
        await assertOwnerChangeAllowed(this.database.db, org, name, args, {
          leadIds: [this.str(args, 'leadId')!],
          userId: this.str(args, 'userId') || null,
        });
        return this.leads.assign(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          { userId: this.str(args, 'userId') || null },
          scope,
        );
      case 'add_lead_note':
        return this.leads.addNote(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          { content: this.str(args, 'content')! },
          scope,
        );
      case 'log_lead_call':
        return this.leads.logCallActivity(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          {
            summary: this.str(args, 'summary'),
            durationSeconds: this.num(args, 'durationSeconds'),
            callDirection: this.str(args, 'callDirection'),
          },
          scope,
        );
      case 'set_lead_ai_status':
        return this.leads.updateAiStatus(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          { aiStatus: this.str(args, 'aiStatus') as any },
          scope,
        );
      case 'block_lead':
        return this.leads.blockContact(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          scope,
        );
      case 'mark_lead_customer':
        // S3: with the sales ledger on, the AI asks the user for the amount (or the user skips it).
        await this.salesTools.assertSaleValueChoice(org, args);
        return this.leads.markAsCustomer(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          scope,
          typeof args.saleValue === 'number' ? args.saleValue : undefined,
          { valueSkipped: args.valueSkipped === true },
        );
      case 'list_lead_tags':
        return this.leads.listTags(org, scope);
      case 'list_lead_stages':
        return this.stages.findAll(org);
      case 'create_lead_stage':
        // Changing the pipeline is owner / admin / manager, as on the web (lead-stages controller).
        this.coverage.requirePermission(actor, Permission.MANAGE_WORKFLOWS);
        return this.stages.create(org, {
          name: this.str(args, 'name')!,
          slug: this.str(args, 'slug'),
          color: this.str(args, 'color'),
          kind: this.str(args, 'kind') as any,
          exitCriteria: Array.isArray(args.exitCriteria)
            ? (args.exitCriteria as any)
            : undefined,
          handoffToHuman:
            typeof args.handoffToHuman === 'boolean'
              ? args.handoffToHuman
              : undefined,
          autoAdvanceToStageId:
            args.autoAdvanceToStageId === undefined
              ? undefined
              : this.str(args, 'autoAdvanceToStageId') || null,
          aiInstructions:
            args.aiInstructions === undefined
              ? undefined
              : this.str(args, 'aiInstructions') || null,
        });
      case 'update_lead_stage': {
        // Changing the pipeline is owner / admin / manager, as on the web (lead-stages controller).
        this.coverage.requirePermission(actor, Permission.MANAGE_WORKFLOWS);
        const stageId = this.str(args, 'stageId')!;
        // Exit criteria merge by key (mcp-list-merge.util.ts); listRemove / listReplace for the rest.
        const exitCriteria = listTouched(args, 'exitCriteria')
          ? mergeListArg(
              args,
              'exitCriteria',
              ((
                (await this.stages.findAll(org)) as Array<{
                  id: string;
                  exitCriteria?: unknown;
                }>
              ).find((s) => s.id === stageId)?.exitCriteria ?? []) as Array<
                Record<string, unknown>
              >,
              fieldKey('key'),
            )
          : undefined;
        return this.stages.update(org, stageId, {
          name: this.str(args, 'name'),
          color: this.str(args, 'color'),
          kind: this.str(args, 'kind') as any,
          exitCriteria: exitCriteria as any,
          handoffToHuman:
            typeof args.handoffToHuman === 'boolean'
              ? args.handoffToHuman
              : undefined,
          autoAdvanceToStageId:
            args.autoAdvanceToStageId === undefined
              ? undefined
              : this.str(args, 'autoAdvanceToStageId') || null,
          aiInstructions:
            args.aiInstructions === undefined
              ? undefined
              : this.str(args, 'aiInstructions') || null,
        });
      }
      case 'delete_lead_stage':
        // Changing the pipeline is owner / admin / manager, as on the web (lead-stages controller).
        this.coverage.requirePermission(actor, Permission.MANAGE_WORKFLOWS);
        requireConfirm(args, 'delete_lead_stage');
        return this.stages.remove(org, this.str(args, 'stageId')!);
      // AI orchestration configuration (§10ax) — see mcp-orchestration.tools.ts.
      case 'get_ai_orchestration_guide':
      case 'get_ai_orchestration_status':
      case 'get_ai_orchestration_settings':
      case 'get_business_identity':
      case 'update_business_identity':
      case 'get_lead_fields':
      case 'update_lead_fields':
      case 'list_customer_types':
      case 'create_customer_type':
      case 'update_customer_type':
      case 'list_template_offers':
      case 'create_template_offer':
      case 'update_template_offer':
      case 'delete_template_offer':
      case 'create_ai_behavior_rule':
      case 'update_ai_behavior_rule':
      case 'delete_ai_behavior_rule':
      case 'create_pricing_rule':
      case 'update_pricing_rule':
      case 'delete_pricing_rule':
      case 'get_negotiation_authority':
      case 'update_negotiation_authority':
      case 'list_escalation_rules':
      case 'create_escalation_rule':
      case 'update_escalation_rule':
      case 'delete_escalation_rule':
      case 'upsert_objection_playbook':
      case 'delete_objection_playbook':
      case 'create_custom_intent':
      case 'update_custom_intent':
      case 'delete_custom_intent':
        return this.orchestration.run(actor, name, args);
      case 'update_ai_orchestration_settings': {
        const threshold = this.num(args, 'highValueDealThreshold');
        if (threshold !== undefined) {
          await this.aiCore.updateSettings(org, {
            highValueDealThreshold: threshold,
          });
        }
        if (typeof args.aiDraftProforma === 'boolean') {
          await this.aiCore.updateSettings(org, {
            aiDraftProforma: args.aiDraftProforma,
          });
        }
        if (typeof args.aiSendCatalogProducts === 'boolean') {
          await this.aiCore.updateSettings(org, {
            aiSendCatalogProducts: args.aiSendCatalogProducts,
          });
        }
        // R4 budget fields (daily / monthly cap, warning steps, per-service caps, spike alert, channel).
        const budgetArgs: Record<string, unknown> = {};
        for (const f of BUDGET_SETTING_FIELDS)
          if (args[f] !== undefined) budgetArgs[f] = args[f];
        if (Object.keys(budgetArgs).length) {
          let budgetPatch: Record<string, unknown>;
          try {
            budgetPatch = buildBudgetPatch(budgetArgs, {
              creditsPerUsd: await this.creditsPerUsd(),
              current: await this.aiCore.getSettings(org),
            });
          } catch (err: any) {
            throw new BadRequestException(
              err?.message || 'Invalid budget setting',
            );
          }
          await this.aiCore.updateSettings(org, budgetPatch);
        }
        if (args.resumeAfterSpendCap === true) {
          await this.aiCore.updateSettings(org, {
            spendCapPausedAt: null,
            spendCapPausedScope: null,
          });
        }
        if (args.salesGuards !== undefined) {
          let guardPatch: Record<string, unknown> | null;
          try {
            guardPatch = buildSalesGuardPatch(
              args,
              await this.aiCore.getSettings(org),
            );
          } catch (err: any) {
            throw new BadRequestException(
              err?.message || 'Invalid salesGuards',
            );
          }
          if (guardPatch) await this.aiCore.updateSettings(org, guardPatch);
        }

        const followupPatch: Record<string, unknown> = {};
        // follow-up-fix 2026-10-05: don't-disturb rules (same fields as AI Orchestration → Follow-ups).
        if (
          args.followupCadence === 'ladder' ||
          args.followupCadence === 'interval'
        ) {
          followupPatch.cadence = args.followupCadence;
        }
        if (Array.isArray(args.followupScheduleHours)) {
          followupPatch.scheduleHours = (
            args.followupScheduleHours as unknown[]
          )
            .map((h) => Number(h))
            .filter((h) => Number.isFinite(h) && h > 0);
        }
        const perDay = this.num(args, 'followupMaxPerDay');
        if (perDay !== undefined) followupPatch.maxPerDay = perDay;
        const pauseHours = this.num(args, 'followupAgentContactPauseHours');
        if (pauseHours !== undefined)
          followupPatch.agentContactPauseHours = pauseHours;
        if (typeof args.followupCustomerWaitingToAgent === 'boolean') {
          followupPatch.customerWaitingToAgent =
            args.followupCustomerWaitingToAgent;
        }
        if (
          ['discussed', 'similar', 'off'].includes(
            String(args.followupProductMode),
          )
        ) {
          followupPatch.productMode = args.followupProductMode;
        }
        const skipDays = this.num(args, 'followupCampaignSkipActiveDays');
        if (skipDays !== undefined)
          followupPatch.campaignSkipActiveDays = skipDays;
        const intervalMinutes = this.num(args, 'followupIntervalMinutes');
        if (intervalMinutes !== undefined)
          followupPatch.intervalMinutes = intervalMinutes;
        const maxAttempts = this.num(args, 'followupMaxAttempts');
        if (maxAttempts !== undefined) followupPatch.maxAttempts = maxAttempts;
        if (Array.isArray(args.followupChannels)) {
          followupPatch.channels = (args.followupChannels as unknown[]).filter(
            (c): c is string => typeof c === 'string',
          );
        }
        if (typeof args.followupAutoEscalateOnSilence === 'boolean') {
          followupPatch.autoEscalateOnSilence =
            args.followupAutoEscalateOnSilence;
        }
        const escalateAfterSilenceHours = this.num(
          args,
          'followupEscalateAfterSilenceHours',
        );
        if (escalateAfterSilenceHours !== undefined) {
          followupPatch.escalateAfterSilenceHours = escalateAfterSilenceHours;
        }

        if (typeof args.silentTaskEnabled === 'boolean') {
          followupPatch.silentTaskEnabled = args.silentTaskEnabled;
        }
        const silentTaskAfterMinutes = this.num(args, 'silentTaskAfterMinutes');
        if (silentTaskAfterMinutes !== undefined)
          followupPatch.silentTaskAfterMinutes = silentTaskAfterMinutes;
        const neverRepliedTaskAfterHours = this.num(
          args,
          'neverRepliedTaskAfterHours',
        );
        if (neverRepliedTaskAfterHours !== undefined) {
          followupPatch.neverRepliedTaskAfterHours = neverRepliedTaskAfterHours;
        }

        if (typeof args.followupBucketsEnabled === 'boolean') {
          followupPatch.bucketsEnabled = args.followupBucketsEnabled;
        }
        const hotWithinDays = this.num(args, 'followupHotWithinDays');
        if (hotWithinDays !== undefined)
          followupPatch.hotWithinDays = hotWithinDays;
        const coldAfterDays = this.num(args, 'followupColdAfterDays');
        if (coldAfterDays !== undefined)
          followupPatch.coldAfterDays = coldAfterDays;

        // Missed task → DoubleTick fallback (PRD 2026-10-25).
        if (typeof args.missedTaskFallbackEnabled === 'boolean') {
          followupPatch.missedTaskFallbackEnabled =
            args.missedTaskFallbackEnabled;
        }
        for (const key of [
          'fallbackAfterHours',
          'fallbackMaxPerDay',
          'fallbackRepeatDays',
        ] as const) {
          const v = this.num(args, key);
          if (v !== undefined) followupPatch[key] = v;
        }
        if (
          args.fallbackScope === 'personal_only' ||
          args.fallbackScope === 'all_chats'
        ) {
          followupPatch.fallbackScope = args.fallbackScope;
        }
        for (const key of [
          'fallbackInstanceId',
          'fallbackDefaultTemplateId',
        ] as const) {
          if (args[key] !== undefined)
            followupPatch[key] = this.str(args, key) || null;
        }
        // Not in WhatsApp auto-tag (2026-10-29).
        if (typeof args.notOnWhatsappAutoTag === 'boolean') {
          followupPatch.notOnWhatsappAutoTag = args.notOnWhatsappAutoTag;
        }
        if (args.notOnWhatsappCheckerInstanceId !== undefined) {
          followupPatch.notOnWhatsappCheckerInstanceId =
            this.str(args, 'notOnWhatsappCheckerInstanceId') || null;
        }
        // Team late → AI takes the chat back (2026-10-30).
        if (typeof args.teamLateTakeoverEnabled === 'boolean') {
          followupPatch.teamLateTakeoverEnabled = args.teamLateTakeoverEnabled;
        }
        for (const key of [
          'teamLateTakeoverBusinessHoursOnly',
          'teamLateTakeoverOnPassive',
        ] as const) {
          if (typeof args[key] === 'boolean') followupPatch[key] = args[key];
        }
        for (const key of [
          'teamLateTakeoverMinutes',
          'teamLateTakeoverValidateMinutes',
          'teamLateTakeoverNewMessageMinutes',
          'teamLateTakeoverMaxPerDay',
        ] as const) {
          const v = this.num(args, key);
          if (v !== undefined) followupPatch[key] = v;
        }
        // "Promise detected" task (2026-10-31).
        if (typeof args.promiseTaskEnabled === 'boolean') {
          followupPatch.promiseTaskEnabled = args.promiseTaskEnabled;
        }
        if (typeof args.followupsOnHandedOverChats === 'boolean') {
          followupPatch.followupsOnHandedOverChats =
            args.followupsOnHandedOverChats;
        }
        const promiseMinutes = this.num(args, 'promiseTaskMinutes');
        if (promiseMinutes !== undefined)
          followupPatch.promiseTaskMinutes = promiseMinutes;
        // Lead memory & task briefs (2026-11-02).
        for (const key of [
          'memoryRefreshOnMessages',
          'taskBriefAutoRefresh',
        ] as const) {
          if (typeof args[key] === 'boolean') followupPatch[key] = args[key];
        }

        const followupPolicy = await this.aiCore.updateFollowupPolicy(
          org,
          followupPatch,
        );

        // Closed-deal reopen guard (aiSettings.reopenGuard).
        const guardPatch: Parameters<
          AiCoreService['updateReopenGuardSettings']
        >[1] = {};
        if (typeof args.reopenGuardEnabled === 'boolean')
          guardPatch.enabled = args.reopenGuardEnabled;
        // Word lists merge into the saved (or default) list; listRemove / listReplace for the rest.
        const savedGuard =
          listTouched(args, 'reopenGreetingWords') ||
          listTouched(args, 'reopenRequirementWords')
            ? await this.aiCore.getReopenGuardSettings(org)
            : null;
        if (args.reopenGreetingWordsReset === true)
          guardPatch.greetingWords = null;
        else if (savedGuard && listTouched(args, 'reopenGreetingWords')) {
          guardPatch.greetingWords = mergeListArg(
            args,
            'reopenGreetingWords',
            savedGuard.greetingWords,
            textKey,
          );
        }
        if (args.reopenRequirementWordsReset === true)
          guardPatch.requirementWords = null;
        else if (savedGuard && listTouched(args, 'reopenRequirementWords')) {
          guardPatch.requirementWords = mergeListArg(
            args,
            'reopenRequirementWords',
            savedGuard.requirementWords,
            textKey,
          );
        }
        const minHolds = this.num(args, 'greetingSenderMinHolds');
        if (minHolds !== undefined)
          guardPatch.greetingSenderMinHolds = minHolds;
        const windowDays = this.num(args, 'greetingSenderWindowDays');
        if (windowDays !== undefined)
          guardPatch.greetingSenderWindowDays = windowDays;
        const reopenGuard = Object.keys(guardPatch).length
          ? await this.aiCore.updateReopenGuardSettings(org, guardPatch)
          : await this.aiCore.getReopenGuardSettings(org);

        // Self-improving rules (aiSettings.maxCoreRules / .ruleAutoApprove).
        const rulePatch: Parameters<
          AiCoreService['updateRuleImprovementSettings']
        >[1] = {};
        const maxCoreRules = this.num(args, 'maxCoreRules');
        if (maxCoreRules !== undefined)
          rulePatch.maxCoreRules = Math.max(
            1,
            Math.min(200, Math.round(maxCoreRules)),
          );
        const replayCap = this.num(args, 'ruleReplayDailyCap');
        if (replayCap !== undefined)
          rulePatch.ruleReplayDailyCap = Math.max(
            1,
            Math.min(100, Math.round(replayCap)),
          );
        const autoPatch: NonNullable<typeof rulePatch.ruleAutoApprove> = {};
        if (typeof args.ruleAutoApproveEnabled === 'boolean')
          autoPatch.enabled = args.ruleAutoApproveEnabled;
        if (Array.isArray(args.ruleAutoApproveCategories))
          autoPatch.categories = (
            args.ruleAutoApproveCategories as unknown[]
          ).map(String);
        if (Array.isArray(args.ruleAutoApproveActions))
          autoPatch.actions = (args.ruleAutoApproveActions as unknown[]).map(
            String,
          ) as any;
        const minFixRate = this.num(args, 'ruleAutoApproveMinFixRate');
        if (minFixRate !== undefined) autoPatch.minFixRate = minFixRate;
        const maxRegressions = this.num(args, 'ruleAutoApproveMaxRegressions');
        if (maxRegressions !== undefined)
          autoPatch.maxRegressions = maxRegressions;
        const dailyMax = this.num(args, 'ruleAutoApproveDailyMax');
        if (dailyMax !== undefined) autoPatch.dailyMax = dailyMax;
        if (Object.keys(autoPatch).length)
          rulePatch.ruleAutoApprove = autoPatch;
        const ruleImprovement = Object.keys(rulePatch).length
          ? await this.aiCore.updateRuleImprovementSettings(org, rulePatch)
          : await this.aiCore.getRuleImprovementSettings(org);
        // Customer type classification (aiSettings.segmentClassification); only the keys sent change.
        const segmentClassification =
          args.segmentClassification &&
          typeof args.segmentClassification === 'object' &&
          !Array.isArray(args.segmentClassification)
            ? await this.aiCore.updateSegmentClassificationSettings(
                org,
                args.segmentClassification,
              )
            : await this.aiCore.getSegmentClassificationSettings(org);
        const currentAiSettings = await this.aiCore.getSettings(org);

        return {
          ok: true,
          highValueDealThreshold:
            currentAiSettings?.highValueDealThreshold ?? 0,
          aiDraftProforma: currentAiSettings?.aiDraftProforma === true,
          aiSendCatalogProducts:
            currentAiSettings?.aiSendCatalogProducts !== false,
          followupPolicy,
          ...(await this.aiCore.getSpendCapStatus(org).then((budget) => ({
            dailySpendCapCredits: budget.dailySpendCapCredits,
            dailySpendCapUsd: budget.dailySpendCapUsd,
            budget,
          }))),
          pausedBySpendCapAt: currentAiSettings?.spendCapPausedAt ?? null,
          salesGuards: resolveSalesGuardSettings(
            currentAiSettings as Record<string, unknown>,
          ),
          reopenGuard,
          ...ruleImprovement,
          segmentClassification,
        };
      }
      case 'bulk_reassign_leads':
        await assertOwnerChangeAllowed(this.database.db, org, name, args, {
          leadIds: Array.isArray(args.leadIds)
            ? (args.leadIds as string[])
            : [],
          fromUserId: this.str(args, 'fromAssignedUserId'),
          userId: this.str(args, 'assignedUserId') || null,
        });
        return this.leads.bulkReassign(
          org,
          actor.userId,
          Array.isArray(args.leadIds) ? (args.leadIds as string[]) : [],
          this.str(args, 'assignedUserId') || null,
          scope,
          { fromAssignedUserId: this.str(args, 'fromAssignedUserId') },
        );

      case 'search_conversations':
        return this.inbox.listConversations(
          org,
          {
            search: this.str(args, 'search'),
            status: this.str(args, 'status'),
            aiStatus: this.str(args, 'aiStatus'),
            assignedUserId: this.str(args, 'assignedUserId'),
            channel: this.str(args, 'channel'),
            label: this.str(args, 'label'),
            stageId: this.str(args, 'stageId'),
            city: cityArgToCsv(args.city),
            filledFormId: this.str(args, 'filledFormId'),
            followupDue: this.str(args, 'followupDue'),
            filters:
              args.filters && typeof args.filters === 'object'
                ? JSON.stringify(args.filters)
                : this.str(args, 'filters'),
            limit: Math.min(this.num(args, 'limit') || 20, 50),
            offset: this.num(args, 'offset') || 0,
          },
          scope,
        );
      case 'get_conversation': {
        const page = await this.inbox.listConversations(
          org,
          { conversationId: this.str(args, 'conversationId'), limit: 1 },
          scope,
        );
        const items = Array.isArray(page) ? page : (page as any).items || [];
        return items[0] || { error: 'Conversation not found' };
      }
      case 'get_messages':
        return this.inbox.getMessages(
          org,
          this.str(args, 'conversationId')!,
          scope,
          { limit: this.num(args, 'limit'), before: this.str(args, 'before') },
        );
      case 'send_message': {
        // Same as picking the send number in the Inbox; sendMessage checks it is
        // connected and that this user may send from it.
        const fromInstanceId = this.str(args, 'fromInstanceId');
        let targetProviderInstanceId: string | undefined;
        if (fromInstanceId) {
          const [wa] = await this.database.db
            .select({
              providerInstanceId: whatsappInstances.providerInstanceId,
            })
            .from(whatsappInstances)
            .where(
              and(
                eq(whatsappInstances.organizationId, org),
                eq(whatsappInstances.id, fromInstanceId),
              ),
            )
            .limit(1);
          if (!wa?.providerInstanceId) {
            throw new BadRequestException(
              'WhatsApp number not found. Use an instance id from list_whatsapp_instances.',
            );
          }
          targetProviderInstanceId = wa.providerInstanceId;
        }
        return this.inbox.sendMessage(
          org,
          actor.userId,
          this.str(args, 'conversationId')!,
          this.str(args, 'content')!,
          undefined,
          targetProviderInstanceId,
          scope,
        );
      }
      case 'add_internal_note':
        return this.inbox.addNote(
          org,
          actor.userId,
          this.str(args, 'conversationId')!,
          this.str(args, 'content')!,
          scope,
        );
      case 'assign_conversation':
        await assertOwnerChangeAllowed(this.database.db, org, name, args, {
          conversationId: this.str(args, 'conversationId')!,
          userId: this.str(args, 'assignedUserId') || null,
        });
        return this.inbox.assignConversation(
          org,
          actor.userId,
          this.str(args, 'conversationId')!,
          this.str(args, 'assignedUserId') || null,
          scope,
        );
      case 'update_conversation_status':
        return this.inbox.updateStatus(
          org,
          this.str(args, 'conversationId')!,
          this.str(args, 'status')!,
          scope,
        );
      case 'update_conversation_labels':
        return this.inbox.updateLabels(
          org,
          this.str(args, 'conversationId')!,
          Array.isArray(args.labels) ? (args.labels as string[]) : [],
          scope,
        );
      case 'pause_ai':
        return this.inbox.pauseAi(
          org,
          actor.userId,
          this.str(args, 'conversationId')!,
          this.str(args, 'reason') || 'Paused via Live Connect MCP',
          'paused_by_human',
          { autoResume: true, skipTaskCreation: true },
          scope,
        );
      case 'resume_ai':
        return this.inbox.resumeAi(
          org,
          actor.userId,
          this.str(args, 'conversationId')!,
          { hint: this.str(args, 'hint'), force: args.force === true },
          scope,
        );
      case 'block_conversation':
        return this.inbox.blockConversation(
          org,
          this.str(args, 'conversationId')!,
          actor.userId,
          scope,
        );
      case 'unblock_conversation':
        return this.inbox.unblockConversation(
          org,
          this.str(args, 'conversationId')!,
          actor.userId,
          scope,
        );
      case 'delete_conversation':
        requireConfirm(args, 'delete_conversation');
        return this.inbox.deleteConversation(
          org,
          this.str(args, 'conversationId')!,
          scope,
        );
      case 'list_photo_gallery':
        return this.inbox.listPhotoGallery(
          org,
          {
            search: this.str(args, 'search'),
            limit: this.num(args, 'limit'),
            offset: this.num(args, 'offset'),
            startDate: this.str(args, 'startDate'),
            endDate: this.str(args, 'endDate'),
            stageId: this.str(args, 'stageId'),
          },
          scope,
        );
      case 'attach_call_recording':
        return this.inbox.importCallRecording(
          org,
          actor.userId,
          this.str(args, 'conversationId')!,
          {
            leadId: this.str(args, 'leadId'),
            fileName: this.str(args, 'fileName')!,
            originalFileName: this.str(args, 'originalFileName'),
            mimeType: this.str(args, 'mimeType')!,
            fileData: this.str(args, 'fileData')!,
            sourceFingerprint: this.str(args, 'sourceFingerprint'),
            phone: this.str(args, 'phone'),
            calledAt: this.str(args, 'calledAt') || this.str(args, 'startedAt'),
            startedAt: this.str(args, 'startedAt'),
            endedAt: this.str(args, 'endedAt'),
            durationSeconds: this.num(args, 'durationSeconds'),
            callDirection: this.str(args, 'callDirection'),
            summary: this.str(args, 'summary'),
            guideAi: args.guideAi === true,
            matchMethod: 'manual_call_log',
          },
          scope,
        );
      case 'list_call_recordings': {
        const listed = await this.inbox.listMyCallRecordings(
          org,
          actor.userId,
          {
            search: this.str(args, 'search'),
            limit: this.num(args, 'limit'),
            offset: this.num(args, 'offset'),
            from: this.str(args, 'from'),
            to: this.str(args, 'to'),
            mineOnly: args.mineOnly === true,
            attachedByUserId: this.str(args, 'attachedByUserId'),
            direction: this.str(args, 'direction'),
            crmLead:
              args.crmLead === true
                ? true
                : args.crmLead === false
                  ? false
                  : undefined,
          },
          scope,
        );
        return {
          ...listed,
          items: (listed.items || []).map((item: any) => {
            const key =
              (typeof item.storageKey === 'string' && item.storageKey) ||
              extractStorageKeyFromUrl(item.mediaUrl) ||
              extractStorageKeyFromUrl(item.metadata?.mediaUrl) ||
              null;
            const downloadUrl =
              key && this.isOwnedStorageKey(org, key)
                ? buildMcpMediaDownloadUrl(org, key)
                : null;
            const transcript =
              (typeof item.transcript === 'string' && item.transcript.trim()) ||
              (typeof item.metadata?.transcript === 'string' &&
                item.metadata.transcript.trim()) ||
              null;
            return {
              noteId: item.noteId || item.id,
              conversationId: item.conversationId,
              leadId: item.leadId,
              customerName: item.customerName,
              customerPhone: item.customerPhone,
              fileName: item.fileName,
              calledAt: item.calledAt,
              callDirection: item.callDirection,
              attachedByUserId: item.attachedByUserId,
              storageKey: key,
              downloadUrl,
              hasAudio: !!key,
              transcript,
            };
          }),
          hint: listed.hasMore
            ? 'More recordings available — raise offset or call again with next offset.'
            : undefined,
        };
      }
      case 'get_call_recording':
        return this.getCallRecordingPayload(
          actor,
          this.str(args, 'noteId')!,
          args.includeAudio !== false,
        );
      case 'get_calls_list': {
        const to = this.str(args, 'to')
          ? new Date(this.str(args, 'to')!)
          : new Date();
        const from = this.str(args, 'from')
          ? new Date(this.str(args, 'from')!)
          : new Date(to.getTime() - 90 * 86400000);
        const callScope = await this.coverage.reportScope(
          actor,
          this.str(args, 'agentId'),
        );
        const listed = await this.agentReports.getCallsList(org, from, to, {
          agentId: callScope.agentId,
          allowedUserIds: callScope.allowedUserIds,
          page: this.num(args, 'page') || 1,
          limit: Math.min(this.num(args, 'limit') || 50, 100),
          hasRecording:
            args.hasRecording === true
              ? true
              : args.hasRecording === false
                ? false
                : undefined,
          search: this.str(args, 'search'),
          revealNonCrmRecordings: canReviewNonCrmRecordings(actor.role),
        });
        return {
          ...listed,
          items: (listed.items || []).map((item: any) => {
            const key =
              (typeof item.storageKey === 'string' && item.storageKey) ||
              extractStorageKeyFromUrl(item.mediaUrl) ||
              null;
            return {
              ...item,
              downloadUrl:
                key && this.isOwnedStorageKey(org, key)
                  ? buildMcpMediaDownloadUrl(org, key)
                  : null,
              audioHint:
                'Prefer list_call_recordings → get_call_recording(noteId) for audioBase64 analysis.',
            };
          }),
        };
      }

      case 'search_customers':
        return this.customers.findAll(org, {
          search: this.str(args, 'search'),
          page: this.num(args, 'page') || 1,
          hasOpenDeal: args.hasOpenDeal === true,
        });
      case 'get_customer':
        return this.customers.findOne(org, this.str(args, 'customerId')!);
      case 'update_customer':
        return this.customers.update(org, this.str(args, 'customerId')!, {
          name: this.str(args, 'name'),
          email: this.str(args, 'email'),
          company: this.str(args, 'company'),
        });

      case 'search_products':
        return this.products.findAll(org, {
          search: this.str(args, 'search'),
          categoryId: this.str(args, 'categoryId'),
          color: this.str(args, 'color'),
          page: this.num(args, 'page') || 1,
          limit: Math.min(this.num(args, 'limit') || 20, 50),
          lite: args.lite !== false,
          ...(args.needs !== undefined
            ? {
                needs: Array.isArray(args.needs)
                  ? (args.needs as unknown[]).map(String).join(',')
                  : this.str(args, 'needs'),
              }
            : {}),
          ...(args.trash === true ? { trash: true } : {}),
        });
      case 'get_product':
        return this.products.findOne(org, this.str(args, 'productId')!);
      case 'get_product_upload_settings':
        return this.easyStoneLots.getUploadSettings(org);
      case 'create_product':
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        return this.easyStoneLots.createProduct(
          org,
          {
            name: this.str(args, 'name')!,
            type: (this.str(args, 'type') || 'product') as any,
            basePrice: this.num(args, 'basePrice') || 0,
            pricingType: (this.str(args, 'pricingType') || 'fixed') as any,
            categoryId: this.str(args, 'categoryId'),
            description: this.str(args, 'description'),
            unit: this.str(args, 'unit'),
            currency: this.str(args, 'currency'),
            ...(args.hsnCode !== undefined
              ? { hsnCode: args.hsnCode === null ? null : textOf(args.hsnCode) }
              : {}),
            ...(args.taxRatePct !== undefined
              ? {
                  taxRatePct:
                    args.taxRatePct === null || args.taxRatePct === ''
                      ? null
                      : Number(args.taxRatePct),
                }
              : {}),
            ...(args.metadata !== undefined
              ? { metadata: this.productMetadata(args.metadata) }
              : {}),
          },
          args.externalFields,
          args.files,
          { userId: actor.userId, via: 'mcp' },
        );
      case 'update_product': {
        const productId = this.str(args, 'productId')!;
        const dto: Record<string, unknown> = {
          name: this.str(args, 'name'),
          description: this.str(args, 'description'),
          basePrice: this.num(args, 'basePrice'),
          unit: this.str(args, 'unit'),
          currency: this.str(args, 'currency'),
          isActive:
            typeof args.isActive === 'boolean' ? args.isActive : undefined,
          ...(args.hsnCode !== undefined
            ? { hsnCode: args.hsnCode === null ? null : textOf(args.hsnCode) }
            : {}),
          ...(args.taxRatePct !== undefined
            ? {
                taxRatePct:
                  args.taxRatePct === null || args.taxRatePct === ''
                    ? null
                    : Number(args.taxRatePct),
              }
            : {}),
        };
        if (args.type !== undefined) {
          if (!['product', 'service'].includes(textOf(args.type)))
            throw new BadRequestException('type must be product or service');
          dto.type = args.type;
        }
        if (args.pricingType !== undefined) {
          if (
            !['fixed', 'recurring', 'unit'].includes(textOf(args.pricingType))
          )
            throw new BadRequestException(
              'pricingType must be fixed, recurring or unit',
            );
          dto.pricingType = args.pricingType;
        }
        if (args.categoryId !== undefined) {
          const categoryId = this.str(args, 'categoryId') || '';
          if (categoryId) await this.categories.findOne(org, categoryId);
          dto.categoryId = categoryId;
        }
        if (args.metadata !== undefined) {
          if (
            !args.metadata ||
            typeof args.metadata !== 'object' ||
            Array.isArray(args.metadata)
          ) {
            throw new BadRequestException('metadata must be an object');
          }
          const current =
            ((await this.products.findOne(org, productId)) as any)?.metadata ||
            {};
          const merged: Record<string, unknown> = { ...current };
          for (const [k, v] of Object.entries(
            args.metadata as Record<string, unknown>,
          )) {
            if (v === null) delete merged[k];
            else merged[k] = v;
          }
          dto.metadata = merged;
        }
        return this.products.update(org, productId, dto, {
          userId: actor.userId,
          via: 'mcp',
        });
      }
      case 'delete_product':
        requireConfirm(args, 'delete_product');
        return this.products.remove(org, this.str(args, 'productId')!, {
          userId: actor.userId,
          via: 'mcp',
        });
      case 'list_categories':
        return this.categories.findAll(org);
      case 'create_category':
        return this.categories.create(org, {
          name: this.str(args, 'name')!,
          description: this.str(args, 'description'),
          ...(args.hsnCode !== undefined
            ? { hsnCode: args.hsnCode === null ? null : textOf(args.hsnCode) }
            : {}),
          ...(args.taxRatePct !== undefined
            ? {
                taxRatePct:
                  args.taxRatePct === null || args.taxRatePct === ''
                    ? null
                    : Number(args.taxRatePct),
              }
            : {}),
        });
      case 'update_category': {
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        const categoryId = this.str(args, 'categoryId')!;
        const aliases = listTouched(args, 'aliases')
          ? mergeListArg(
              args,
              'aliases',
              (
                (await this.categories.findOne(org, categoryId)) as {
                  aliases?: string[];
                } | null
              )?.aliases ?? [],
              textKey,
            )
          : undefined;
        return this.categories.update(org, categoryId, {
          name: this.str(args, 'name'),
          description: this.str(args, 'description'),
          aliases,
          ...(args.hsnCode !== undefined
            ? { hsnCode: args.hsnCode === null ? null : textOf(args.hsnCode) }
            : {}),
          ...(args.taxRatePct !== undefined
            ? {
                taxRatePct:
                  args.taxRatePct === null || args.taxRatePct === ''
                    ? null
                    : Number(args.taxRatePct),
              }
            : {}),
        });
      }
      case 'describe_category':
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        return this.categories.describeWithAi(
          org,
          this.str(args, 'categoryId')!,
        );
      case 'get_category_merge_suggestions':
        return this.categories.mergeSuggestions(org);
      case 'merge_categories':
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        requireConfirm(args, 'merge_categories');
        return this.categories.merge(
          org,
          this.str(args, 'sourceCategoryId')!,
          this.str(args, 'targetCategoryId')!,
        );
      case 'get_variety_profile':
        return this.productEmbedding.getProfileForProduct(
          org,
          this.str(args, 'productId')!,
        );
      case 'update_variety_profile':
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        return this.productEmbedding.updateProfileForProduct(
          org,
          this.str(args, 'productId')!,
          {
            description: this.str(args, 'description') || '',
            tags: Array.isArray(args.tags) ? (args.tags as string[]) : [],
          },
        );
      case 'regenerate_variety_profile':
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        return this.productEmbedding.regenerateProfileForProduct(
          org,
          this.str(args, 'productId')!,
        );
      case 'describe_all_products': {
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        const categoriesDescribed = await this.categories.describeMissing(org);
        return {
          ...(await this.productEmbedding.backfillProfilesForOrg(org)),
          categoriesDescribed,
        };
      }
      case 'get_missing_demand_report':
        return this.products.getMissingDemandReport(
          org,
          this.num(args, 'days') || 30,
        );
      case 'ignore_missing_demand':
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        return this.products.setMissingDemandIgnored(
          org,
          this.str(args, 'nameKey')!,
          args.ignored !== false,
        );
      case 'get_product_discovery_settings':
        // catalog = the same numbers the tab shows (categories, photo index, searches by result,
        // metadata keys for searchable fields, embedding model coverage).
        return {
          ...resolveProductDiscoverySettings(
            ((await this.organizations.getSettings(org)) as any)
              ?.productDiscovery,
          ),
          catalog: await this.products.discoveryOptions(org),
        };
      case 'update_product_discovery_settings': {
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        const current = resolveProductDiscoverySettings(
          ((await this.organizations.getSettings(org)) as any)
            ?.productDiscovery,
        );
        const patch: Record<string, unknown> = {};
        for (const k of Object.keys(DEFAULT_PRODUCT_DISCOVERY)) {
          if (args[k] !== undefined) patch[k] = args[k];
        }
        const removed = new Set(
          listRemoveKeys(args, 'synonyms').map((t: string) => t.toLowerCase()),
        );
        if (patch.synonyms !== undefined || removed.size > 0) {
          const incoming = Array.isArray(patch.synonyms)
            ? (patch.synonyms as DiscoverySynonym[])
            : [];
          const base = listReplaceRequested(args, 'synonyms')
            ? []
            : current.synonyms;
          const byTerm = new Map<string, DiscoverySynonym>(
            base.map((x) => [x.term.toLowerCase(), x]),
          );
          for (const x of incoming)
            byTerm.set(
              String(x?.term || '')
                .trim()
                .toLowerCase(),
              x,
            );
          for (const t of removed) byTerm.delete(t);
          patch.synonyms = [...byTerm.values()];
        }
        const removedRules = new Set(
          listRemoveKeys(args, 'pinRules').map((t: string) => t.toLowerCase()),
        );
        if (patch.pinRules !== undefined || removedRules.size > 0) {
          const ruleKey = (r: any) =>
            `${String(r?.term || '')
              .trim()
              .toLowerCase()}|${String(r?.productId || '')
              .trim()
              .toLowerCase()}`;
          const incoming = Array.isArray(patch.pinRules) ? patch.pinRules : [];
          const base = listReplaceRequested(args, 'pinRules')
            ? []
            : current.pinRules;
          const byKey = new Map<string, any>(base.map((r) => [ruleKey(r), r]));
          for (const r of incoming) byKey.set(ruleKey(r), r);
          for (const k of removedRules) byKey.delete(k);
          patch.pinRules = [...byKey.values()];
        }
        if (!this.discoveryLabels) {
          // Only when the products module is not wired (tests): plain save, no replay.
          const saved = await this.organizations.updateSettings(
            org,
            { productDiscovery: patch },
            { source: 'mcp', userId: actor.userId },
          );
          return (saved as any)?.productDiscovery ?? patch;
        }
        return this.discoveryLabels.saveSettings(
          org,
          { userId: actor.userId, role: actor.role },
          patch,
          {
            source: 'mcp',
            confirmWorse: args.confirmWorse === true,
          },
        );
      }
      case 'list_product_search_checks':
        return this.discoveryLabels!.queue(
          org,
          { userId: actor.userId, role: actor.role },
          {
            kind: (this.str(args, 'kind') as any) || 'all',
            offset: this.num(args, 'offset') || 0,
          },
        );
      case 'label_product_search':
        return this.discoveryLabels!.label(
          org,
          { userId: actor.userId, role: actor.role },
          {
            logId: this.str(args, 'logId')!,
            verdict: this.str(args, 'verdict')!,
            correctProductId: this.str(args, 'correctProductId') || null,
          },
        );
      case 'list_photo_checks':
        return this.discoveryLabels!.photoChecks(
          org,
          { userId: actor.userId, role: actor.role },
          Array.isArray(args.messageIds)
            ? (args.messageIds as unknown[]).map(String)
            : [],
        );
      case 'label_customer_photo':
        return this.discoveryLabels!.labelPhoto(
          org,
          { userId: actor.userId, role: actor.role },
          {
            messageId: this.str(args, 'messageId')!,
            verdict: this.str(args, 'verdict')!,
            correctProductId: this.str(args, 'correctProductId') || null,
          },
        );
      case 'list_product_search_labels':
        return this.discoveryLabels!.listLabels(
          org,
          { userId: actor.userId, role: actor.role },
          this.num(args, 'limit') || 30,
          {
            unreviewed: args.unreviewed === true,
            by: this.str(args, 'by') || undefined,
          },
        );
      case 'change_product_search_label':
        return this.discoveryLabels!.changeLabel(
          org,
          { userId: actor.userId, role: actor.role },
          this.str(args, 'labelId')!,
          {
            verdict: this.str(args, 'verdict')!,
            correctProductId: this.str(args, 'correctProductId') || null,
          },
        );
      case 'approve_product_search_labels':
        return this.discoveryLabels!.approveLabels(
          org,
          { userId: actor.userId, role: actor.role },
          Array.isArray(args.labelIds)
            ? (args.labelIds as unknown[]).map(String)
            : [],
        );
      case 'undo_product_search_label':
        return this.discoveryLabels!.undo(
          org,
          { userId: actor.userId, role: actor.role },
          this.str(args, 'labelId')!,
        );
      case 'get_product_search_accuracy': {
        const who = { userId: actor.userId, role: actor.role };
        const [accuracy, latest, toReview] = await Promise.all([
          this.discoveryLabels!.accuracy(
            org,
            who,
            Math.min(365, Math.max(1, this.num(args, 'days') || 30)),
          ),
          this.discoveryLabels!.listLabels(org, who, 20),
          this.discoveryLabels!.unreviewedCount(org, who),
        ]);
        return { ...accuracy, latest, toReview };
      }
      case 'retest_product_searches':
        return this.discoveryLabels!.replay(
          org,
          { userId: actor.userId, role: actor.role },
          {
            patch:
              args.patch && typeof args.patch === 'object'
                ? (args.patch as Record<string, unknown>)
                : undefined,
            aiCheck: args.aiCheck === true,
          },
        );
      case 'suggest_product_discovery_settings':
        return this.discoveryLabels!.suggestSettings(org, {
          userId: actor.userId,
          role: actor.role,
        });
      case 'list_product_discovery_versions':
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        return this.discoveryLabels!.listVersions(org);
      case 'undo_product_discovery_settings':
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        return this.discoveryLabels!.undoVersion(
          org,
          { userId: actor.userId, role: actor.role },
          this.str(args, 'versionId')!,
        );
      case 'get_catalog_search_health':
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        return this.discoveryLabels!.catalogHealth(org);
      case 'fix_catalog_search_health':
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        return this.discoveryLabels!.fixCatalogHealth(
          org,
          { userId: actor.userId, role: actor.role },
          {
            action: this.str(args, 'action') || '',
            keep: this.str(args, 'keep'),
            from: Array.isArray(args.from)
              ? (args.from as unknown[]).map(String)
              : undefined,
            productId: this.str(args, 'productId'),
            category: this.str(args, 'category'),
            confirm: args.confirm === true,
          },
        );
      case 'suggest_product_search_synonyms':
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        return this.discoveryLabels!.suggestSynonyms(org, {
          userId: actor.userId,
          role: actor.role,
        });
      case 'get_product_search_trend':
        return this.discoveryLabels!.weeklyTrend(org);
      case 'measure_photo_search':
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        return this.discoveryLabels!.measurePhotoSearch(
          org,
          { userId: actor.userId, role: actor.role },
          {
            sample: this.num(args, 'sample') || undefined,
          },
        );
      case 'test_product_search':
        return this.products.testDiscoverySearch(org, {
          query: this.str(args, 'query'),
          category: this.str(args, 'category'),
          color: this.str(args, 'color'),
          maxPrice: args.maxPrice,
          minPrice: args.minPrice,
          cheapest: args.cheapest,
          imageUrl: this.str(args, 'imageUrl'),
        });
      case 'index_all_product_photos':
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        return this.products.indexAllProductPhotos(org);
      case 'list_recent_product_searches':
        return this.products.recentDiscoverySearches(org);
      case 'get_product_sharing_settings':
        return this.products.getProductSharingSettings(org);
      case 'update_product_sharing_settings': {
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        const patch: Record<string, unknown> = {};
        for (const k of [
          'productsPerReply',
          'maxPhotosPerProduct',
          'sendVideos',
          'maxVideosPerProduct',
          'skipAlreadySent',
          'resendAfterDays',
          'groupByVariety',
          'lotsPerVariety',
          'autoDescribeProducts',
          'trackMissingDemand',
          'exportPricingEnabled',
          'exportPriceAddPerUnit',
          'exportPriceUnitFactor',
          'exportPriceExchangeRate',
          'exportPriceCurrency',
          'exportPriceUnit',
          'exportPriceTerm',
        ]) {
          if (args[k] !== undefined) patch[k] = args[k];
        }
        const saved = await this.organizations.updateSettings(org, {
          productSharing: patch,
        });
        return (
          (saved as any)?.productSharing ??
          this.products.getProductSharingSettings(org)
        );
      }
      case 'update_easystone_lot': {
        this.coverage.requirePermission(actor, Permission.MANAGE_PRODUCTS);
        const action = this.str(args, 'action') as EasyStoneLotAction;
        if (action === 'delete') requireConfirm(args, 'update_easystone_lot');
        return this.easyStoneLots.change(
          org,
          this.str(args, 'productId')!,
          action,
          (args.changes && typeof args.changes === 'object'
            ? args.changes
            : {}) as Record<string, unknown>,
        );
      }
      case 'get_product_field_settings': {
        const settings = (await this.organizations.getSettings(org)) as any;
        const cats = (await this.categories.findAll(org)) as Array<{
          id: string;
          name: string;
        }>;
        const fields = resolveProductFieldSettings(settings?.productFields);
        return {
          default: fields.default,
          byCategory: Object.entries(fields.byCategory).map(
            ([categoryId, tpl]) => ({
              categoryId,
              categoryName: cats.find((c) => c.id === categoryId)?.name ?? null,
              ...tpl,
            }),
          ),
          categoriesUsingDefault: cats
            .filter((c) => !fields.byCategory[c.id])
            .map((c) => c.name),
          presets: PRODUCT_FIELD_PRESETS,
        };
      }
      case 'update_product_field_settings': {
        this.coverage.requirePermission(actor, Permission.MANAGE_SETTINGS);
        const settings = (await this.organizations.getSettings(org)) as any;
        const current = resolveProductFieldSettings(settings?.productFields);
        const categoryId = this.str(args, 'categoryId');
        const preset = this.str(args, 'preset') as
          'stone' | 'general' | undefined;
        const list =
          preset && PRODUCT_FIELD_PRESETS[preset]
            ? PRODUCT_FIELD_PRESETS[preset].template
            : Array.isArray(args.fields)
              ? { fields: args.fields }
              : null;
        // F4: unit of a bare thickness number ("2" = 2 cm), merged key by key.
        const unitArgs = {
          defaultUnit: args.thicknessUnit,
          smallBelow: args.thicknessSmallBelow,
          smallUnit: args.thicknessSmallUnit,
        };
        const unitsGiven = Object.values(unitArgs).some((v) => v !== undefined);
        const next = {
          default: current.default,
          byCategory: { ...current.byCategory },
          units: unitsGiven
            ? {
                thickness: {
                  ...current.units.thickness,
                  ...Object.fromEntries(
                    Object.entries(unitArgs)
                      .filter(([, v]) => v !== undefined)
                      .map(([k, v]) => [k, v === '' || v === 0 ? null : v]),
                  ),
                },
              }
            : current.units,
        };
        if (categoryId && args.useDefault === true)
          delete next.byCategory[categoryId];
        else if (!list && unitsGiven) {
          /* units only */
        } else if (!list)
          throw new Error('Give fields, preset, or useDefault=true');
        else if (categoryId) next.byCategory[categoryId] = list;
        else next.default = list;
        const saved = await this.organizations.updateSettings(org, {
          productFields: next,
        });
        return (saved as any)?.productFields ?? next;
      }
      case 'delete_category':
        requireConfirm(args, 'delete_category');
        return this.categories.remove(org, this.str(args, 'categoryId')!);

      case 'get_analytics_summary':
        return this.analytics.getSummary(
          org,
          actor.userId,
          actor.role,
          args.mine === true,
        );
      case 'get_leads_overview':
        return this.analytics.getLeadsOverview(
          org,
          actor.userId,
          actor.role,
          args.mine === true,
        );
      case 'get_sales_overview':
        return this.analytics.getSalesOverview(org, actor.userId, actor.role);
      case 'get_team_performance':
        return this.analytics.getTeamPerformance(
          org,
          actor.userId,
          actor.role,
          args.mine === true,
        );
      case 'get_product_performance':
        return this.analytics.getProductPerformance(
          org,
          actor.userId,
          actor.role,
        );
      case 'get_photo_gallery_insights':
        return this.analytics.getPhotoGalleryInsights(
          org,
          actor.userId,
          actor.role,
          args.full === true,
        );

      case 'list_followups':
        return this.followups.getFollowups(
          org,
          (this.str(args, 'view') as any) || 'today',
          scope,
          this.str(args, 'search'),
        );
      case 'create_followup':
        return this.followups.createFollowup(
          org,
          {
            leadId: this.str(args, 'leadId'),
            dueAt: this.str(args, 'dueAt'),
            subject: this.str(args, 'subject'),
            plannedMessage: this.str(args, 'plannedMessage'),
            marketingMaterialId: this.str(args, 'marketingMaterialId'),
            type: this.str(args, 'type'),
          },
          scope,
        );
      case 'complete_followup':
        return this.followups.completeFollowup(
          org,
          this.str(args, 'followupId')!,
          undefined,
          scope,
        );
      case 'snooze_followup': {
        const dueAt = this.str(args, 'dueAt');
        const hours = dueAt
          ? Math.max(
              1,
              Math.round((new Date(dueAt).getTime() - Date.now()) / 3600000),
            )
          : 24;
        return this.followups.snoozeFollowup(
          org,
          this.str(args, 'followupId')!,
          hours,
          scope,
        );
      }
      case 'delete_followup':
        requireConfirm(args, 'delete_followup');
        return this.followups.deleteFollowup(
          org,
          this.str(args, 'followupId')!,
          scope,
        );
      case 'get_followup_monitor':
        return this.followupMonitor.getSummary(org, scope);
      case 'list_followup_fallbacks':
        // Agent: own rows; manager: their team; owner / admin: everyone.
        return this.missedTaskFallback.list(
          org,
          {
            from: this.str(args, 'from'),
            to: this.str(args, 'to'),
            agentId: this.str(args, 'agentId'),
            status: this.str(args, 'status'),
            limit: this.num(args, 'limit'),
          },
          scope,
        );
      case 'tag_not_on_whatsapp':
        if (isAgent(actor.role)) {
          throw new ForbiddenException(
            'Agents cannot run the Not in WhatsApp scan',
          );
        }
        return this.notOnWhatsappTagger.scanOrg(org, {
          sinceDays: this.num(args, 'sinceDays'),
          dryRun: args.dryRun === true,
        });
      case 'force_followup':
        return this.followupMonitor.forceFollowup(
          org,
          this.str(args, 'leadId')!,
          {
            subject: this.str(args, 'subject'),
            plannedMessage: this.str(args, 'plannedMessage'),
          },
          scope,
        );

      case 'get_platform_mobile_app_policy':
        return this.platformSettings.getMobileAppPolicyForSuperAdmin(
          actor.userId,
        );
      case 'update_platform_mobile_app_policy':
        return this.platformSettings.setMobileAppPolicyForSuperAdmin(
          {
            ...(args.allowedVersionCodes !== undefined
              ? { allowedVersionCodes: args.allowedVersionCodes as number[] }
              : {}),
            ...(args.minBuildNumber !== undefined
              ? { minBuildNumber: args.minBuildNumber as number }
              : {}),
            ...(args.playStoreUrl !== undefined
              ? { playStoreUrl: this.str(args, 'playStoreUrl')! }
              : {}),
          },
          actor.userId,
        );
      case 'create_mobile_app_release_upload':
        return this.mobileRelease.createUploadLink(actor.userId, {
          buildNumber: Number(args.buildNumber),
          versionName: this.str(args, 'versionName') || undefined,
          notes: this.str(args, 'notes') || undefined,
        });
      case 'get_mobile_app_release': {
        const r = await this.platformSettings.getMobileAppRelease();
        return {
          release: r
            ? {
                buildNumber: r.buildNumber,
                versionName: r.versionName,
                sizeBytes: r.sizeBytes,
                notes: r.notes,
                uploadedAt: r.uploadedAt,
              }
            : null,
        };
      }
      case 'get_mobile_app_download_link':
        return this.mobileRelease.createShareLink(actor.userId);
      case 'list_personal_reminders':
        return this.personalReminders.list(org, actor.userId);
      case 'create_personal_reminder':
        return this.personalReminders.create(org, actor.userId, actor.role, {
          clientId: this.str(args, 'clientId')!,
          ownerUserId: actor.userId,
          title: this.str(args, 'title')!,
          dueAt: this.str(args, 'dueAt')!,
          description: this.str(args, 'description'),
          conversationId: this.str(args, 'conversationId'),
        });
      case 'delete_personal_reminder':
        return this.personalReminders.remove(
          org,
          actor.userId,
          this.str(args, 'reminderId')!,
        );
      case 'list_tasks':
        return this.tasks.listTasks(org, {
          userId: actor.userId,
          role: actor.role,
          status: this.str(args, 'status'),
          segment: this.str(args, 'segment'),
          mine: args.mine === true,
          assignedToId: this.str(args, 'assignedToId'),
          type: this.str(args, 'type'),
          tab: this.str(args, 'tab'),
          kind: this.str(args, 'kind'),
          priority: this.str(args, 'priority'),
          leadSource: this.str(args, 'leadSource'),
          originInstanceId: this.str(args, 'originInstanceId'),
          leadFilter: this.str(args, 'leadFilter'),
          category: this.str(args, 'category'),
          area: this.str(args, 'area'),
          campaignId: this.str(args, 'campaignId'),
          workGroupId: this.str(args, 'workGroupId'),
          chainId: this.str(args, 'chainId'),
          stepId: this.str(args, 'stepId'),
          itemQuery: this.str(args, 'itemQuery'),
          late: this.str(args, 'late'),
          sort: this.str(args, 'sort'),
          limit: this.num(args, 'limit'),
          offset: this.num(args, 'offset'),
        });
      case 'get_task_facets':
        return this.tasks.getTaskFacets(org, actor.userId, actor.role, {
          tab: this.str(args, 'tab'),
          kind: this.str(args, 'kind'),
          segment: this.str(args, 'segment'),
          mine: args.mine === true,
          priority: this.str(args, 'priority'),
          assignedToId: this.str(args, 'assignedToId'),
          originInstanceId: this.str(args, 'originInstanceId'),
          leadFilter: this.str(args, 'leadFilter'),
          campaignId: this.str(args, 'campaignId'),
          workGroupId: this.str(args, 'workGroupId'),
          chainId: this.str(args, 'chainId'),
          stepId: this.str(args, 'stepId'),
          itemQuery: this.str(args, 'itemQuery'),
          late: this.str(args, 'late'),
          groupBy: this.str(args, 'groupBy'),
        });
      case 'get_task_board':
        return this.tasks.getBoard(org, actor.userId, actor.role, {
          tab: this.str(args, 'tab'),
          kind: this.str(args, 'kind'),
          segment: this.str(args, 'segment'),
          mine: args.mine === true,
          assignedToId: this.str(args, 'assignedToId'),
          priority: this.str(args, 'priority'),
          leadSource: this.str(args, 'leadSource'),
          campaignId: this.str(args, 'campaignId'),
        });
      case 'get_tasks_summary':
        return this.tasks.getSummary(org, actor.userId, actor.role, undefined, {
          area: this.str(args, 'area'),
        });
      case 'create_task':
        return this.tasks.createWorkplaceTask(org, actor.userId, {
          title: this.str(args, 'title')!,
          assignedToId: this.str(args, 'assignedToId')!,
          dueAt: this.str(args, 'dueAt')!,
          description: this.str(args, 'description'),
          leadId: this.str(args, 'leadId'),
          priority: this.str(args, 'priority') as any,
          recurrenceRule: ['daily', 'weekly', 'monthly'].includes(
            this.str(args, 'repeat') || '',
          )
            ? {
                frequency: this.str(args, 'repeat') as
                  'daily' | 'weekly' | 'monthly',
                interval:
                  typeof args.repeatEvery === 'number' && args.repeatEvery > 0
                    ? Math.floor(args.repeatEvery)
                    : 1,
                until: this.str(args, 'repeatUntil'),
              }
            : null,
          via: 'mcp',
        });
      case 'complete_task':
        return this.tasks.completeTaskById(
          org,
          actor.userId,
          actor.role,
          this.str(args, 'taskId')!,
          {
            remark: this.str(args, 'remark'),
            force: args.force === true,
            proof: {
              files: args.proofFiles,
              number: args.proofNumber,
              via: 'mcp',
            },
          },
        );
      case 'update_task': {
        const has = (k: string) =>
          Object.prototype.hasOwnProperty.call(args, k);
        return this.tasks.updateTask(
          org,
          actor.userId,
          actor.role,
          this.str(args, 'taskId')!,
          {
            ...(has('title') ? { title: this.str(args, 'title') ?? '' } : {}),
            ...(has('description')
              ? { description: this.str(args, 'description') ?? null }
              : {}),
            ...(has('dueAt') ? { dueAt: this.str(args, 'dueAt') ?? '' } : {}),
            ...(has('priority')
              ? { priority: this.str(args, 'priority') ?? '' }
              : {}),
            ...(has('assignedToId')
              ? { assignedToId: this.str(args, 'assignedToId') ?? '' }
              : {}),
            ...(has('category')
              ? { category: this.str(args, 'category') ?? null }
              : {}),
            via: 'mcp',
          },
        );
      }
      case 'list_calendar_events': {
        const fromStr = this.str(args, 'from');
        const toStr = this.str(args, 'to');
        const { from, to } = CalendarService.parseRange(fromStr, toStr, 30);
        const viewer = {
          organizationId: org,
          userId: actor.userId,
          role: actor.role,
        };
        const view = await this.calendar.getView(viewer, from, to, {
          types: parseCalendarTypes(this.str(args, 'types')),
        });
        const person = this.str(args, 'person');
        if (!person) return view;
        const myAi = new Set(
          view.people.filter((p) => p.mine).map((p) => p.id),
        );
        const keep = (i: (typeof view.items)[number]) =>
          person === 'me'
            ? i.owner.id === actor.userId || i.owner.kind === 'veda'
            : person === 'my_ai'
              ? !!i.owner.id && myAi.has(i.owner.id)
              : i.owner.id === person;
        const items = view.items.filter(keep);
        const keys = new Set(items.map((i) => i.key));
        return {
          ...view,
          items,
          warnings: view.warnings.filter((w) =>
            w.itemKeys.some((k) => keys.has(k)),
          ),
        };
      }
      case 'get_calendar_day':
        return this.calendar.getDay(
          { organizationId: org, userId: actor.userId, role: actor.role },
          this.str(args, 'date'),
          {
            personId: this.str(args, 'personId'),
            minutes:
              typeof args.minutes === 'number' ? args.minutes : undefined,
          },
        );
      case 'find_free_slot': {
        const viewer = {
          organizationId: org,
          userId: actor.userId,
          role: actor.role,
        };
        const minutes = typeof args.minutes === 'number' ? args.minutes : 30;
        const days = Math.max(
          1,
          Math.min(
            7,
            Math.floor(typeof args.days === 'number' ? args.days : 3),
          ),
        );
        const first = this.str(args, 'date');
        const out: Array<{ day: string; slots: unknown[] }> = [];
        let day = first;
        for (let n = 0; n < days; n++) {
          const d = await this.calendar.getDay(viewer, day, {
            personId: this.str(args, 'personId'),
            minutes,
          });
          out.push({ day: d.day, slots: d.freeSlots });
          const next = new Date(`${d.day}T12:00:00Z`);
          next.setUTCDate(next.getUTCDate() + 1);
          day = next.toISOString().slice(0, 10);
        }
        return { minutes, days: out, slots: out.flatMap((d) => d.slots) };
      }
      case 'reschedule_calendar_item': {
        const viewer = {
          organizationId: org,
          userId: actor.userId,
          role: actor.role,
        };
        const key = this.str(args, 'key') ?? '';
        const startAt = this.str(args, 'startAt') ?? '';
        const item = await this.calendar.findItem(viewer, key);
        if (!item) throw new NotFoundException('Calendar item not found');
        if (!item.canMove)
          throw new BadRequestException(
            'This item cannot be moved from the calendar',
          );
        if (args.confirm !== true) {
          const next = new Date(startAt);
          if (Number.isNaN(next.getTime()))
            throw new BadRequestException('Pick a valid date and time');
          const day = await loadOrgTimezone(this.database.db, org);
          const dayKey = new Intl.DateTimeFormat('en-CA', {
            timeZone: day,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(next);
          const target =
            item.owner.kind === 'member' && item.owner.id
              ? await this.calendar
                  .getDay(viewer, dayKey, { personId: item.owner.id })
                  .catch(() => null)
              : null;
          return {
            dryRun: true,
            saved: false,
            item,
            from: item.startAt,
            to: next.toISOString(),
            newDay: target
              ? {
                  day: target.day,
                  open: target.open,
                  warnings: target.warnings,
                }
              : null,
            hint: 'Show this move to the person. After they agree, call reschedule_calendar_item again with confirm=true.',
          };
        }
        requireConfirm(args, name);
        return this.calendar.move(viewer, item.key, startAt);
      }

      case 'list_team':
        return this.team.listUsers(org, scope);
      case 'invite_team_member':
        return this.team.inviteUser(org, actor.userId, {
          email: this.str(args, 'email') || undefined,
          phone: this.str(args, 'phone') || undefined,
          name: this.str(args, 'name') || undefined,
          role: (this.str(args, 'role') || 'agent') as any,
        });
      case 'update_team_role':
        return this.team.updateRole(
          org,
          actor.userId,
          this.str(args, 'userId')!,
          this.str(args, 'role'),
        );

      case 'list_testimonials':
        return this.knowledge.getTestimonials(org);
      case 'create_testimonial':
        return this.knowledge.createTestimonial(org, {
          title: this.str(args, 'title')!,
          content: this.str(args, 'content')!,
        });
      case 'delete_testimonial':
        requireConfirm(args, 'delete_testimonial');
        return this.knowledge.deleteTestimonial(org, this.str(args, 'id')!);
      case 'list_case_studies':
        return this.knowledge.getCaseStudies(org);
      case 'create_case_study':
        return this.knowledge.createCaseStudy(org, {
          title: this.str(args, 'title')!,
          summary: this.str(args, 'summary')!,
        });
      case 'delete_case_study':
        requireConfirm(args, 'delete_case_study');
        return this.knowledge.deleteCaseStudy(org, this.str(args, 'id')!);
      case 'list_battlecards':
        return this.knowledge.getBattlecards(org);
      case 'create_battlecard':
        return this.knowledge.createBattlecard(org, {
          competitorName: this.str(args, 'competitorName')!,
          strengths: Array.isArray(args.strengths)
            ? (args.strengths as string[])
            : [],
          differentiators: Array.isArray(args.differentiators)
            ? (args.differentiators as string[])
            : [],
        });
      case 'delete_battlecard':
        requireConfirm(args, 'delete_battlecard');
        return this.knowledge.deleteBattlecard(org, this.str(args, 'id')!);

      case 'list_escalations':
        return this.escalations.listEscalations(
          org,
          {
            status: this.str(args, 'status'),
            page: this.num(args, 'page'),
            limit: this.num(args, 'limit'),
          },
          scope,
        );
      case 'get_escalation_summary':
        return this.escalations.getSummary(
          org,
          this.str(args, 'from'),
          this.str(args, 'to'),
        );
      case 'assign_escalation':
        return this.escalations.assignAgent(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          this.str(args, 'assignedUserId')!,
          scope,
        );
      case 'mark_escalation_lost':
        return this.escalations.markLost(org, this.str(args, 'leadId')!, scope);

      case 'list_broadcasts':
        return this.broadcasts.list(org);
      case 'create_broadcast': {
        const { whatsappInstanceId, ...input } = args;
        if (input.channels === undefined && whatsappInstanceId)
          input.channels = [{ whatsappInstanceId }];
        const dto = await validateMcpDto(CreateBroadcastDto, input);
        return this.broadcasts.create(org, actor.userId, dto);
      }
      case 'start_broadcast':
        return this.broadcasts.start(org, this.str(args, 'broadcastId')!);
      case 'pause_broadcast':
        return this.broadcasts.pause(org, this.str(args, 'broadcastId')!);
      case 'cancel_broadcast':
        return this.broadcasts.cancel(org, this.str(args, 'broadcastId')!);

      case 'list_ops_forms':
        return this.opsForms.listForms(
          org,
          actor.userId,
          this.str(args, 'groupId') ?? null,
        );
      case 'get_ops_form':
        return this.opsForms.getForm(org, this.str(args, 'formId')!, {
          userId: actor.userId,
          includeDeleted: args.includeDeleted === true,
        });
      case 'get_ops_forms_summary':
        return this.opsForms.getSummary(org);
      case 'create_ops_form':
        // Owner's permission "forms" (Task Engine Settings → Permissions).
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.createForm(org, actor.userId, {
          name: this.str(args, 'name')!,
          description: this.str(args, 'description'),
          fields: Array.isArray(args.fields) ? (args.fields as any) : undefined,
          audience: this.rec(args, 'audience') as any,
          settings: this.rec(args, 'settings'),
          groupIds: Array.isArray(args.groupIds)
            ? (args.groupIds as string[])
            : undefined,
          folder: this.str(args, 'folder'),
        });
      case 'update_ops_form':
        // Owner's permission "forms" (Task Engine Settings → Permissions).
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        if (Array.isArray(args.fields)) {
          const dry = args.dryRun === true || args.dryRun === 'true';
          const confirmed = args.confirm === true || args.confirm === 'true';
          if (dry || !confirmed) {
            const impact = await this.opsForms.fieldChangeImpact(
              org,
              this.str(args, 'formId')!,
              args.fields as any,
            );
            if (dry || impact.breaking)
              return {
                dryRun: true,
                saved: false,
                impact,
                hint: impact.breaking
                  ? 'Questions are removed or re-keyed. Show the owner this impact, then call again with confirm=true to save.'
                  : 'Safe change. Call again without dryRun to save.',
              };
          }
        }
        return this.opsForms.updateForm(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          {
            name: this.str(args, 'name'),
            description: this.str(args, 'description'),
            fields: Array.isArray(args.fields)
              ? (args.fields as any)
              : undefined,
            audience: this.rec(args, 'audience') as any,
            settings: this.rec(args, 'settings'),
            groupIds: Array.isArray(args.groupIds)
              ? (args.groupIds as string[])
              : undefined,
            folder: args.folder === null ? null : this.str(args, 'folder'),
          },
        );
      case 'publish_ops_form':
        // Owner's permission "forms" (Task Engine Settings → Permissions).
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.publishForm(
          org,
          actor.userId,
          this.str(args, 'formId')!,
        );
      case 'list_ops_masters':
        return this.opsForms.listMasters(org);
      case 'get_ops_master':
        return this.opsForms.getMaster(org, this.str(args, 'formId')!, {
          q: this.str(args, 'q'),
          includeInactive: args.includeInactive === true,
        });
      case 'set_ops_form_master': {
        // Owner's permission "forms" (Task Engine Settings → Permissions).
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        const nameKey = this.str(args, 'nameKey')?.trim();
        return this.opsForms.updateForm(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          {
            settings: { master: nameKey ? { nameKey } : null },
          },
        );
      }
      case 'match_ops_master_names': {
        const names = Array.isArray(args.names)
          ? args.names.map((n) => String(n))
          : [];
        if (args.record === true)
          await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.matchMasterNames(
          org,
          this.str(args, 'formId')!,
          names,
          {
            record: args.record === true,
            source: 'mcp',
          },
        );
      }
      case 'add_ops_master_alias':
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.addMasterAlias(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'itemId')!,
          this.str(args, 'alias')!,
        );
      case 'dismiss_ops_master_new_name':
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.dismissMasterNewName(
          org,
          this.str(args, 'formId')!,
          this.str(args, 'name')!,
        );
      case 'preview_master_conversion':
        return this.opsForms.previewMasterConversion(
          org,
          this.str(args, 'formId')!,
          this.str(args, 'fieldKey')!,
          this.str(args, 'masterId')!,
        );
      case 'apply_master_conversion': {
        if (args.confirm !== true) {
          throw new BadRequestException(
            'Show the owner the preview_master_conversion result first, then call again with confirm=true',
          );
        }
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        const strMap = (v: unknown) =>
          v && typeof v === 'object' && !Array.isArray(v)
            ? (Object.fromEntries(
                Object.entries(v as Record<string, unknown>).map(([k, x]) => [
                  k,
                  String(x),
                ]),
              ) as Record<string, string>)
            : undefined;
        return this.opsForms.applyMasterConversion(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'fieldKey')!,
          this.str(args, 'masterId')!,
          {
            mappings: strMap(args.mappings),
            acceptSpelling: args.acceptSpelling === true,
            fillMap: strMap(args.fillMap),
            overwriteFill: args.overwriteFill === true,
          },
        );
      }
      case 'undo_master_conversion':
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.undoMasterConversion(
          org,
          actor.userId,
          this.str(args, 'undoId')!,
        );
      case 'merge_ops_master_items':
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.mergeMasterItems(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'fromItemId')!,
          this.str(args, 'intoItemId')!,
          args.confirm === true,
        );
      case 'save_ops_master_item':
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.saveMasterItem(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          {
            itemId: this.str(args, 'itemId') || null,
            answers: this.rec(args, 'answers') || {},
          },
        );
      case 'set_ops_master_item_active':
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.setMasterItemActive(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'itemId')!,
          args.active === true,
        );
      case 'archive_ops_form':
        // Owner's permission "forms" (Task Engine Settings → Permissions).
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        return this.opsForms.archiveForm(
          org,
          actor.userId,
          this.str(args, 'formId')!,
        );
      case 'delete_ops_form':
        // Owner's permission "forms" (Task Engine Settings → Permissions).
        await this.opsForms.assertCanEditForms(org, actor.userId, actor.role);
        requireConfirm(args, 'delete_ops_form');
        return this.opsForms.deleteForm(
          org,
          actor.userId,
          this.str(args, 'formId')!,
        );
      case 'submit_ops_form':
        return this.opsForms.submitForm(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          {
            payload: this.rec(args, 'payload') || {},
            sessionId: this.str(args, 'sessionId'),
            clientSubmissionId: this.str(args, 'clientSubmissionId'),
          },
        );
      case 'list_ops_form_submissions':
        return this.opsForms.listSubmissions(org, this.str(args, 'formId')!, {
          page: this.num(args, 'page'),
          limit: this.num(args, 'limit'),
          userId: actor.userId,
          q: this.str(args, 'q'),
          from: this.str(args, 'from'),
          to: this.str(args, 'to'),
          sortBy: this.str(args, 'sortBy'),
          sortDir:
            this.str(args, 'sortDir') === 'asc'
              ? 'asc'
              : this.str(args, 'sortDir') === 'desc'
                ? 'desc'
                : undefined,
        });
      case 'get_ops_form_submission':
        return this.opsForms.getSubmission(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'submissionId')!,
        );
      case 'update_ops_form_submission':
        return this.opsForms.updateSubmission(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'submissionId')!,
          {
            payload: this.rec(args, 'payload') || {},
            useCurrentForm: args?.useCurrentForm === true,
          },
        );
      case 'move_ops_form_entries_to_current_form': {
        const dryRun = args?.dryRun === true || args?.confirm !== true;
        if (!dryRun)
          requireConfirm(args, 'move_ops_form_entries_to_current_form');
        return this.opsForms.moveEntriesToCurrentForm(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          (this.rec(args, 'keyMap') || {}) as Record<string, string>,
          { dryRun, refreshLinks: args?.refreshLinks === true },
        );
      }
      case 'get_ops_form_data_health':
        return this.opsForms.dataHealth(
          org,
          actor.userId,
          this.str(args, 'formId')!,
        );
      case 'fix_ops_form_data': {
        const dryRun = args?.dryRun === true || args?.confirm !== true;
        if (!dryRun) requireConfirm(args, 'fix_ops_form_data');
        return this.opsForms.fixDataHealth(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          {
            dryRun,
            dropRemoved: args?.dropRemoved === true,
            outliers: Array.isArray(args?.outliers)
              ? (args.outliers as {
                  submissionId: string;
                  key: string;
                  factor: number;
                }[])
              : [],
          },
        );
      }
      case 'clear_ops_form_entry_history': {
        const dryRun = args?.dryRun === true || args?.confirm !== true;
        if (!dryRun) requireConfirm(args, 'clear_ops_form_entry_history');
        return this.opsForms.clearEntryHistory(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          { dryRun },
        );
      }
      case 'list_ops_form_submission_versions':
        return this.opsForms.listSubmissionVersions(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'submissionId')!,
        );
      case 'delete_ops_form_submission':
        requireConfirm(args, 'delete_ops_form_submission');
        return this.opsForms.deleteSubmission(
          org,
          actor.userId,
          this.str(args, 'formId')!,
          this.str(args, 'submissionId')!,
        );
      case 'get_ops_forms_flags':
        return this.opsForms.getFeatureFlags(org);
      case 'get_item_progress':
        return this.opsForms.blockWorkProgress(
          org,
          this.str(args, 'templateId') || null,
        );
      case 'list_formula_presets':
        return this.opsForms.getFormulaPresets(org);
      case 'save_formula_presets': {
        // Merged by id (or name for a new preset); listRemove {"presets": [id or name]} deletes.
        const saved = ((await this.opsForms.getFormulaPresets(org)).presets ||
          []) as unknown as Array<Record<string, unknown>>;
        const byName = new Map(saved.map((p) => [textKey(p.name), p.id]));
        const sent = Array.isArray(args.presets)
          ? (args.presets as Array<Record<string, unknown>>).map((p) =>
              p && !p.id && byName.get(textKey(p.name))
                ? { ...p, id: byName.get(textKey(p.name)) }
                : p,
            )
          : args.presets;
        const presetKey = (p: Record<string, unknown>) =>
          textKey(p?.id) || textKey(p?.name);
        const removeKeys = new Set(
          (
            (args.listRemove as Record<string, unknown[]> | undefined)
              ?.presets || []
          ).map((k) => textKey(byName.get(textKey(k)) ?? k)),
        );
        const merged = mergeListArg(
          { ...args, presets: sent, listRemove: undefined },
          'presets',
          saved,
          presetKey,
        );
        if (merged === undefined && !removeKeys.size)
          throw new BadRequestException(
            'Send presets, listRemove or listReplace',
          );
        const presets = (merged ?? saved).filter(
          (p) => !removeKeys.has(presetKey(p)),
        );
        return this.opsForms.saveFormulaPresets(org, actor.role, presets);
      }
      case 'list_ops_form_activity':
        return this.opsForms.listActivity(org);
      case 'query_ops_answers':
        return this.opsForms.queryFormAnswers(org, this.str(args, 'formId')!, {
          filters: Array.isArray(args.filters) ? (args.filters as any) : [],
          groupBy: this.str(args, 'groupBy') || null,
          measures: Array.isArray(args.measures) ? (args.measures as any) : [],
          from: this.str(args, 'from') || undefined,
          to: this.str(args, 'to') || undefined,
          rowsOf: this.str(args, 'rowsOf') || null,
        });
      case 'get_ops_form_analytics':
        return this.opsForms.getFormAnalytics(
          org,
          this.str(args, 'formId')!,
          this.num(args, 'days') || 30,
        );
      case 'list_ops_form_events':
        return this.opsForms.listEvents(org, this.str(args, 'formId')!);
      case 'list_ops_form_lookup_options': {
        const extraRaw = args.extraLabelKeys;
        const extraLabelKeys = Array.isArray(extraRaw)
          ? extraRaw.map((x) => String(x).trim()).filter(Boolean)
          : typeof extraRaw === 'string'
            ? extraRaw
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined;
        return this.opsForms.listLookupOptions(
          org,
          this.str(args, 'formId')!,
          this.str(args, 'q'),
          {
            limit: this.num(args, 'limit'),
            labelKey: this.str(args, 'labelKey'),
            extraLabelKeys,
            usedOnFormId: this.str(args, 'usedOnFormId'),
            usedFieldKey: this.str(args, 'usedFieldKey'),
            exceptSubmissionId: this.str(args, 'exceptSubmissionId'),
          },
        );
      }
      case 'list_ops_form_linked_submissions':
        return this.opsForms.listLinkedSubmissions(
          org,
          this.str(args, 'formId')!,
          this.str(args, 'otherFormId')!,
        );
      case 'get_ops_form_dashboard_widgets':
        return this.opsForms.getDashboardWidgets(
          org,
          this.str(args, 'formId')!,
        );
      case 'update_ops_form_dashboard_widgets': {
        const widgets = Array.isArray(args.widgets)
          ? (args.widgets as Array<{ widgetKey?: string; enabled?: boolean }>)
              .filter((w) => w && typeof w.widgetKey === 'string')
              .map((w) => ({
                widgetKey: String(w.widgetKey),
                enabled: w.enabled !== false,
              }))
          : [];
        return this.opsForms.upsertDashboardWidgets(
          org,
          this.str(args, 'formId')!,
          widgets,
          actor.userId,
        );
      }
      case 'open_ops_form_fill_session':
        return this.opsForms.openFillSession(
          org,
          actor.userId,
          this.str(args, 'formId')!,
        );
      case 'get_ops_costing_status':
        return this.opsCosting.status(org);
      case 'list_ops_cost_heads':
        return this.opsCosting.listHeads(org, {
          includeDeleted: args.includeDeleted === true,
        });
      case 'save_ops_cost_head': {
        const headId = this.str(args, 'headId');
        if (!headId) {
          return this.opsCosting.createHead(org, actor.userId, {
            name: args.name,
            unit: args.unit,
            rate: args.rate,
            effectiveFrom: args.effectiveFrom,
          });
        }
        const changesHead =
          args.name !== undefined ||
          args.unit !== undefined ||
          args.active !== undefined;
        if (changesHead) {
          await this.opsCosting.updateHead(org, headId, {
            name: args.name,
            unit: args.unit,
            active: args.active,
          });
        }
        if (args.rate !== undefined && args.rate !== null) {
          return this.opsCosting.setRate(org, actor.userId, headId, {
            rate: args.rate,
            effectiveFrom: args.effectiveFrom,
          });
        }
        const heads = await this.opsCosting.listHeads(org, {
          includeDeleted: true,
        });
        return heads.find((h) => h.id === headId);
      }
      case 'delete_ops_cost_rate':
        requireConfirm(args, 'delete_ops_cost_rate');
        return this.opsCosting.deleteRate(
          org,
          this.str(args, 'headId')!,
          this.str(args, 'rateId')!,
        );
      case 'delete_ops_cost_head':
        requireConfirm(args, 'delete_ops_cost_head');
        return this.opsCosting.deleteHead(org, this.str(args, 'headId')!);
      case 'set_ops_form_item_reference':
        return this.opsCosting.setItemReference(
          org,
          this.str(args, 'formId')!,
          args.mode == null && args.fieldKey == null
            ? null
            : { mode: args.mode, fieldKey: args.fieldKey },
        );
      case 'list_ops_cost_mappings':
        return this.opsCosting.listMappings(org, this.str(args, 'formId'));
      case 'map_ops_cost_field':
        return this.opsCosting.saveMapping(org, actor.userId, {
          id: args.mappingId,
          formId: args.formId,
          headId: args.headId,
          quantityMode: args.quantityMode,
          fieldKey: args.fieldKey,
          endFieldKey: args.endFieldKey,
          conditionFieldKey: args.conditionFieldKey,
          conditionEquals: args.conditionEquals,
          maxDurationHours: args.maxDurationHours,
          active: args.active,
        });
      case 'unmap_ops_cost_field':
        requireConfirm(args, 'unmap_ops_cost_field');
        return this.opsCosting.deleteMapping(org, this.str(args, 'mappingId')!);
      case 'get_ops_slip_costs':
        return this.opsCostBooking.slipCosts(
          org,
          this.str(args, 'submissionId')!,
        );
      case 'rebook_ops_costs':
        return this.opsCostBooking.rebook(org, {
          dryRun: args.dryRun !== false,
          scope: Array.isArray(args.scope) ? (args.scope as any) : undefined,
          formId: this.str(args, 'formId'),
          since: this.str(args, 'since'),
          limit: this.num(args, 'limit'),
          cursor: this.str(args, 'cursor'),
        });
      case 'list_ops_stock_items':
        return this.opsStock.listItems(org);
      case 'create_ops_stock_item':
        return this.opsStock.createItem(
          org,
          this.str(args, 'name')!,
          this.str(args, 'unit') || STOCK_DEFAULT_UNIT,
          actor.userId,
        );
      case 'update_ops_stock_item':
        return this.opsStock.updateItem(
          org,
          this.str(args, 'itemId')!,
          {
            name: this.str(args, 'name'),
            unit: this.str(args, 'unit'),
            onHand: this.num(args, 'onHand'),
            avgRate: this.num(args, 'avgRate'),
            reorderLevel:
              args.reorderLevel === null
                ? null
                : this.num(args, 'reorderLevel'),
            leadDays:
              args.leadDays === null ? null : this.num(args, 'leadDays'),
          },
          actor.userId,
        );
      case 'delete_ops_stock_item':
        requireConfirm(args, 'delete_ops_stock_item');
        return this.opsStock.deleteItem(
          org,
          this.str(args, 'itemId')!,
          actor.userId,
        );
      case 'list_ops_stock_links':
        return this.opsStock.listLinks(org);
      case 'link_ops_stock_field':
        return this.opsStock.linkField(
          org,
          this.str(args, 'formId')!,
          this.str(args, 'fieldKey')!,
          this.str(args, 'itemId')!,
          actor.userId,
          this.str(args, 'locationId'),
        );
      case 'unlink_ops_stock_field':
        requireConfirm(args, 'unlink_ops_stock_field');
        return this.opsStock.unlink(
          org,
          this.str(args, 'linkId')!,
          actor.userId,
        );
      case 'get_ops_block_cost':
        return this.opsStock.blockCost(org, this.str(args, 'q') || '');
      case 'get_ops_stock_overview':
        return this.opsStock.overview(org);
      case 'list_ops_low_stock':
        return this.opsStock.lowStock(org);
      case 'get_ops_stock_ledger':
        return this.opsStock.ledger(
          org,
          this.str(args, 'itemId')!,
          this.num(args, 'limit') ?? 300,
        );
      case 'move_ops_stock':
        return this.opsStock.manualMove(
          org,
          this.str(args, 'itemId')!,
          {
            kind: this.str(args, 'kind') as 'in' | 'out' | 'count' | 'waste',
            qty: this.num(args, 'qty') ?? NaN,
            rate: this.num(args, 'rate'),
            reason: this.str(args, 'reason') ?? '',
            vendorName: this.str(args, 'vendorName'),
            billNo: this.str(args, 'billNo'),
            locationId: this.str(args, 'locationId'),
            lotId: this.str(args, 'lotId'),
            lotCode: this.str(args, 'lotCode'),
          },
          actor.userId,
        );
      case 'get_ops_cost_report':
        return this.opsStock.costReport(org, {
          groupBy: this.str(args, 'groupBy'),
          groupField: this.str(args, 'groupField'),
          from: this.str(args, 'from'),
          to: this.str(args, 'to'),
          itemId: this.str(args, 'itemId'),
          mode: this.str(args, 'mode'),
          path: Array.isArray(args.path)
            ? (args.path as { by: string; key: string }[])
            : [],
        });
      case 'list_ops_cost_keys':
        return {
          keys: await this.opsStock.listCostKeys(org),
          suggestions: await this.opsStock.costKeySuggestions(org),
        };
      case 'set_ops_cost_key':
        return this.opsStock.addCostKey(
          org,
          {
            formId: this.str(args, 'formId')!,
            fieldKey: this.str(args, 'fieldKey')!,
            label: this.str(args, 'label') ?? '',
          },
          actor.userId,
        );
      case 'remove_ops_cost_key':
        requireConfirm(args, 'remove_ops_cost_key');
        return this.opsStock.removeCostKey(
          org,
          this.str(args, 'id')!,
          actor.userId,
        );
      case 'list_ops_stock_locations':
        return this.opsStock.listLocations(org);
      case 'save_ops_stock_location':
        return this.opsStock.saveLocation(
          org,
          {
            id: this.str(args, 'id'),
            name: this.str(args, 'name'),
            isDefault:
              typeof args.isDefault === 'boolean' ? args.isDefault : undefined,
            archived:
              typeof args.archived === 'boolean' ? args.archived : undefined,
          },
          actor.userId,
        );
      case 'get_ops_stock_places':
        return this.opsStock.itemPlaces(org, this.str(args, 'itemId')!);
      case 'transfer_ops_stock':
        return this.opsStock.transfer(
          org,
          this.str(args, 'itemId')!,
          {
            fromLocationId: this.str(args, 'fromLocationId')!,
            toLocationId: this.str(args, 'toLocationId')!,
            qty: this.num(args, 'qty') ?? NaN,
            reason: this.str(args, 'reason'),
            lotId: this.str(args, 'lotId'),
          },
          actor.userId,
        );
      case 'set_ops_stock_lots':
        return this.opsStock.setTrackLots(
          org,
          this.str(args, 'itemId')!,
          args.on === true,
          actor.userId,
        );
      case 'list_ops_reorder_suggestions':
        return this.opsPurchaseOrders.suggestions(org);
      case 'list_ops_purchase_orders':
        return this.opsPurchaseOrders.list(org, this.str(args, 'status'));
      case 'create_ops_purchase_order':
        return this.opsPurchaseOrders.create(org, actor.userId, {
          vendorName: this.str(args, 'vendorName') ?? '',
          vendorPhone: this.str(args, 'vendorPhone'),
          locationId: this.str(args, 'locationId'),
          note: this.str(args, 'note'),
          expectedOn: this.str(args, 'expectedOn'),
          lines: Array.isArray(args.lines)
            ? (args.lines as { itemId: string; qty: number; rate?: number }[])
            : [],
        });
      case 'update_ops_purchase_order':
        return this.opsPurchaseOrders.update(org, this.str(args, 'orderId')!, {
          vendorName: this.str(args, 'vendorName'),
          vendorPhone: this.str(args, 'vendorPhone'),
          locationId:
            args.locationId === null ? null : this.str(args, 'locationId'),
          note: this.str(args, 'note'),
          expectedOn: this.str(args, 'expectedOn'),
          lines: Array.isArray(args.lines)
            ? (args.lines as { itemId: string; qty: number; rate?: number }[])
            : undefined,
        });
      case 'approve_ops_purchase_order':
        requireConfirm(args, 'approve_ops_purchase_order');
        return this.opsPurchaseOrders.approve(
          org,
          this.str(args, 'orderId')!,
          actor.userId,
          actor.role,
        );
      case 'cancel_ops_purchase_order':
        requireConfirm(args, 'cancel_ops_purchase_order');
        return this.opsPurchaseOrders.cancel(org, this.str(args, 'orderId')!);
      case 'receive_ops_purchase_order':
        return this.opsPurchaseOrders.receive(
          org,
          this.str(args, 'orderId')!,
          {
            billNo: this.str(args, 'billNo'),
            lines: Array.isArray(args.lines)
              ? (args.lines as {
                  lineId: string;
                  qty: number;
                  rate?: number;
                  lotCode?: string;
                }[])
              : [],
          },
          actor.userId,
        );
      case 'get_ops_stock_rates':
        return this.opsStock.rateHistory(org, this.str(args, 'itemId')!);
      case 'list_ops_cost_fields':
        return this.opsStock.costFields(org);
      case 'list_ops_stock_link_suggestions':
        return this.opsStock.linkSuggestions(org);
      case 'upload_ops_media': {
        const uploaded = await this.operations.uploadOpsMedia(org, {
          fileName: this.str(args, 'fileName'),
          mimeType: this.str(args, 'mimeType'),
          fileData: this.str(args, 'fileData'),
          contextId: this.str(args, 'contextId'),
        });
        const downloadUrl = uploaded.storageKey
          ? buildMcpMediaDownloadUrl(org, uploaded.storageKey)
          : null;
        return { ...uploaded, downloadUrl };
      }

      case 'list_whatsapp_instances': {
        const rows = await this.whatsapp.getInstances(org, {
          userId: actor.userId,
          role: actor.role,
        });
        return {
          items: (Array.isArray(rows) ? rows : []).map((i: any) => ({
            id: i.id,
            name: i.name,
            phoneNumber: i.phoneNumber || null,
            status: i.status,
            provider: i.provider,
            aiMode: i.aiMode || null,
            // Deaf-number check (WhatsApp Web): ok | deaf | needs_relink | null.
            ackHealth: i.ackHealth ?? null,
            deafSince: i.deafSince ?? null,
            lastAutoRestartAt: i.lastAutoRestartAt ?? null,
          })),
        };
      }
      case 'list_whatsapp_groups':
        return this.whatsappGroups.listGroups(
          org,
          {
            search: this.str(args, 'search'),
            limit: Math.min(this.num(args, 'limit') || 50, 200),
            offset: this.num(args, 'offset') || 0,
          },
          scope,
        );
      case 'get_whatsapp_group':
        return this.whatsappGroups.getGroup(
          org,
          this.str(args, 'groupId')!,
          scope,
        );
      case 'get_whatsapp_group_messages':
        return this.whatsappGroups.getMessages(
          org,
          this.str(args, 'groupId')!,
          {
            limit: Math.min(this.num(args, 'limit') || 50, 100),
            before: this.str(args, 'before'),
            from: this.str(args, 'from'),
            to: this.str(args, 'to'),
            search: this.str(args, 'search'),
            sender: this.str(args, 'sender'),
            messageType: this.str(args, 'messageType'),
            compact: args.compact === true,
            onlyUnlinked: args.onlyUnlinked === true,
          },
          scope,
        );
      case 'get_whatsapp_groups_digest':
        return this.whatsappGroups.getDigest(
          org,
          {
            from: this.str(args, 'from'),
            to: this.str(args, 'to'),
            groupIds: Array.isArray(args.groupIds)
              ? (args.groupIds as unknown[]).filter((x): x is string => typeof x === 'string')
              : undefined,
            perGroup: this.num(args, 'perGroup'),
          },
          scope,
        );
      case 'get_whatsapp_group_message_image':
        return this.whatsappGroups.getMessageImage(
          org,
          this.str(args, 'groupId')!,
          this.str(args, 'messageId')!,
          scope,
        );
      case 'sync_whatsapp_groups':
        return this.whatsappGroups.syncFromEvolution(org, scope);
      case 'set_whatsapp_instance_purpose': {
        if (!['owner', 'admin'].includes(String(actor?.role || ''))) {
          throw new Error(
            'Only the owner or an admin can change what a WhatsApp number is used for',
          );
        }
        const purpose =
          this.str(args, 'purpose') === 'status_only' ? 'status_only' : 'full';
        return this.whatsapp.setPurpose(
          org,
          this.str(args, 'instanceId')!,
          purpose,
        );
      }
      case 'set_whatsapp_ai_mode': {
        const updated = await this.whatsapp.updateAiMode(
          org,
          this.str(args, 'instanceId')!,
          this.str(args, 'aiMode')!,
        );
        // Per-number override of the org's teamLateTakeoverOnPassive ("backup mode"); null clears it.
        if (
          typeof args.teamLateBackup === 'boolean' ||
          args.teamLateBackup === null
        ) {
          await this.whatsapp.setTeamLateBackup(
            org,
            this.str(args, 'instanceId')!,
            args.teamLateBackup,
          );
        }
        return updated;
      }

      case 'get_meta_ads_dashboard': {
        const to = this.str(args, 'to')
          ? new Date(this.str(args, 'to')!)
          : new Date();
        const from = this.str(args, 'from')
          ? new Date(this.str(args, 'from')!)
          : new Date(to.getTime() - 30 * 86400000);
        return this.metaDashboard.getDashboard(org, from, to);
      }
      case 'sync_meta_ads':
        return this.metaConnections.syncNow(org);
      case 'get_instagram_insights':
        return this.instagramInsights.getInsights(org, {
          from: this.str(args, 'from'),
          to: this.str(args, 'to'),
          postsLimit: this.num(args, 'postsLimit'),
          instanceId: this.str(args, 'instanceId'),
          instagramAccountId: this.str(args, 'instagramAccountId'),
        });
      case 'sync_instagram_insights':
        return this.instagramInsights.queueOrganizationSync(org);

      case 'list_nurture_playbooks':
        return this.nurturePlaybooks.findAll(org);
      case 'list_nurture_segments':
        return this.nurtureVocab.findAllSegments(org);
      case 'update_nurture_playbook':
        return this.nurturePlaybooks.update(
          org,
          this.str(args, 'playbookId')!,
          {
            name: this.str(args, 'name'),
            isActive: args.isActive as boolean | undefined,
          },
        );

      case 'get_work_target_progress':
        return this.workTargets.getProgress(org, {
          periodType: (this.str(args, 'periodType') as any) || 'day',
          from: this.str(args, 'from'),
          userId: this.str(args, 'userId'),
        });

      case 'set_work_targets': {
        const targetUserId = this.str(args, 'userId') || actor.userId;
        const targets: Array<{
          metric: 'calls' | 'tasks_completed';
          targetValue: number;
        }> = [];
        const calls = this.num(args, 'calls');
        const tasksCompleted = this.num(args, 'tasksCompleted');
        if (calls != null)
          targets.push({ metric: 'calls', targetValue: calls });
        if (tasksCompleted != null) {
          targets.push({
            metric: 'tasks_completed',
            targetValue: tasksCompleted,
          });
        }
        if (targets.length === 0) {
          throw new Error('Provide calls and/or tasksCompleted');
        }
        return this.workTargets.upsertTargets(org, targetUserId, actor.userId, {
          periodType: (this.str(args, 'periodType') as any) || 'day',
          from: this.str(args, 'from'),
          targets,
        });
      }

      case 'list_enquiries': {
        const statusRaw = this.str(args, 'status');
        const status = statusRaw
          ? statusRaw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
        return this.enquiries.listEnquiries(org, actor.userId, actor.role, {
          status,
        });
      }
      case 'list_lead_enquiries':
        return this.enquiries.listForLead(
          org,
          this.str(args, 'leadId')!,
          scope,
        );
      case 'review_enquiry':
        return this.enquiries.review(
          org,
          actor.userId,
          this.str(args, 'leadId')!,
          this.str(args, 'enquiryId')!,
          {
            decision: this.str(args, 'decision') as any,
            productId: this.str(args, 'productId'),
            rejectionReason: this.str(args, 'rejectionReason'),
          },
          scope,
        );

      case 'get_indiamart_connection':
        return this.indiamart.getOrCreate(org);
      case 'list_indiamart_leads':
        return this.indiamart.listRecentLeads(
          org,
          Math.min(this.num(args, 'limit') || 50, 50),
        );
      case 'pull_indiamart_leads':
        return this.indiamart.pullNow(org, {
          force: args.force === true,
          startTime: this.str(args, 'startTime'),
          endTime: this.str(args, 'endTime'),
        });

      // Reports are scoped like the app: agents see themselves, managers their team.
      case 'get_agent_reports_summary': {
        const { from, to } = this.dateRange(args);
        const s = await this.coverage.reportScope(
          actor,
          this.str(args, 'agentId'),
        );
        return this.agentReports.getSummary(
          org,
          from,
          to,
          s.agentId,
          s.allowedUserIds,
        );
      }
      case 'get_team_pulse': {
        const { from, to } = this.dateRange(args);
        const s = await this.coverage.reportScope(
          actor,
          this.str(args, 'agentId'),
        );
        return this.agentReports.getTeamPulse(
          org,
          from,
          to,
          s.agentId,
          s.allowedUserIds,
        );
      }
      case 'get_calls_summary': {
        const { from, to } = this.dateRange(args);
        const s = await this.coverage.reportScope(
          actor,
          this.str(args, 'agentId'),
        );
        return this.agentReports.getCallsSummary(
          org,
          from,
          to,
          s.agentId,
          s.allowedUserIds,
        );
      }
      case 'get_mobile_diagnostics':
        return this.agentDiagnostics.list(
          org,
          { userId: actor.userId, role: actor.role },
          {
            agentId: this.str(args, 'agentId'),
            kind: this.str(args, 'kind'),
            limit: this.num(args, 'limit'),
          },
        );
      case 'get_call_recordings_report': {
        const report = await this.recordingsReport.report(
          org,
          { userId: actor.userId, role: actor.role },
          {
            from: this.str(args, 'from'),
            to: this.str(args, 'to'),
            source: this.str(args, 'source'),
            agent: this.str(args, 'agent'),
            search: this.str(args, 'search'),
            page: this.num(args, 'page'),
            limit: this.num(args, 'limit'),
          },
        );
        // Transcripts can be long — keep the page readable; get_call_recording has the full text.
        return {
          ...report,
          items: report.items.map((i) => ({
            ...i,
            transcript: i.transcript ? i.transcript.slice(0, 1500) : null,
          })),
        };
      }
      case 'get_agent_health':
        return this.agentHealth.getOrgAgentHealth(org, {
          userId: actor.userId,
          role: actor.role,
        });

      case 'list_catalogs':
        return this.catalogs.findAll(org);
      case 'get_catalog':
        return this.catalogs.findOne(org, this.str(args, 'catalogId')!);

      case 'list_ai_behavior_rules':
        return filterListedRules(await this.aiRules.listRules(org), {
          search: this.str(args, 'search'),
          activeOnly: args.activeOnly === true,
        });
      case 'list_pricing_rules':
        return this.businessRules.listPricingRules(org);
      case 'list_objection_playbooks':
        return this.businessRules.listObjectionPlaybooks(org);
      case 'list_custom_intents':
        return this.businessRules.listCustomIntents(org);

      case 'list_notifications':
        return args.unreadOnly === false
          ? this.notifications.getAll(org, actor.userId)
          : this.notifications.getUnread(org, actor.userId);
      case 'mark_notification_read':
        return this.notifications.markAsRead(
          org,
          actor.userId,
          this.str(args, 'notificationId')!,
        );
      case 'mark_all_notifications_read':
        return this.notifications.markAllAsRead(org, actor.userId);

      case 'list_pending_approvals':
        return this.approvals.getPendingApprovals(org);
      case 'approve_request':
        return this.approvals.approveRequest(
          org,
          this.str(args, 'approvalId')!,
          actor.userId,
        );
      case 'reject_request':
        return this.approvals.rejectRequest(
          org,
          this.str(args, 'approvalId')!,
          actor.userId,
          this.str(args, 'reason'),
        );

      case 'get_ops_flow_flags':
        return this.operations.getFlowFlags(org);
      case 'update_ops_feature_flags':
        // Modules are turned on or off by Super Admin only (Organization → Modules).
        throw new ForbiddenException(
          'Modules are turned on or off by Leadhood Super Admin only',
        );

      case 'list_followup_campaigns':
        return this.followupCampaigns.list(org);

      case 'list_instagram_instances':
        return (await this.instagram.getInstance(org)).map(
          redactChannelSecretsForMcp,
        );
      case 'list_messenger_instances':
        return (await this.messenger.getInstances(org)).map(
          redactChannelSecretsForMcp,
        );

      case 'send_product_message': {
        const product = await this.products.findOne(
          org,
          this.str(args, 'productId')!,
        );
        const includeDetails = args.includeDetails !== false;
        const maxImages = Math.min(
          Math.max(this.num(args, 'maxImages') || 3, 0),
          8,
        );
        const price = Number((product as any).basePrice ?? 0);
        const currency = (product as any).currency || 'INR';
        const priceLine =
          Number.isFinite(price) && price > 0
            ? `${currency} ${price}`
            : 'Price on Request';
        const lines = [String((product as any).name || 'Product')];
        if (includeDetails) {
          lines.push(priceLine);
          const desc = String((product as any).description || '').trim();
          if (desc) lines.push(desc.slice(0, 1500));
        }
        const caption = lines.join('\n').trim();
        const images: string[] = [];
        const pushUrl = (u: unknown) => {
          if (typeof u === 'string' && u.trim() && images.length < maxImages) {
            images.push(u.trim());
          }
        };
        if (Array.isArray((product as any).images)) {
          for (const u of (product as any).images) pushUrl(u);
        }
        pushUrl((product as any).imageUrl);
        const content =
          images.length > 0
            ? JSON.stringify({ message: caption, images, documents: [] })
            : caption;
        return this.inbox.sendMessage(
          org,
          actor.userId,
          this.str(args, 'conversationId')!,
          content,
          // Kept on the message: the inbox shows the team the vendor of a vendor product.
          { productIds: [String((product as any).id)] },
          undefined,
          scope,
        );
      }

      // Custom dashboards (mcp-dashboards.tools.ts)
      case 'list_custom_dashboards': {
        const res = await this.dashboards.list(actor);
        const q = this.str(args, 'search')?.trim().toLowerCase();
        const group = this.str(args, 'group')?.trim().toLowerCase();
        return {
          ...res,
          dashboards: res.dashboards.filter(
            (d) =>
              (!q ||
                `${d.name} ${d.description ?? ''}`.toLowerCase().includes(q)) &&
              (!group ||
                (group === 'none'
                  ? !d.groupName
                  : (d.groupName ?? '').toLowerCase() === group)),
          ),
        };
      }
      case 'get_custom_dashboard':
        return this.dashboards.get(actor, this.str(args, 'dashboardId')!);
      case 'create_custom_dashboard':
        return this.dashboards.create(actor, {
          name: this.str(args, 'name')!,
          description: this.str(args, 'description'),
          html: this.str(args, 'html')!,
          icon: this.str(args, 'icon'),
          source: this.str(args, 'source') as any,
          pinned: typeof args.pinned === 'boolean' ? args.pinned : undefined,
          showInApp:
            typeof args.showInApp === 'boolean' ? args.showInApp : undefined,
          visibleToRoles: this.dashboardRoles(args),
          visibleToUserIds: this.dashboardUserIds(args),
          groupName: this.str(args, 'group'),
        });
      case 'update_custom_dashboard':
        return this.dashboards.update(actor, this.str(args, 'dashboardId')!, {
          name: this.str(args, 'name'),
          description: this.str(args, 'description'),
          html: this.str(args, 'html'),
          note: this.str(args, 'note'),
          icon: args.icon === 'auto' ? null : this.str(args, 'icon'),
          source: this.str(args, 'source') as any,
          pinned: typeof args.pinned === 'boolean' ? args.pinned : undefined,
          showInApp:
            typeof args.showInApp === 'boolean' ? args.showInApp : undefined,
          visibleToRoles: this.dashboardRoles(args),
          visibleToUserIds: this.dashboardUserIds(args),
          groupName: typeof args.group === 'string' ? args.group : undefined,
        });
      case 'list_custom_dashboard_versions':
        return this.dashboards.listVersions(
          actor,
          this.str(args, 'dashboardId')!,
        );
      case 'restore_custom_dashboard_version':
        return this.dashboards.restoreVersion(
          actor,
          this.str(args, 'dashboardId')!,
          this.num(args, 'version')!,
        );
      case 'delete_custom_dashboard':
        requireConfirm(args, 'delete_custom_dashboard');
        return this.dashboards.remove(actor, this.str(args, 'dashboardId')!);

      default:
        // Factory Task Engine (mcp-task-engine.executor.ts).
        if (this.taskEngine.handles(name))
          return this.taskEngine.dispatch(actor, name, args);
        // Lead Routing Rules (mcp-routing.executor.ts).
        if (this.routingTools.handles(name))
          return this.routingTools.dispatch(actor, name, args);
        // AI-native forms and group reading (mcp-forms-ai.executor.ts).
        if (this.formsAiTools.handles(name))
          return this.formsAiTools.dispatch(actor, name, args);
        // Ad AI: ad context, playbooks, speed to lead, ad lead score (mcp-ad-ai.executor.ts).
        if (this.adAiTools?.handles(name))
          return this.adAiTools.dispatch(actor, name, args);
        // AI Agent instructions, Agent Watch, business pulse (mcp-assistant.executor.ts).
        if (this.assistantTools?.handles(name))
          return this.assistantTools.dispatch(actor, name, args);
        // AI Agent Power Hour + weekly coaching (mcp-assistant-workday.executor.ts).
        if (this.assistantWorkdayTools?.handles(name))
          return this.assistantWorkdayTools.dispatch(actor, name, args);
        // Morning EM (mcp-morning-em.executor.ts).
        if (this.morningEmTools?.handles(name))
          return this.morningEmTools.dispatch(actor, name, args);
        // AI Employees (mcp-ai-employees.executor.ts).
        if (this.aiEmployeesTools?.handles(name))
          return this.aiEmployeesTools.dispatch(actor, name, args);
        // Browser hands: browser_* steps of a browser task (mcp-browser.executor.ts) and the
        // devices / tasks / lookup / settings tools (mcp-browser-admin.executor.ts).
        if (this.browserTools?.handles(name))
          return this.browserTools.dispatch(actor, name, args);
        // "How it works" guide videos (mcp-guide-videos.executor.ts).
        if (this.guideVideoTools?.handles(name))
          return this.guideVideoTools.dispatch(actor, name, args);
        // Trading desk part A (mcp-trading-sourcing.executor.ts).
        if (this.tradingSourcingTools?.handles(name))
          return this.tradingSourcingTools.dispatch(actor, name, args);
        if (this.browserAdminTools?.handles(name))
          return this.browserAdminTools.dispatch(actor, name, args);
        // Chain records board, record lookups, stock holds, starters (mcp-records.executor.ts).
        if (this.recordsTools.handles(name))
          return this.recordsTools.dispatch(actor, name, args);
        // Vastu Map projects and reports (mcp-vastu.executor.ts).
        if (this.vastuTools.handles(name))
          return this.vastuTools.dispatch(actor, name, args);
        // Catalogue analytics (mcp-catalog-analytics.executor.ts).
        if (this.catalogAnalyticsTools.handles(name))
          return this.catalogAnalyticsTools.dispatch(actor, name, args);
        // Digital pitches (mcp-pitch.executor.ts).
        if (this.pitchTools.handles(name))
          return this.pitchTools.dispatch(actor, name, args);
        // The business blog (mcp-blog.executor.ts).
        if (this.blogTools.handles(name))
          return this.blogTools.dispatch(actor, name, args);
        // The CRM on the business's own domain (mcp-app-domain.executor.ts).
        // Desktop mode dashboard desks (mcp-dashboard-desks.executor.ts).
        if (this.dashboardDeskTools.handles(name))
          return this.dashboardDeskTools.dispatch(actor, name, args);
        // Widget Studio custom widgets (mcp-custom-widgets.executor.ts).
        if (this.customWidgetTools.handles(name))
          return this.customWidgetTools.dispatch(actor, name, args);
        // Desktop mode preferences + live control (mcp-desktop-prefs.executor.ts).
        if (this.desktopPrefsTools.handles(name))
          return this.desktopPrefsTools.dispatch(actor, name, args);
        // Super Admin onboarding flow Veda runs (mcp-onboarding-flow.executor.ts).
        if (this.onboardingFlowTools?.handles(name))
          return this.onboardingFlowTools.dispatch(actor, name, args);
        if (this.appDomainTools.handles(name))
          return this.appDomainTools.dispatch(actor, name, args);
        // Super Admin → Developers (mcp-dev-access.executor.ts).
        if (this.devAccessTools.handles(name))
          return this.devAccessTools.dispatch(actor, name, args);
        // App usage: screens members open (mcp-app-usage.executor.ts).
        if (this.appUsageTools.handles(name))
          return this.appUsageTools.dispatch(actor, name, args);
        // Payment Collector: dues, reminders with a UPI link, GSTIN check (mcp-collections.executor.ts).
        if (this.collectionsTools.handles(name))
          return this.collectionsTools.dispatch(actor, name, args);
        // Website forms, CTAs, landing pages and domains (mcp-site-forms.executor.ts).
        if (this.siteFormsTools.handles(name))
          return this.siteFormsTools.dispatch(actor, name, args);
        // The workspace's own Leadhood plan, Razorpay (mcp-billing.executor.ts).
        if (this.billingTools.handles(name))
          return this.billingTools.dispatch(actor, name, args);
        if (this.aiCreditsTools.handles(name))
          return this.aiCreditsTools.dispatch(actor, name, args);
        // Tenants usage: credits, spend and margin per workspace (mcp-tenants-usage.executor.ts).
        if (this.tenantsUsageTools.handles(name))
          return this.tenantsUsageTools.dispatch(actor, name, args);
        // Super admin: AI Agent refusals (mcp-agent-refusals.executor.ts).
        if (this.agentRefusalTools?.handles(name))
          return this.agentRefusalTools.dispatch(actor, name, args);
        // AI test results: golden-set evaluations (mcp-ai-eval.executor.ts).
        if (this.aiEvalTools?.handles(name))
          return this.aiEvalTools.dispatch(actor, name, args);
        // Discovery data repair (mcp-discovery-repair.executor.ts).
        if (this.discoveryRepairTools?.handles(name))
          return this.discoveryRepairTools.dispatch(actor, name, args);
        // Catalog knowledge: not-stocked names, aliases, fit rules (mcp-catalog-knowledge.executor.ts).
        if (this.catalogKnowledgeTools?.handles(name))
          return this.catalogKnowledgeTools.dispatch(actor, name, args);
        // Teach product search (mcp-search-feedback.executor.ts).
        if (this.searchFeedbackTools?.handles(name))
          return this.searchFeedbackTools.dispatch(actor, name, args);
        // Product truth cards (mcp-truth-card.executor.ts).
        if (this.truthCardTools?.handles(name))
          return this.truthCardTools.dispatch(actor, name, args);
        // Discovery engine v2: photo / voice note / video (mcp-discovery-media.executor.ts).
        if (this.discoveryMediaTools?.handles(name))
          return this.discoveryMediaTools.dispatch(actor, name, args);
        // Product search engine v2 (mcp-discovery-v2.executor.ts).
        if (this.discoveryV2Tools?.handles(name))
          return this.discoveryV2Tools.dispatch(actor, name, args);
        // Super Admin platform tools: orgs, workspace type, module switches (mcp-platform.executor.ts).
        if (this.platformTools.handles(name))
          return this.platformTools.dispatch(actor, name, args);
        // Colony setup: flats, people, bill heads, handlers, settings (mcp-colony.executor.ts).
        if (this.colonyTools.handles(name))
          return this.colonyTools.dispatch(actor, name, args);
        // Settings → Connected Apps, outside MCP services (mcp-connected-apps.executor.ts).
        if (this.connectedAppsTools.handles(name))
          return this.connectedAppsTools.dispatch(actor, name, args);
        // WhatsApp Status planner (mcp-whatsapp-status.executor.ts).
        if (this.whatsappStatusTools.handles(name))
          return this.whatsappStatusTools.dispatch(actor, name, args);
        // Trading desk part B: close, fulfilment, approvals, control, Stone Gyaan (mcp-trading-close.executor.ts).
        if (this.tradingCloseTools.handles(name))
          return this.tradingCloseTools.dispatch(actor, name, args);
        // Core CRM routes that had no tool (audit 2026-11-10, mcp-core-gaps.executor.ts).
        if (this.coreGapsTools.handles(name))
          return this.coreGapsTools.dispatch(actor, name, args);
        // HeyGen avatar videos over Connected Apps (mcp-heygen-videos.executor.ts).
        if (this.heygenVideoTools.handles(name))
          return this.heygenVideoTools.dispatch(actor, name, args);
        // HeyGen auto video plan + drafts (mcp-heygen-plan.executor.ts).
        if (this.heygenPlanTools.handles(name))
          return this.heygenPlanTools.dispatch(actor, name, args);
        // AI + Human Video Studio (mcp-video-studio.executor.ts).
        if (this.videoStudioTools.handles(name))
          return this.videoStudioTools.dispatch(actor, name, args);
        // The studio agent: every studio edit from chat (mcp-studio-agent.executor.ts).
        if (this.studioAgentTools.handles(name))
          return this.studioAgentTools.dispatch(actor, name, args);
        // Video Studio avatar videos, rendered on our server (mcp-avatar-video.executor.ts).
        if (this.avatarVideoTools.handles(name))
          return this.avatarVideoTools.dispatch(actor, name, args);
        // Instagram / Facebook comments → DM → WhatsApp (mcp-social-comments.executor.ts).
        if (this.socialCommentTools.handles(name))
          return this.socialCommentTools.dispatch(actor, name, args);
        // Meta 360 social suite: insights, discovery, shop tags, moderation (mcp-social-suite.executor.ts).
        if (this.socialSuiteTools.handles(name))
          return this.socialSuiteTools.dispatch(actor, name, args);
        // Social Media posts (mcp-social-posts.executor.ts).
        if (this.socialPostTools.handles(name))
          return this.socialPostTools.dispatch(actor, name, args);
        // Social AI planner, offers, campaigns (mcp-social-ai.executor.ts).
        if (this.socialAiTools.handles(name))
          return this.socialAiTools.dispatch(actor, name, args);
        // Social performance, reviews, comment actions (mcp-social-growth.executor.ts).
        if (this.socialGrowthTools.handles(name))
          return this.socialGrowthTools.dispatch(actor, name, args);
        // Meta ads manager: campaign drafts, publish, recommendations, undo (mcp-meta-ads-manager.executor.ts).
        if (this.metaAdsManagerTools.handles(name))
          return this.metaAdsManagerTools.dispatch(actor, name, args);
        // Comment queue: other people's posts, AI drafts, a person posts (mcp-comment-assist.executor.ts).
        if (this.commentAssistTools.handles(name))
          return this.commentAssistTools.dispatch(actor, name, args);
        // LinkedIn outreach: AI notes, a person presses Send (mcp-linkedin-outreach.executor.ts).
        if (this.linkedinOutreachTools.handles(name))
          return this.linkedinOutreachTools.dispatch(actor, name, args);
        // Prospecting: people lists, work emails found and checked (mcp-prospecting.executor.ts).
        if (this.prospectingTools.handles(name))
          return this.prospectingTools.dispatch(actor, name, args);
        // AI Employees v2 "Wakes up when…" subscriptions (mcp-ai-employee-events.executor.ts).
        if (this.aiEmployeeEventTools.handles(name))
          return this.aiEmployeeEventTools.dispatch(actor, name, args);
        // Social accounts and template videos (mcp-social-accounts.executor.ts).
        if (this.socialAccountTools.handles(name))
          return this.socialAccountTools.dispatch(actor, name, args);
        // Proforma invoices, packing lists, templates, HSN (mcp-documents.executor.ts).
        if (this.documentTools.handles(name))
          return this.documentTools.dispatch(actor, name, args);
        // Catalog + order in chat: WhatsApp catalog, product messages, carts (mcp-commerce.executor.ts).
        if (this.commerceTools.handles(name))
          return this.commerceTools.dispatch(actor, name, args);
        // Email: addresses, mailboxes, domains, email chats (mcp-email.executor.ts).
        if (this.emailTools.handles(name))
          return this.emailTools.dispatch(actor, name, args);
        // Email marketing: campaigns, audiences, templates, reports (mcp-email-marketing.executor.ts).
        if (this.emailMarketingTools.handles(name))
          return this.emailMarketingTools.dispatch(actor, name, args);
        // Vendor suite: vendor check, photos, catalogues, outreach (mcp-vendor-suite.executor.ts).
        if (this.vendorSuiteTools.handles(name))
          return this.vendorSuiteTools.dispatch(actor, name, args);
        // IndiaMART BuyLead buying (mcp-buylead.executor.ts).
        if (this.buyLeadTools.handles(name))
          return this.buyLeadTools.dispatch(actor, name, args);
        if (this.captureHealthTools.handles(name))
          return this.captureHealthTools.dispatch(actor, name, args);
        if (this.captureSourcesTools.handles(name))
          return this.captureSourcesTools.dispatch(actor, name, args);
        if (this.onboardingTools.handles(name))
          return this.onboardingTools.dispatch(actor, name, args);
        // Setup helpers / onboarding playbooks (mcp-playbooks.executor.ts → browser-agent/playbooks).
        if (this.playbookTools.handles(name))
          return this.playbookTools.dispatch(actor, name, args);
        // Agent-led onboarding (mcp-onboarding-agent.executor.ts → onboarding/agent).
        if (this.onboardingAgentTools.handles(name))
          return this.onboardingAgentTools.dispatch(actor, name, args);
        // Agent memory v2 (mcp-memory.executor.ts → MemoryService).
        if (this.memoryTools.handles(name))
          return this.memoryTools.dispatch(actor, name, args);
        // Experience ledger, chat brain v3 P1 (mcp-ledger.executor.ts → LedgerService).
        if (this.ledgerTools.handles(name))
          return this.ledgerTools.dispatch(actor, name, args);
        // Sales ledger, package S1 (mcp-sales.executor.ts → modules/sales).
        if (this.salesTools.handles(name))
          return this.salesTools.dispatch(actor, name, args);
        // Data health, package S4 (mcp-data-quality.executor.ts → modules/data-quality).
        if (this.dataQualityTools.handles(name))
          return this.dataQualityTools.dispatch(actor, name, args);
        // Link every sale, package S2 (mcp-sale-linking.executor.ts → modules/sales/linking).
        if (this.saleLinkingTools.handles(name))
          return this.saleLinkingTools.dispatch(actor, name, args);
        // Sale values, package S3 (mcp-sales-value.executor.ts → modules/sales/value).
        if (this.salesValueTools.handles(name))
          return this.salesValueTools.dispatch(actor, name, args);
        // Meta signals, package M0 (mcp-meta-signals.executor.ts → modules/meta-ads).
        if (this.metaSignalsTools.handles(name))
          return this.metaSignalsTools.dispatch(actor, name, args);
        // Creative learning, package M3 (mcp-creative-learning.executor.ts).
        if (this.creativeLearningTools.handles(name))
          return this.creativeLearningTools.dispatch(actor, name, args);
        // Meta engine, package M4 (mcp-meta-engine.executor.ts).
        if (this.metaEngineTools.handles(name))
          return this.metaEngineTools.dispatch(actor, name, args);
        // Meta pixel on hosted pages, package M5 (mcp-site-pixel.executor.ts → modules/sites/pixel).
        if (this.sitePixelTools.handles(name))
          return this.sitePixelTools.dispatch(actor, name, args);
        // Meta audiences, package M2 (mcp-meta-audiences.executor.ts → modules/meta-ads).
        if (this.metaAudiencesTools.handles(name))
          return this.metaAudiencesTools.dispatch(actor, name, args);
        // Governed learning, chat brain v3 P9 (mcp-learning.executor.ts → modules/learning).
        if (this.learningTools.handles(name))
          return this.learningTools.dispatch(actor, name, args);
        if (this.reflectorTools.handles(name))
          return this.reflectorTools.dispatch(actor, name, args);
        if (this.moveChooserTools.handles(name))
          return this.moveChooserTools.dispatch(actor, name, args);
        // Sales limits, chat brain v3 P3 (mcp-policy.executor.ts → PolicyService).
        if (this.policyTools.handles(name))
          return this.policyTools.dispatch(actor, name, args);
        // Customer file, chat brain v3 P5 (mcp-customer-file.executor.ts → CustomerFileService).
        if (this.customerFileTools.handles(name))
          return this.customerFileTools.dispatch(actor, name, args);
        // Episodes and background thinking, chat brain v3 P7 (mcp-episodes.executor.ts).
        if (this.episodesTools.handles(name))
          return this.episodesTools.dispatch(actor, name, args);
        // Follow-ups, hand-over, lost reasons, win-back, chat brain v3 P14 (mcp-followups-v3.executor.ts).
        if (this.followupsV3Tools.handles(name))
          return this.followupsV3Tools.dispatch(actor, name, args);
        // Chat brain v3, P4 (mcp-brain-v3.executor.ts → BrainV3SettingsService).
        if (this.brainV3Tools?.handles(name))
          return this.brainV3Tools.dispatch(actor, name, args);
        // Agent reports / call sync reports (mcp-call-reports.executor.ts).
        if (this.callReportTools.handles(name))
          return this.callReportTools.dispatch(actor, name, args);
        // MCP coverage: app features added to MCP (own file to keep this one readable).
        if (this.coverage.handles(name))
          return this.coverage.dispatch(actor, name, args);
        return { error: `Unhandled tool: ${name}` };
    }
  }

  private dateRange(args: Record<string, unknown>) {
    // Default "now" rounds up to the next minute so repeat calls share the reports' caches
    // (keyed by the exact range); a millisecond "now" made every call a cache miss.
    const to = this.str(args, 'to')
      ? new Date(this.str(args, 'to')!)
      : new Date(Math.ceil(Date.now() / 60000) * 60000);
    const from = this.str(args, 'from')
      ? new Date(this.str(args, 'from')!)
      : new Date(to.getTime() - 7 * 86400000);
    return { from, to };
  }

  private async getCallRecordingPayload(
    actor: McpActor,
    noteId: string,
    includeAudio: boolean,
  ) {
    const note = await this.inbox.getCallRecordingNote(
      actor.organizationId,
      noteId,
      this.scope(actor),
    );
    const key =
      (note.storageKey && note.storageKey.replace(/^\/+/, '')) ||
      extractStorageKeyFromUrl(note.mediaUrl) ||
      null;
    const downloadUrl =
      key && this.isOwnedStorageKey(actor.organizationId, key)
        ? buildMcpMediaDownloadUrl(actor.organizationId, key)
        : null;

    const result: Record<string, unknown> = {
      ...note,
      downloadUrl,
      downloadUrlExpiresInHours: downloadUrl ? 6 : null,
      audioBase64: null as string | null,
      audioByteLength: null as number | null,
      audioIncluded: false,
      audioSkippedReason: null as string | null,
      analysisHint: downloadUrl
        ? 'Prefer audioBase64 when present (Claude sandbox often cannot fetch api.ventaiq.ai). Otherwise use downloadUrl.'
        : 'No storage key on this recording.',
    };

    if (!includeAudio) {
      result.audioSkippedReason = 'includeAudio=false';
      return result;
    }
    if (!key) {
      result.audioSkippedReason = 'missing_storage_key';
      return result;
    }

    const file = await this.storage.readObject(key);
    if (!file) {
      result.audioSkippedReason = 'file_not_found_in_storage';
      return result;
    }

    let buffer = file.buffer;
    if (!buffer && file.path) {
      const { promises: fs } = await import('node:fs');
      buffer = await fs.readFile(file.path);
    }
    if (!buffer?.length) {
      result.audioSkippedReason = 'empty_file';
      return result;
    }
    if (buffer.length > MCP_AUDIO_MAX_BYTES) {
      result.audioByteLength = buffer.length;
      result.audioSkippedReason = `file_too_large_${buffer.length}_bytes_max_${MCP_AUDIO_MAX_BYTES}`;
      result.mimeType = note.mimeType || file.mimeType;
      return result;
    }

    result.audioBase64 = buffer.toString('base64');
    result.audioByteLength = buffer.length;
    result.audioIncluded = true;
    result.mimeType = note.mimeType || file.mimeType;
    return result;
  }

  private isOwnedStorageKey(orgId: string, key: string): boolean {
    const k = key.replace(/^\/+/, '');
    return (
      k.startsWith(`inbound/${orgId}/`) ||
      k.startsWith(`outbound/${orgId}/`) ||
      k.startsWith(`action-card/${orgId}/`) ||
      k.startsWith(`products/${orgId}/`) ||
      k.startsWith(`ops/${orgId}/`)
    );
  }
}
