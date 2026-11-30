'use client';

/**
 * Every screen's text in English / Hinglish / Hindi (other languages from
 * `public/i18n/<language>.json`, see ../languages.ts), for the web and (via
 * `node scripts/export-te-messages.mjs`) the mobile app. One message file
 * per area, every key prefixed with the file name (`webSales.…`); `app.…`
 * holds words many screens share. The reader's language is one setting,
 * shared with the Task Engine (own choice, else the org default, else English).
 */
import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TaskEngineService, type TaskEngineLanguage } from '@/services/task-engine.service';
import { TE_MESSAGES } from '../task-engine/messages';
import { TE_LANGUAGE_QUERY } from '../task-engine';
import {
  fromLocale,
  landingLanguage,
  languageDir,
  languageLocale,
  setCurrentLanguage,
  useLocaleFile,
  type AppLanguage,
} from '../languages';
import { APP_MESSAGES_COMMON } from './app';
import { MESSAGES as mobileTasks } from './mobileTasks';
import { MESSAGES as mobileOps } from './mobileOps';
import { MESSAGES as mobileInbox } from './mobileInbox';
import { MESSAGES as mobileSettings } from './mobileSettings';
import { MESSAGES as mobileSales } from './mobileSales';
import { MESSAGES as mobileMore } from './mobileMore';
import { MESSAGES as webWork } from './webWork';
import { MESSAGES as webSales } from './webSales';
import { MESSAGES as webSalesLedger } from './webSalesLedger';
import { MESSAGES as webDataHealth } from './webDataHealth';
import { MESSAGES as webSaleLinking } from './webSaleLinking';
import { MESSAGES as mobileSaleLinking } from './mobileSaleLinking';
import { MESSAGES as webSalesValue } from './webSalesValue';
import { MESSAGES as webMetaSignals } from './webMetaSignals';
import { MESSAGES as webCreativeLearning } from './webCreativeLearning';
import { MESSAGES as webMetaEngine } from './webMetaEngine';
import { MESSAGES as webSitePixel } from './webSitePixel';
import { MESSAGES as webMetaAudiences } from './webMetaAudiences';
import { MESSAGES as webSettings } from './webSettings';
import { MESSAGES as webColony } from './webColony';
import { MESSAGES as webDesktop } from './webDesktop';
import { MESSAGES as webAi } from './webAi';
import { MESSAGES as webMore } from './webMore';
import { MESSAGES as webCheck } from './webCheck';
import { MESSAGES as webSearch } from './webSearch';
import { MESSAGES as webAiAnswers } from './webAiAnswers';
import { MESSAGES as webWidget } from './webWidget';
import { MESSAGES as webImport } from './webImport';
import { MESSAGES as webCampaign } from './webCampaign';
import { MESSAGES as webEmailMarketing } from './webEmailMarketing';
import { MESSAGES as webCommentQueue } from './webCommentQueue';
import { MESSAGES as webSocialSuite } from './webSocialSuite';
import { MESSAGES as webLinkedinQueue } from './webLinkedinQueue';
import { MESSAGES as webProspecting } from './webProspecting';
import { MESSAGES as webLeadhood } from './webLeadhood';
import { MESSAGES as webColdEmail } from './webColdEmail';
import { MESSAGES as webBlog } from './webBlog';
import { MESSAGES as webBlogAi } from './webBlogAi';
import { MESSAGES as webRedirects } from './webRedirects';
import { MESSAGES as webBlogPlan } from './webBlogPlan';
import { MESSAGES as webBlogSearch } from './webBlogSearch';
import { MESSAGES as webLocal } from './webLocal';
import { MESSAGES as webBlogExport } from './webBlogExport';
import { MESSAGES as webBlogPhoto } from './webBlogPhoto';
import { MESSAGES as webSeo } from './webSeo';
import { MESSAGES as webBlogPreview } from './webBlogPreview';
import { MESSAGES as webBlogAssist } from './webBlogAssist';
import { MESSAGES as webBlogEditor } from './webBlogEditor';
import { MESSAGES as webBlogHealth } from './webBlogHealth';
import { MESSAGES as webBlogCanvas } from './webBlogCanvas';
import { MESSAGES as webBlogPublish } from './webBlogPublish';
import { MESSAGES as webSiteDomain } from './webSiteDomain';
import { MESSAGES as webEmailSending } from './webEmailSending';
import { MESSAGES as webMail } from './webMail';
import { MESSAGES as webAppDomain } from './webAppDomain';
import { MESSAGES as webAuthOtp } from './webAuthOtp';
import { MESSAGES as webFormHealth } from './webFormHealth';
import { MESSAGES as webSiteForms } from './webSiteForms';
import { MESSAGES as webMetaConnect } from './webMetaConnect';
import { MESSAGES as webConnections } from './webConnections';
import { MESSAGES as webAdsManager } from './webAdsManager';
import { MESSAGES as webMetaGoals } from './webMetaGoals';
import { MESSAGES as webAdAi } from './webAdAi';
import { MESSAGES as webCommerce } from './webCommerce';
import { MESSAGES as webWaCloud } from './webWaCloud';
import { MESSAGES as webBlogSite } from './webBlogSite';
import { MESSAGES as webDocs } from './webDocs';
import { MESSAGES as webDocsSettings } from './webDocsSettings';
import { MESSAGES as mobileDocs } from './mobileDocs';
import { MESSAGES as mobileSalesLedger } from './mobileSalesLedger';
import { MESSAGES as mobileSalesValue } from './mobileSalesValue';
import { MESSAGES as mobileSocial } from './mobileSocial';
import { MESSAGES as mobileMeta } from './mobileMeta';
import { MESSAGES as mobileStudioRecorder } from './mobileStudioRecorder';
import { MESSAGES as mobileStudioTools } from './mobileStudioTools';
import { MESSAGES as mobileStudioAgent } from './mobileStudioAgent';
import { MESSAGES as mobileStudioBackground } from './mobileStudioBackground';
import { MESSAGES as webStudioBackground } from './webStudioBackground';
import { MESSAGES as webVastu } from './webVastu';
import { MESSAGES as webRecords } from './webRecords';
import { MESSAGES as webMasters } from './webMasters';
import { MESSAGES as webPitch } from './webPitch';
import { MESSAGES as webTenants } from './webTenants';
import { MESSAGES as webDevAccess } from './webDevAccess';
import { MESSAGES as webSiteAnalytics } from './webSiteAnalytics';
import { MESSAGES as webAppUsage } from './webAppUsage';
import { MESSAGES as webAgentRefusals } from './webAgentRefusals';
import { MESSAGES as webBotCenter } from './webBotCenter';
import { MESSAGES as webPlatform } from './webPlatform';
import { MESSAGES as webOnboardingFlow } from './webOnboardingFlow';
import { MESSAGES as mobileTenants } from './mobileTenants';
import { MESSAGES as webCatalogAnalytics } from './webCatalogAnalytics';
import { MESSAGES as webSignupOnboarding } from './webSignupOnboarding';
import { MESSAGES as webCaptureAutopilot } from './webCaptureAutopilot';
import { MESSAGES as webCaptureLearning } from './webCaptureLearning';
import { MESSAGES as webCaptureHealth } from './webCaptureHealth';
import { MESSAGES as webCaptureSources } from './webCaptureSources';
import { MESSAGES as webCaptureDatasets } from './webCaptureDatasets';
import { MESSAGES as webBrowserPlaybooks } from './webBrowserPlaybooks';
import { MESSAGES as webCaptureSchedules } from './webCaptureSchedules';
import { MESSAGES as webAgent } from './webAgent';
import { MESSAGES as mobileAgent } from './mobileAgent';
import { MESSAGES as webTuneup } from './webTuneup';
import { MESSAGES as webAiTests } from './webAiTests';
import { MESSAGES as webAiTraining } from './webAiTraining';
import { MESSAGES as webBrainV3Review } from './webBrainV3Review';
import { MESSAGES as webCatalogKnowledge } from './webCatalogKnowledge';
import { MESSAGES as webSearchFeedback } from './webSearchFeedback';
import { MESSAGES as webDiscoveryV2 } from './webDiscoveryV2';
import { MESSAGES as truthCards } from './truthCards';
import { MESSAGES as webTruthCards } from './webTruthCards';
import { MESSAGES as webAiSearchTests } from './webAiSearchTests';
import { MESSAGES as webAgentSettings } from './webAgentSettings';
import { MESSAGES as webBrief } from './webBrief';
import { MESSAGES as mobileAgentSettings } from './mobileAgentSettings';
import { MESSAGES as webCompanion } from './webCompanion';
import { MESSAGES as webMcpHints } from './webMcpHints';
import { MESSAGES as guideVideos } from './guideVideos';
import { MESSAGES as captionStyles } from './captionStyles';
import { MESSAGES as webDesktopAgentCursor } from './webDesktopAgentCursor';
import { MESSAGES as webSuperAdminGate } from './webSuperAdminGate';
import { MESSAGES as webOnboarding } from './webOnboarding';
import { MESSAGES as onboardingChecklist } from './onboardingChecklist';
import { MESSAGES as webSignupBrief } from './webSignupBrief';
import { MESSAGES as webSignupWatch } from './webSignupWatch';
import { MESSAGES as onboardingFeatures } from './onboardingFeatures';
import { MESSAGES as webMemory } from './webMemory';
import { MESSAGES as webPolicy } from './webPolicy';
import { MESSAGES as webCustomerFile } from './webCustomerFile';
import { MESSAGES as webEpisodes } from './webEpisodes';
import { MESSAGES as webFollowupsV3 } from './webFollowupsV3';
import { MESSAGES as mobileEpisodes } from './mobileEpisodes';
import { MESSAGES as mobileAiTraining } from './mobileAiTraining';
import { MESSAGES as mobileSearchFeedback } from './mobileSearchFeedback';
import { MESSAGES as mobileCustomerFile } from './mobileCustomerFile';
import { MESSAGES as webBrainV3 } from './webBrainV3';
import { MESSAGES as webBrainV3Setup } from './webBrainV3Setup';
import { MESSAGES as webBrainEditor } from './webBrainEditor';
import { MESSAGES as mobileBrainEditor } from './mobileBrainEditor';
import { MESSAGES as webReflector } from './webReflector';
import { MESSAGES as webMoveChooser } from './webMoveChooser';
import { MESSAGES as webVideo } from './webVideo';
import { MESSAGES as webVideoPlan } from './webVideoPlan';
import { MESSAGES as webVideoRecorder } from './webVideoRecorder';
import { MESSAGES as webVideoEditor } from './webVideoEditor';
import { MESSAGES as webVideoPro } from './webVideoPro';
import { MESSAGES as webVideoStudio } from './webVideoStudio';
import { MESSAGES as webVideoAvatar } from './webVideoAvatar';
import { MESSAGES as webDiscovery } from './webDiscovery';
import { MESSAGES as webDiscoveryMedia } from './webDiscoveryMedia';
import { MESSAGES as galleryCheck } from './galleryCheck';
import { MESSAGES as webEmployees } from './webEmployees';
import { MESSAGES as webEmployeesV2 } from './webEmployeesV2';
import { MESSAGES as desktopEmployees } from './desktopEmployees';
import { MESSAGES as webAgentPanel } from './webAgentPanel';
import { MESSAGES as webEmployeesText } from './webEmployeesText';
import { MESSAGES as mobileEmployees } from './mobileEmployees';
import { MESSAGES as webAiCredits } from './webAiCredits';
import { MESSAGES as webTeamApp } from './webTeamApp';
import { MESSAGES as webDesktopMenubar } from './webDesktopMenubar';
import { MESSAGES as webOnboardingCosts } from './webOnboardingCosts';
import { MESSAGES as webMorningEm } from './webMorningEm';
import { MESSAGES as webTenantsUsage } from './webTenantsUsage';
import { MESSAGES as webSupportDesk } from './webSupportDesk';
import { MESSAGES as webBotReviewGroup } from './webBotReviewGroup';
import { MESSAGES as webBrowserHands } from './webBrowserHands';
import { MESSAGES as extPanel } from './extPanel';
import { MESSAGES as webStudio } from './webStudio';
import { MESSAGES as webStudioSteps } from './webStudioSteps';
import { MESSAGES as webStudioProcess } from './webStudioProcess';
import { MESSAGES as webStudioLibrary } from './webStudioLibrary';
import { MESSAGES as webStudioFlow } from './webStudioFlow';
import { MESSAGES as webStudioVoice } from './webStudioVoice';
import { MESSAGES as webStudioTwin } from './webStudioTwin';
import { MESSAGES as webStudioPhotoAvatar } from './webStudioPhotoAvatar';
import { MESSAGES as webStudioModels } from './webStudioModels';
import { MESSAGES as webStudioBriefs } from './webStudioBriefs';
import { MESSAGES as webStudioBrainstorm } from './webStudioBrainstorm';
import { MESSAGES as webStudioAgent } from './webStudioAgent';
import { MESSAGES as webStudioTranslate } from './webStudioTranslate';
import { MESSAGES as webStudioBuild } from './webStudioBuild';
import { MESSAGES as webStudioWizard } from './webStudioWizard';
import { MESSAGES as webStudioTiers } from './webStudioTiers';
import { MESSAGES as webStudioCredits } from './webStudioCredits';
import { MESSAGES as webStudioTrust } from './webStudioTrust';
import { MESSAGES as webStudioTools } from './webStudioTools';
import { MESSAGES as webStudioSkills } from './webStudioSkills';
import { MESSAGES as webStudioAutoEdit } from './webStudioAutoEdit';
import { MESSAGES as webStudioReview } from './webStudioReview';
import { MESSAGES as webStudioAgentApi } from './webStudioAgentApi';
import { MESSAGES as webDesktopWidgets } from './webDesktopWidgets';
import { MESSAGES as webCalendar } from './webCalendar';
import { MESSAGES as webDesktopDesks } from './webDesktopDesks';
import { MESSAGES as webWidgetStudio } from './webWidgetStudio';
import { MESSAGES as webDesktopCustomize } from './webDesktopCustomize';
import { MESSAGES as webDesktopLife } from './webDesktopLife';
import { MESSAGES as webDesktopFx } from './webDesktopFx';
import { MESSAGES as mobileStudio } from './mobileStudio';
import { MESSAGES as webTrading } from './webTrading';

