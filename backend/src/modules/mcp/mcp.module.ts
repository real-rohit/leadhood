import { Module, forwardRef } from '@nestjs/common';
import { MobileAppReleaseModule } from '../admin/mobile-app-release.module.js';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { ProductsModule } from '../products/products.module.js';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { FollowupsModule } from '../followups/followups.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TeamModule } from '../team/team.module.js';
import { KnowledgeSourcesModule } from '../knowledge-sources/knowledge-sources.module.js';
import { EscalationsModule } from '../escalations/escalations.module.js';
import { BroadcastsModule } from '../broadcasts/broadcasts.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { MetaAdsModule } from '../meta-ads/meta-ads.module.js';
import { MetaLeadgenModule } from '../meta-leadgen/meta-leadgen.module.js';
import { MetaAdsManagerModule } from '../meta-ads-manager/meta-ads-manager.module.js';
import { NurtureModule } from '../nurture/nurture.module.js';
import { WorkTargetsModule } from '../work-targets/work-targets.module.js';
import { IndiamartModule } from '../indiamart/indiamart.module.js';
import { AgentReportsModule } from '../agent-reports/agent-reports.module.js';
import { AgentHealthModule } from '../agent-health/agent-health.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { AiModule } from '../ai/ai.module.js';
import { BusinessRulesModule } from '../business-rules/business-rules.module.js';
import { InstagramModule } from '../instagram/instagram.module.js';
import { MessengerModule } from '../messenger/messenger.module.js';
import { CalendarModule } from '../calendar/calendar.module.js';
import { McpController } from './mcp.controller.js';
import { McpAdminController } from './mcp-admin.controller.js';
import { McpWellKnownController } from './mcp-well-known.controller.js';
import { McpKeysService } from './mcp-keys.service.js';
import { McpAuthService } from './mcp-auth.service.js';
import { McpOauthService } from './mcp-oauth.service.js';
import { McpProtocolService } from './mcp-protocol.service.js';
import { McpExecutorService } from './mcp-executor.service.js';
import { McpOrchestrationService } from './mcp-orchestration.service.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { McpCoverageExecutor } from './mcp-coverage.executor.js';
import { McpTaskEngineExecutor } from './mcp-task-engine.executor.js';
import { McpRoutingExecutor } from './mcp-routing.executor.js';
import { McpFormsAiExecutor } from './mcp-forms-ai.executor.js';
import { McpAdAiExecutor } from './mcp-ad-ai.executor.js';
import { McpAssistantExecutor } from './mcp-assistant.executor.js';
import { AssistantMemoryService } from '../assistant/assistant-memory.service.js';
import { AssistantHistoryService } from '../assistant/assistant-history.service.js';
import { AssistantHealthService } from '../assistant/assistant-health.service.js';
import { AssistantBrainService } from '../assistant/assistant-brain.service.js';
import { AssistantCoreModule } from '../assistant/assistant-core.module.js';
import { AssistantDraftsService } from '../assistant/assistant-drafts.service.js';
import { AssistantAutopilotService } from '../assistant/assistant-autopilot.service.js';
import { McpVastuExecutor } from './mcp-vastu.executor.js';
import { McpRecordsExecutor } from './mcp-records.executor.js';
import { McpPitchExecutor } from './mcp-pitch.executor.js';
import { McpCatalogAnalyticsExecutor } from './mcp-catalog-analytics.executor.js';
import { McpBlogExecutor } from './mcp-blog.executor.js';
import { McpAppDomainExecutor } from './mcp-app-domain.executor.js';
import { McpDevAccessExecutor } from './mcp-dev-access.executor.js';
import { DevAccessModule } from '../dev-access/dev-access.module.js';
import { McpAppUsageExecutor } from './mcp-app-usage.executor.js';
import { McpCollectionsExecutor } from './mcp-collections.executor.js';
import { ScreenViewsModule } from '../screen-views/screen-views.module.js';
import { McpDashboardDesksExecutor } from './mcp-dashboard-desks.executor.js';
import { McpCustomWidgetsExecutor } from './mcp-custom-widgets.executor.js';
import { McpWidgetBridgeController } from './mcp-widget-bridge.controller.js';
import { CustomWidgetsModule } from '../custom-widgets/custom-widgets.module.js';
import { McpDesktopPrefsExecutor } from './mcp-desktop-prefs.executor.js';
import { McpOnboardingFlowExecutor } from './mcp-onboarding-flow.executor.js';
import { McpSiteFormsExecutor } from './mcp-site-forms.executor.js';
import { SitesModule } from '../sites/sites.module.js';
import { WebsiteCheckModule } from '../website-check/website-check.module.js';
import { PitchesModule } from '../pitches/pitches.module.js';
import { VastuModule } from '../vastu/vastu.module.js';
import { McpBillingExecutor } from './mcp-billing.executor.js';
import { McpAiCreditsExecutor } from './mcp-ai-credits.executor.js';
import { McpTenantsUsageExecutor } from './mcp-tenants-usage.executor.js';
import { McpPlatformExecutor } from './mcp-platform.executor.js';
import { McpPlatformControlExecutor } from './mcp-platform-control.executor.js';
import { McpMediaLibraryExecutor } from './mcp-media-library.executor.js';
import {
  PlatformTemplatesService,
  TEMPLATE_TOOL_RUNNER,
} from '../platform-control/platform-templates.service.js';
import { PlatformPulseService } from '../platform-control/platform-pulse.service.js';
import { McpTemplateToolRunner } from '../platform-control/template-tool.runner.js';
import { SuperAdminGateModule } from '../super-admin-gate/super-admin-gate.module.js';
import { McpColonyExecutor } from './mcp-colony.executor.js';
import { ColonyModule } from '../colony/colony.module.js';
import { McpSuperAdminController } from './mcp-super-admin.controller.js';
import { McpDashboardLiveUpgradeController } from './mcp-dashboard-live-upgrade.controller.js';
import { McpDashboardLiveUpgradeService } from './mcp-dashboard-live-upgrade.service.js';
import { DesktopReleaseJobService } from './desktop-release-job.service.js';
import { AdminService } from '../admin/admin.service.js';
import { OrgModulesService } from '../admin/org-modules.service.js';
import { McpConnectedAppsExecutor } from './mcp-connected-apps.executor.js';
import { McpWhatsappStatusExecutor } from './mcp-whatsapp-status.executor.js';
import { McpCoreGapsExecutor } from './mcp-core-gaps.executor.js';
import { BlockBotModule } from '../block-bot/block-bot.module.js';
import { McpHeygenVideosExecutor } from './mcp-heygen-videos.executor.js';
import { McpHeygenPlanExecutor } from './mcp-heygen-plan.executor.js';
import { McpAvatarVideoExecutor } from './mcp-avatar-video.executor.js';
import { VideoStudioAvatarModule } from '../video-studio/avatar/avatar.module.js';
import { HeygenVideosModule } from '../heygen-videos/heygen-videos.module.js';
import { McpVideoStudioExecutor } from './mcp-video-studio.executor.js';
import { McpStudioAgentExecutor } from './mcp-studio-agent.executor.js';
import { McpGuideVideosExecutor } from './mcp-guide-videos.executor.js';
import { GuideVideosModule } from '../guide-videos/guide-videos.module.js';
import { McpTradingSourcingExecutor } from './mcp-trading-sourcing.executor.js';
import { TradingModule } from '../trading/trading.module.js';
import { VideoStudioModule } from '../video-studio/video-studio.module.js';
import { McpSocialCommentsExecutor } from './mcp-social-comments.executor.js';
import { McpSocialSuiteExecutor } from './mcp-social-suite.executor.js';
import { McpSocialPostsExecutor } from './mcp-social-posts.executor.js';
import { McpSocialAiExecutor } from './mcp-social-ai.executor.js';
import { McpSocialGrowthExecutor } from './mcp-social-growth.executor.js';
import { McpMetaAdsManagerExecutor } from './mcp-meta-ads-manager.executor.js';
import { McpCommentAssistExecutor } from './mcp-comment-assist.executor.js';
import { McpLinkedinOutreachExecutor } from './mcp-linkedin-outreach.executor.js';
import { McpProspectingExecutor } from './mcp-prospecting.executor.js';
import { ProspectingModule } from '../prospecting/prospecting.module.js';
import { McpAiEmployeeEventsExecutor } from './mcp-ai-employee-events.executor.js';
import { McpSocialAccountsExecutor } from './mcp-social-accounts.executor.js';
import { MarketingGrowthModule } from '../social/growth/marketing-growth.module.js';
import { VideosModule } from '../videos/videos.module.js';
import { SocialModule } from '../social/social.module.js';
import { WhatsappStatusModule } from '../whatsapp-status/whatsapp-status.module.js';
import { McpTradingCloseExecutor } from './mcp-trading-close.executor.js';
import { ConnectedAppsModule } from '../connected-apps/connected-apps.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { BillingInvoicesModule } from '../billing-invoices/billing-invoices.module.js';
import { SalesFunnelModule } from '../sales-funnel/sales-funnel.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { SupportDeskModule } from '../support-desk/support-desk.module.js';
import { SiteAnalyticsModule } from '../site-analytics/site-analytics.module.js';
import { McpDocumentsExecutor } from './mcp-documents.executor.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { CommerceModule } from '../commerce/commerce.module.js';
import { McpCommerceExecutor } from './mcp-commerce.executor.js';
import { McpEmailExecutor } from './mcp-email.executor.js';
import { McpEmailMarketingExecutor } from './mcp-email-marketing.executor.js';
import { EmailMarketingModule } from '../email-marketing/email-marketing.module.js';
import { McpVendorSuiteExecutor } from './mcp-vendor-suite.executor.js';
import { McpBuyLeadExecutor } from './mcp-buylead.executor.js';
import { McpCaptureHealthExecutor } from './mcp-capture-health.executor.js';
import { McpCaptureSourcesExecutor } from './mcp-capture-sources.executor.js';
import { McpOnboardingExecutor } from './mcp-onboarding.executor.js';
import { McpCallReportsExecutor } from './mcp-call-reports.executor.js';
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
import { EmailModule } from '../email/email.module.js';
import { TaskEngineModule } from '../task-engine/task-engine.module.js';
import { CustomDashboardsModule } from '../custom-dashboards/custom-dashboards.module.js';
import { DesktopPrefsModule } from '../desktop-prefs/desktop-prefs.module.js';
import { AgentIdentityModule } from '../agent-identity/agent-identity.module.js';
import { AgentRefusalsModule } from '../agent-refusals/agent-refusals.module.js';
import { McpAgentRefusalsExecutor } from './mcp-agent-refusals.executor.js';
import { AiEvalModule } from '../ai-eval/ai-eval.module.js';
import { McpAiEvalExecutor } from './mcp-ai-eval.executor.js';
import { McpDiscoveryRepairExecutor } from './mcp-discovery-repair.executor.js';
import { CatalogKnowledgeModule } from '../products/catalog-knowledge/catalog-knowledge.module.js';
import { McpCatalogKnowledgeExecutor } from './mcp-catalog-knowledge.executor.js';
import { DiscoveryFeedbackModule } from '../products/discovery-v2/feedback/discovery-feedback.module.js';
import { McpSearchFeedbackExecutor } from './mcp-search-feedback.executor.js';
import { McpDiscoveryV2Executor } from './mcp-discovery-v2.executor.js';
import { DiscoveryV2Module } from '../products/discovery-v2/discovery-v2.module.js';
import { TruthCardModule } from '../products/truth-card/truth-card.module.js';
import { McpTruthCardExecutor } from './mcp-truth-card.executor.js';
import { DiscoveryMediaModule } from '../products/discovery-v2/media/discovery-media.module.js';
import { McpDiscoveryMediaExecutor } from './mcp-discovery-media.executor.js';
import { McpDashboardBridgeController } from './mcp-dashboard-bridge.controller.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { WebMcpController } from './webmcp.controller.js';
import { WebMcpSettingsService } from './webmcp-settings.service.js';
import { MarketingMaterialsModule } from '../marketing-materials/marketing-materials.module.js';
import { AiLogInspectService } from '../ai/services/ai-log-inspect.service.js';
import { AiTuneupModule } from '../ai-tuneup/ai-tuneup.module.js';
import { McpAssistantWorkdayExecutor } from './mcp-assistant-workday.executor.js';
import { McpMorningEmExecutor } from './mcp-morning-em.executor.js';
import { MorningEmModule } from '../morning-em/morning-em.module.js';
import { McpAiEmployeesExecutor } from './mcp-ai-employees.executor.js';
import { McpBrowserExecutor } from './mcp-browser.executor.js';
import { McpBrowserAdminExecutor } from './mcp-browser-admin.executor.js';
import { AssistantPowerHourService } from '../assistant/assistant-power-hour.service.js';
import { AssistantCoachingService } from '../assistant/assistant-coaching.service.js';

