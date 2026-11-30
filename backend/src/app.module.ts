import { ColonyModule } from './modules/colony/colony.module.js';
import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { validateEnv } from './config/env.config';
import { DatabaseModule } from './core/database/database.module';
import { RedisModule } from './core/redis/redis.module';
import { QueueModule } from './core/queue/queue.module';
import { RealtimeModule } from './infrastructure/realtime/realtime.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { AuthModule } from './shared/auth/auth.module';
import { EventsModule } from './core/events/events.module';
import { LoggerModule } from './core/logger/logger.module';
import { RequestLoggerMiddleware } from './core/logger/request-logger.middleware';
import { LatencyModule } from './core/latency/latency.module.js';
import { ProductsModule } from './modules/products/products.module';
import { LeadsModule } from './modules/leads/leads.module';
import { LeadFieldsModule } from './modules/leads/lead-fields/lead-fields.module.js';
import { AiStopLabelsModule } from './modules/inbox/ai-stop-labels/ai-stop-labels.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { VendorsModule } from './modules/vendors/vendors.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { TeamModule } from './modules/team/team.module';
import { InboxModule } from './modules/inbox/inbox.module.js';
import { AiModule } from './modules/ai/ai.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { EvolutionModule } from './modules/evolution/evolution.module.js';
import { PlaygroundModule } from './modules/playground/playground.module.js';
import { BusinessRulesModule } from './modules/business-rules/business-rules.module.js';
import { KnowledgeSourcesModule } from './modules/knowledge-sources/knowledge-sources.module.js';
import { MarketingMaterialsModule } from './modules/marketing-materials/marketing-materials.module.js';
import { VastuModule } from './modules/vastu/vastu.module.js';
import { PitchesModule } from './modules/pitches/pitches.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { CommerceModule } from './modules/commerce/commerce.module.js';
import { ApprovalsModule } from './modules/approvals/approvals.module.js';
import { FollowupsModule } from './modules/followups/followups.module.js';
import { BroadcastsModule } from './modules/broadcasts/broadcasts.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { InstagramModule } from './modules/instagram/instagram.module.js';
import { MessengerModule } from './modules/messenger/messenger.module.js';
import { EmailModule } from './modules/email/email.module.js';
import { EmailMarketingModule } from './modules/email-marketing/email-marketing.module.js';
import { ProspectingModule } from './modules/prospecting/prospecting.module.js';
import { EscalationsModule } from './modules/escalations/escalations.module.js';
import { PortfolioModule } from './modules/portfolio/portfolio.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { AgentReportsModule } from './modules/agent-reports/agent-reports.module.js';
import { AgentHealthModule } from './modules/agent-health/agent-health.module.js';
import { NurtureModule } from './modules/nurture/nurture.module.js';
import { IndiamartModule } from './modules/indiamart/indiamart.module.js';
import { BlockBotModule } from './modules/block-bot/block-bot.module.js';
import { MetaAdsModule } from './modules/meta-ads/meta-ads.module.js';
import { MetaConnectionCoreModule } from './modules/meta-connection/meta-connection-core.module.js';
import { MetaLeadgenModule } from './modules/meta-leadgen/meta-leadgen.module.js';
import { MetaAdsManagerModule } from './modules/meta-ads-manager/meta-ads-manager.module.js';
import { CreativeLearningModule } from './modules/meta-ads/creative-learning/creative-learning.module.js';
import { MetaEngineModule } from './modules/meta-engine/meta-engine.module.js';
import { SocialModule } from './modules/social/social.module.js';
import { SitesModule } from './modules/sites/sites.module.js';
import { SitePixelModule } from './modules/sites/pixel/site-pixel.module.js';
import { AppDomainsModule } from './modules/app-domains/app-domains.module.js';
import { WebsiteCheckModule } from './modules/website-check/website-check.module.js';
import { VideosModule } from './modules/videos/videos.module.js';
import { ConnectedAppsModule } from './modules/connected-apps/connected-apps.module.js';
import { WhatsappStatusModule } from './modules/whatsapp-status/whatsapp-status.module.js';
import { HeygenVideosModule } from './modules/heygen-videos/heygen-videos.module.js';
import { VideoStudioModule } from './modules/video-studio/video-studio.module.js';
import { StudioAgentModule } from './modules/video-studio/agent/studio-agent.module.js';
import { VideoWorkerModule } from './modules/video-worker/video-worker.module.js';
import { VideoStudioAvatarModule } from './modules/video-studio/avatar/avatar.module.js';
import { WorkTargetsModule } from './modules/work-targets/work-targets.module.js';
import { MorningEmModule } from './modules/morning-em/morning-em.module.js';
import { ScreenViewsModule } from './modules/screen-views/screen-views.module.js';
import { GuideVideosModule } from './modules/guide-videos/guide-videos.module.js';
import { TradingModule } from './modules/trading/trading.module.js';
import { DesktopPrefsModule } from './modules/desktop-prefs/desktop-prefs.module.js';
import { AgentIdentityModule } from './modules/agent-identity/agent-identity.module.js';
import { AgentRefusalsModule } from './modules/agent-refusals/agent-refusals.module.js';
import { BotCommandCenterModule } from './modules/bot-command-center/bot-command-center.module.js';
import { OnboardingFlowModule } from './modules/onboarding-flow/onboarding-flow.module.js';
import { CustomDashboardsModule } from './modules/custom-dashboards/custom-dashboards.module.js';
import { CustomWidgetsModule } from './modules/custom-widgets/custom-widgets.module.js';
import { OnboardingModule } from './modules/onboarding/onboarding.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { BillingInvoicesModule } from './modules/billing-invoices/billing-invoices.module.js';
import { SalesFunnelModule } from './modules/sales-funnel/sales-funnel.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';
import { DevAccessModule } from './modules/dev-access/dev-access.module.js';
import { SupportDeskModule } from './modules/support-desk/support-desk.module.js';
import { SupportAgentModule } from './modules/support-desk/support-agent.module.js';
import { SiteAnalyticsModule } from './modules/site-analytics/site-analytics.module.js';
import { SuperAdminGateModule } from './modules/super-admin-gate/super-admin-gate.module.js';
import { OperationsModule } from './modules/operations/operations.module.js';
import { TaskEngineModule } from './modules/task-engine/task-engine.module.js';
import { McpModule } from './modules/mcp/mcp.module.js';
import { PlatformAccessLogModule } from './modules/platform-control/platform-access-log.module.js';
import { PlatformControlModule } from './modules/platform-control/platform-control.module.js';
import { AssistantModule } from './modules/assistant/assistant.module.js';
import { AiEmployeesV2Module } from './modules/ai-employees/ai-employees-v2.module.js';
import { BrowserPlaybooksModule } from './modules/browser-agent/playbooks/browser-playbooks.module.js';
import { MemoryModule } from './modules/memory/memory.module.js';
import { LedgerModule } from './modules/ledger/ledger.module.js';
import { SalesModule } from './modules/sales/sales.module.js';
import { DataQualityModule } from './modules/data-quality/data-quality.module.js';
import { SaleLinkingModule } from './modules/sales/linking/sale-linking.module.js';
import { SalesValueModule } from './modules/sales/value/sales-value.module.js';
import { SaleWonNoticeModule } from './modules/sales/won-notice/sale-won-notice.module.js';
import { LearningModule } from './modules/learning/learning.module.js';
import { EpisodesModule } from './modules/episodes/episodes.module.js';
import { PolicyModule } from './modules/policy/policy.module.js';
import { OnboardingAgentModule } from './modules/onboarding/agent/onboarding-agent.module.js';
import { CalendarModule } from './modules/calendar/calendar.module.js';
import { AiTuneupModule } from './modules/ai-tuneup/ai-tuneup.module.js';
import { AiEvalModule } from './modules/ai-eval/ai-eval.module.js';
import { SimModule } from './modules/ai-eval/sim/sim.module.js';
import { ReflectorModule } from './modules/learning/reflector/reflector.module.js';
import { MoveChooserModule } from './modules/learning/bandit/move-chooser.module.js';
import { CatalogKnowledgeModule } from './modules/products/catalog-knowledge/catalog-knowledge.module.js';
import { TruthCardModule } from './modules/products/truth-card/truth-card.module.js';
import { DiscoveryMediaModule } from './modules/products/discovery-v2/media/discovery-media.module.js';
import { DiscoveryV2Module } from './modules/products/discovery-v2/discovery-v2.module.js';
import { DiscoveryFeedbackModule } from './modules/products/discovery-v2/feedback/discovery-feedback.module.js';
import { OrgModuleRouteInterceptor } from './shared/interceptors/org-module-route.interceptor.js';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { OrgTimezoneInterceptor } from './shared/interceptors/org-timezone.interceptor.js';
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    DatabaseModule,
    RedisModule,
    QueueModule,
    RealtimeModule,
    StorageModule,
    EventsModule,
    AuthModule,
    LoggerModule,
    LatencyModule,
    ProductsModule,
    LeadsModule,
    LeadFieldsModule,
    AiStopLabelsModule,
    CustomersModule,
    VendorsModule,
    AnalyticsModule,
    OrganizationsModule,
    TeamModule,
    InboxModule,
    AiModule,
    AdminModule,
    EvolutionModule,
    BlockBotModule,
    PlaygroundModule,
    BusinessRulesModule,
    KnowledgeSourcesModule,
    MarketingMaterialsModule,
    VastuModule,
    PitchesModule,
    DocumentsModule,
    CommerceModule,
    ApprovalsModule,
    FollowupsModule,
    BroadcastsModule,
    NotificationsModule,
    InstagramModule,
    MessengerModule,
    EmailModule,
    EmailMarketingModule,
    ProspectingModule,
    EscalationsModule,
    PortfolioModule,
    TasksModule,
    AgentReportsModule,
    AgentHealthModule,
    WorkTargetsModule,
    MorningEmModule,
    ScreenViewsModule,
    GuideVideosModule,
    TradingModule,
    DesktopPrefsModule,
    AgentIdentityModule,
    AgentRefusalsModule,
    BotCommandCenterModule,
    OnboardingFlowModule,
    OnboardingModule,
    BillingModule,
    BillingInvoicesModule,
    SalesFunnelModule,
    TenantsModule,
    DevAccessModule,
    SupportDeskModule,
    SupportAgentModule,
    SiteAnalyticsModule,
    SuperAdminGateModule,
    OperationsModule,
    TaskEngineModule,
    NurtureModule,
    IndiamartModule,
    MetaConnectionCoreModule,
    MetaAdsModule,
    MetaLeadgenModule,
    MetaAdsManagerModule,
    CreativeLearningModule,
    // M4: Meta engine daily loop + owner page (off by default).
    MetaEngineModule,
    SocialModule,
    SitesModule,
    // M5: Meta pixel on hosted pages (settings, public config + beacons, health).
    SitePixelModule,
    AppDomainsModule,
    WebsiteCheckModule,
    VideosModule,
    ConnectedAppsModule,
    WhatsappStatusModule,
    HeygenVideosModule,
    VideoStudioModule,
    StudioAgentModule,
    VideoWorkerModule,
    VideoStudioAvatarModule,
    McpModule,
    PlatformAccessLogModule,
    PlatformControlModule,
    AssistantModule,
    AiEmployeesV2Module,
    BrowserPlaybooksModule,
    MemoryModule,
    LedgerModule,
    SalesModule,
    DataQualityModule,
    SaleLinkingModule,
    SalesValueModule,
    SaleWonNoticeModule,
    LearningModule,
    EpisodesModule,
    PolicyModule,
    OnboardingAgentModule,
    CustomDashboardsModule,
    CustomWidgetsModule,
    CalendarModule,
    AiTuneupModule,
    AiEvalModule,
    // Chat brain v3 P12: reflector + lesson tests, simulated customers.
    ReflectorModule,
    // Chat brain v3 P13: move chooser among approved alternatives.
    MoveChooserModule,
    SimModule,
    CatalogKnowledgeModule,
    TruthCardModule,
    DiscoveryMediaModule,
    DiscoveryV2Module,
    DiscoveryFeedbackModule,
    ColonyModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Org timezone context for every org-scoped request (reports, day keys).
    { provide: APP_INTERCEPTOR, useClass: OrgTimezoneInterceptor },
    // Areas switched off for the org answer "module off" (colony workspaces, Super Admin switches).
    { provide: APP_INTERCEPTOR, useClass: OrgModuleRouteInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes('*');
  }
}