export const APP_MESSAGES = {
  ...TE_MESSAGES,
  ...APP_MESSAGES_COMMON,
  ...mobileTasks,
  ...mobileOps,
  ...mobileInbox,
  ...mobileSettings,
  ...mobileSales,
  ...mobileMore,
  ...webWork,
  ...webAgentRefusals,
  ...webBotCenter,
  ...webSales,
  ...webSalesLedger,
  ...webDataHealth,
  ...webSaleLinking,
  ...mobileSaleLinking,
  ...webSalesValue,
  ...webMetaSignals,
  ...webCreativeLearning,
  ...webMetaEngine,
  ...webSitePixel,
  ...webMetaAudiences,
  ...webSettings,
  ...webColony,
  ...webDesktop,
  ...webAi,
  ...webMore,
  ...webCheck,
  ...webSearch,
  ...webAiAnswers,
  ...webWidget,
  ...webImport,
  ...webCampaign,
  ...webEmailMarketing,
  ...webCommentQueue,
  ...webSocialSuite,
  ...webLinkedinQueue,
  ...webProspecting,
  ...webLeadhood,
  ...webColdEmail,
  ...webBlog,
  ...webBlogAi,
  ...webRedirects,
  ...webBlogPlan,
  ...webBlogSearch,
  ...webLocal,
  ...webBlogExport,
  ...webBlogPhoto,
  ...webSeo,
  ...webBlogPreview,
  ...webBlogAssist,
  ...webBlogEditor,
  ...webBlogHealth,
  ...webBlogCanvas,
  ...webBlogPublish,
  ...webSiteDomain,
  ...webEmailSending,
  ...webMail,
  ...webAppDomain,
  ...webAuthOtp,
  ...webFormHealth,
  ...webSiteForms,
  ...webMetaConnect,
  ...webConnections,
  ...webAdsManager,
  ...webMetaGoals,
  ...webAdAi,
  ...webCommerce,
  ...webWaCloud,
  ...webBlogSite,
  ...webDocs,
  ...webDocsSettings,
  ...mobileDocs,
  ...mobileSalesLedger,
  ...mobileSalesValue,
  ...mobileSocial,
  ...mobileMeta,
  ...mobileStudioRecorder,
  ...mobileStudioTools,
  ...mobileStudioAgent,
  ...mobileStudioBackground,
  ...webStudioBackground,
  ...webVastu,
  ...webRecords,
  ...webMasters,
  ...webPitch,
  ...webTenants,
  ...webDevAccess,
  ...webSiteAnalytics,
  ...webAppUsage,
  ...webPlatform,
  ...webOnboardingFlow,
  ...mobileTenants,
  ...webCatalogAnalytics,
  ...webSignupOnboarding,
  ...webCaptureAutopilot,
  ...webCaptureLearning,
  ...webCaptureHealth,
  ...webCaptureSources,
  ...webCaptureDatasets,
  ...webBrowserPlaybooks,
  ...webCaptureSchedules,
  ...webAgent,
  ...mobileAgent,
  ...webTuneup,
  ...webAiTests,
  ...webAiTraining,
  ...webBrainV3Review,
  ...webCatalogKnowledge,
  ...webSearchFeedback,
  ...webDiscoveryV2,
  ...truthCards,
  ...webTruthCards,
  ...webAiSearchTests,
  ...webAgentSettings,
  ...webBrief,
  ...mobileAgentSettings,
  ...webCompanion,
  ...webMcpHints,
  ...guideVideos,
  ...captionStyles,
  ...webDesktopAgentCursor,
  ...webSuperAdminGate,
  ...webOnboarding,
  ...onboardingChecklist,
  ...webSignupBrief,
  ...webSignupWatch,
  ...onboardingFeatures,
  ...webMemory,
  ...webPolicy,
  ...webCustomerFile,
  ...webEpisodes,
  ...webFollowupsV3,
  ...mobileEpisodes,
  ...mobileAiTraining,
  ...mobileSearchFeedback,
  ...mobileCustomerFile,
  ...webBrainV3,
  ...webBrainV3Setup,
  ...webBrainEditor,
  ...mobileBrainEditor,
  ...webReflector,
  ...webMoveChooser,
  ...webVideo,
  ...webVideoPlan,
  ...webVideoRecorder,
  ...webVideoEditor,
  ...webVideoPro,
  ...webVideoStudio,
  ...webVideoAvatar,
  ...webDiscovery,
  ...webDiscoveryMedia,
  ...galleryCheck,
  ...webEmployees,
  ...webEmployeesV2,
  ...desktopEmployees,
  ...webAgentPanel,
  ...webEmployeesText,
  ...mobileEmployees,
  ...webAiCredits,
  ...webTeamApp,
  ...webDesktopMenubar,
  ...webOnboardingCosts,
  ...webMorningEm,
  ...webTenantsUsage,
  ...webSupportDesk,
  ...webBotReviewGroup,
  ...webBrowserHands,
  ...extPanel,
  ...webStudio,
  ...webStudioSteps,
  ...webStudioProcess,
  ...webStudioLibrary,
  ...webStudioFlow,
  ...webStudioVoice,
  ...webStudioTwin,
  ...webStudioPhotoAvatar,
  ...webStudioModels,
  ...webStudioBriefs,
  ...webStudioBrainstorm,
  ...webStudioAgent,
  ...webStudioTranslate,
  ...webStudioBuild,
  ...webStudioWizard,
  ...webStudioTiers,
  ...webStudioCredits,
  ...webStudioTrust,
  ...webStudioTools,
  ...webStudioSkills,
  ...webStudioAutoEdit,
  ...webStudioReview,
  ...webStudioAgentApi,
  ...webDesktopWidgets,
  ...webCalendar,
  ...webDesktopDesks,
  ...webWidgetStudio,
  ...webDesktopCustomize,
  ...webDesktopLife,
  ...webDesktopFx,
  ...mobileStudio,
  ...webTrading,
};