@Module({
  imports: [
    SuperAdminGateModule,
    GuideVideosModule,
    ColonyModule,
    MobileAppReleaseModule,
    BillingModule,
    BillingInvoicesModule,
    ConnectedAppsModule,
    WhatsappStatusModule,
    forwardRef(() => TradingModule),
    forwardRef(() => BlockBotModule),
    HeygenVideosModule,
    forwardRef(() => VideoStudioModule),
    VideoStudioAvatarModule,
    forwardRef(() => SocialModule),
    ProspectingModule,
    forwardRef(() => MarketingGrowthModule),
    VideosModule,
    SalesFunnelModule,
    TenantsModule,
    DevAccessModule,
    forwardRef(() => SupportDeskModule),
    SiteAnalyticsModule,
    ConfigModule,
    DatabaseModule,
    AuthModule,
    EmailModule,
    EmailMarketingModule,
    forwardRef(() => LeadsModule),
    forwardRef(() => InboxModule),
    CustomersModule,
    ProductsModule,
    AnalyticsModule,
    forwardRef(() => FollowupsModule),
    forwardRef(() => TasksModule),
    TeamModule,
    KnowledgeSourcesModule,
    EscalationsModule,
    BroadcastsModule,
    OperationsModule,
    TaskEngineModule,
    forwardRef(() => EvolutionModule),
    MetaAdsModule,
    MetaLeadgenModule,
    MetaAdsManagerModule,
    forwardRef(() => NurtureModule),
    WorkTargetsModule,
    ScreenViewsModule,
    IndiamartModule,
    AgentReportsModule,
    AgentHealthModule,
    NotificationsModule,
    forwardRef(() => ApprovalsModule),
    forwardRef(() => AiModule),
    AiTuneupModule,
    forwardRef(() => VastuModule),
    PitchesModule,
    forwardRef(() => SitesModule),
    forwardRef(() => WebsiteCheckModule),
    forwardRef(() => BusinessRulesModule),
    InstagramModule,
    MessengerModule,
    CalendarModule,
    OrganizationsModule,
    CustomDashboardsModule,
    forwardRef(() => CustomWidgetsModule),
    DesktopPrefsModule,
    MorningEmModule,
    AgentIdentityModule,
    AgentRefusalsModule,
    AiEvalModule,
    CatalogKnowledgeModule,
    DiscoveryFeedbackModule,
    DiscoveryV2Module,
    TruthCardModule,
    DiscoveryMediaModule,
    MarketingMaterialsModule,
    DocumentsModule,
    CommerceModule,
    VendorsModule,
    AssistantCoreModule,
  ],
  controllers: [
    McpSuperAdminController,
    McpDashboardLiveUpgradeController,
    McpController,
    McpAdminController,
    McpWellKnownController,
    McpDashboardBridgeController,
    McpWidgetBridgeController,
    WebMcpController,
  ],
  providers: [
    McpKeysService,
    McpAuthService,
    McpOauthService,
    McpProtocolService,
    McpExecutorService,
    McpCoverageExecutor,
    McpTaskEngineExecutor,
    McpRoutingExecutor,
    McpFormsAiExecutor,
    McpAdAiExecutor,
    McpAssistantExecutor,
    AssistantDraftsService,
    AssistantAutopilotService,
    AssistantMemoryService,
    AssistantHistoryService,
    AssistantHealthService,
    AssistantBrainService,
    McpVastuExecutor,
    McpRecordsExecutor,
    McpPitchExecutor,
    McpCatalogAnalyticsExecutor,
    McpBlogExecutor,
    McpAppDomainExecutor,
    McpDevAccessExecutor,
    McpAppUsageExecutor,
    McpCollectionsExecutor,
    McpDashboardDesksExecutor,
    McpCustomWidgetsExecutor,
    McpDesktopPrefsExecutor,
    McpOnboardingFlowExecutor,
    McpSiteFormsExecutor,
    McpBillingExecutor,
    McpAiCreditsExecutor,
    McpTenantsUsageExecutor,
    McpAgentRefusalsExecutor,
    McpAiEvalExecutor,
    McpDiscoveryRepairExecutor,
    McpCatalogKnowledgeExecutor,
    McpSearchFeedbackExecutor,
    McpDiscoveryV2Executor,
    McpTruthCardExecutor,
    McpDiscoveryMediaExecutor,
    McpPlatformExecutor,
    McpDashboardLiveUpgradeService,
    // One-time after the Desktop release: live dashboards, widgets from dashboards, credits back.
    DesktopReleaseJobService,
    // Platform Control: templates for every area, applied through the area's own MCP tools.
    McpPlatformControlExecutor,
    McpMediaLibraryExecutor,
    PlatformTemplatesService,
    PlatformPulseService,
    McpTemplateToolRunner,
    { provide: TEMPLATE_TOOL_RUNNER, useExisting: McpTemplateToolRunner },
    McpColonyExecutor,
    AdminService,
    OrgModulesService,
    McpConnectedAppsExecutor,
    McpWhatsappStatusExecutor,
    McpTradingCloseExecutor,
    McpCoreGapsExecutor,
    McpHeygenVideosExecutor,
    McpHeygenPlanExecutor,
    McpVideoStudioExecutor,
    McpStudioAgentExecutor,
    McpGuideVideosExecutor,
    McpTradingSourcingExecutor,
    McpAvatarVideoExecutor,
    McpSocialCommentsExecutor,
    McpSocialSuiteExecutor,
    McpSocialPostsExecutor,
    McpSocialAiExecutor,
    McpSocialGrowthExecutor,
    McpMetaAdsManagerExecutor,
    McpCommentAssistExecutor,
    McpLinkedinOutreachExecutor,
    McpProspectingExecutor,
    McpAiEmployeeEventsExecutor,
    McpSocialAccountsExecutor,
    McpDocumentsExecutor,
    McpCommerceExecutor,
    McpEmailExecutor,
    McpEmailMarketingExecutor,
    McpVendorSuiteExecutor,
    McpBuyLeadExecutor,
    McpCaptureHealthExecutor,
    McpCaptureSourcesExecutor,
    McpOnboardingExecutor,
    McpPlaybooksExecutor,
    McpOnboardingAgentExecutor,
    McpMemoryExecutor,
    McpLedgerExecutor,
    McpSalesExecutor,
    McpDataQualityExecutor,
    McpSaleLinkingExecutor,
    McpSalesValueExecutor,
    McpMetaSignalsExecutor,
    McpCreativeLearningExecutor,
    McpMetaEngineExecutor,
    McpSitePixelExecutor,
    McpMetaAudiencesExecutor,
    McpLearningExecutor,
    McpReflectorExecutor,
    McpMoveChooserExecutor,
    McpPolicyExecutor,
    McpCustomerFileExecutor,
    McpEpisodesExecutor,
    McpFollowupsV3Executor,
    McpBrainV3Executor,
    McpCallReportsExecutor,
    McpOrchestrationService,
    WebMcpSettingsService,
    AiLogInspectService,
    PermissionsGuard,
    McpAssistantWorkdayExecutor,
    McpMorningEmExecutor,
    McpAiEmployeesExecutor,
    McpBrowserExecutor,
    McpBrowserAdminExecutor,
    AssistantPowerHourService,
    AssistantCoachingService,
  ],
  // The AI Agent (assistant module) runs MCP tools as the member.
  exports: [
    McpExecutorService,
    PlatformTemplatesService,
    PlatformPulseService,
    McpTemplateToolRunner,
  ],
})
export class McpModule {}