export type AppKey = keyof typeof APP_MESSAGES;
export type AppParams = Record<string, string | number | null | undefined>;
export type AppT = (key: AppKey, params?: AppParams) => string;

/** Text for `key` in `lang` (English when missing), with `{name}` filled. */
export function appText(lang: TaskEngineLanguage, key: AppKey, params: AppParams = {}): string {
  const entry = APP_MESSAGES[key] as { english: string; hinglish: string; hindi: string } | undefined;
  const text = (entry && (lang === 'hindi' || lang === 'hinglish' ? entry[lang] || entry.english : fromLocale(lang, entry.english))) || (key ? String(key) : '');
  return text.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = params[name];
    return v === null || v === undefined ? '' : String(v);
  });
}

function hasSession(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage.getItem('accessToken'));
  } catch {
    return false;
  }
}

/** The reader's language and `t()` for it. Dates use `locale`. */
export function useT() {
  const { data } = useQuery({
    queryKey: TE_LANGUAGE_QUERY,
    queryFn: () => TaskEngineService.language(),
    staleTime: 5 * 60_000,
    retry: false,
    // Pages opened without signing in (shared form links, login) read English:
    // /app-language needs a login, and a 401 would send the visitor to /login.
    enabled: hasSession(),
  });
  // Before signing in (login, sign-up, shared links) pages use the language picked on the website.
  const [siteLang, setSiteLang] = useState<AppLanguage | null>(null);
  useEffect(() => setSiteLang(landingLanguage()), []);
  const lang: TaskEngineLanguage = data?.language ?? (hasSession() ? 'english' : siteLang ?? 'english');
  const ready = useLocaleFile(lang);
  useEffect(() => setCurrentLanguage(lang), [lang]);
  // `ready` in the deps: screens re-render with the words once the file has loaded.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const t: AppT = useCallback((key, params) => appText(lang, key, params), [lang, ready]);
  return { t, lang, locale: languageLocale(lang), dir: languageDir(lang) };
}
