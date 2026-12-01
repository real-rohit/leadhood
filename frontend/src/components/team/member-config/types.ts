import type { AppKey } from '@/i18n/app';
import type { AppLanguage } from '@/i18n/languages';

/** One member setup (backend organizations/member-config.util.ts MemberConfig). */
export interface MemberConfig {
  allowedNavSections: string[] | null;
  grantedPermissions: string[];
  /** false = the owner lets this phone past the health gate. */
  healthGate: boolean;
  /** null on the keys below = default for the member's role. */
  captureCalls: boolean | null;
  canChangeCallSync: boolean | null;
  dailyTarget: boolean | null;
  onboardingTour: boolean | null;
  landingPage: LandingPage | null;
  /** Side menu pages (phone + web) and phone bottom tabs; null = from the old sections. */
  drawer: string[] | null;
  tabs: string[] | null;
  /** Tasks page: kinds, whose tasks, where it opens, filters and extras. */
  tasksKinds: string[] | null;
  tasksScope: TasksScope | null;
  tasksStartTab: string | null;
  tasksStartSegment: string | null;
  /** How the team's Task Engine lists are grouped (null = the org's / chain's default). */
  tasksGroupBy: string | null;
  tasksFilters: string[] | null;
  tasksTools: string[] | null;
  /** Inbox card parts besides the name (null = all but phone). */
  inboxCard: string[] | null;
  /**
   * Tasks card parts per task kind. A save changes only the kinds in it;
   * { kind: null } = that kind back to every part, null = all kinds back.
   */
  tasksCard: Record<string, string[] | null> | null;
  workLanguage: WorkLanguage | null;
  /** AI Agent screen: the app opens on it (null = off, the default). */
  aiAgent: boolean | null;
  /** AI Agent switches (backend member-app-config.ts); null = default. */
  aiAgentPanel: boolean | null;
  aiAgentCallAssist: boolean | null;
  aiAgentGhostReply: boolean | null;
  aiAgentSendDirect: boolean | null;
  aiAgentNudgesPerDay: number | null;
  aiAgentCoaching: boolean | null;
  aiAgentVoice: boolean | null;
  aiAgentMotion: AiAgentMotion | null;
  aiAgentSounds: boolean | null;
  /** "Fewer like this": { kind: { until } } (7 days, weekly reset). */
  aiAgentQuiet: Record<string, { until: string }> | null;
  aiAgentSkipPrepUntil: string | null;
  /** Member overrides of org schedules: { key: { on, until? } }. */
  aiAgentSchedules: Record<string, { on: boolean; until?: string }> | null;
  /**
   * Morning Brief setup. The Morning Brief card saves it on its own
   * (/assistant/brief/:userId); it only travels with the form so a whole-config save keeps it.
   */
  aiAgentBrief?: Record<string, unknown> | null;
}

export type AiAgentMotion = 'full' | 'less' | 'off';

/** Every AI Agent key the member page edits (backend AI_AGENT_APP_KEYS). */
export const AI_AGENT_CONFIG_KEYS = [
  'aiAgent',
  'aiAgentPanel',
  'aiAgentCallAssist',
  'aiAgentGhostReply',
  'aiAgentSendDirect',
  'aiAgentNudgesPerDay',
  'aiAgentCoaching',
  'aiAgentVoice',
  'aiAgentMotion',
  'aiAgentSounds',
  'aiAgentQuiet',
  'aiAgentSkipPrepUntil',
  'aiAgentSchedules',
] as const;

/** Keys of aiAgentSchedules (backend AI_AGENT_SCHEDULE_KEYS). */
export const AI_AGENT_SCHEDULE_KEYS = [
  'edition',
  'wrapup',
  'nightlyPrep',
  'coachPrecompute',
  'nudge.handoff',
  'nudge.promise_due',
  'nudge.quote_waiting',
  'nudge.going_cold',
  'nudge.buying_signal',
  'nudge.visit_tomorrow',
] as const;

export type ConfigKey = Exclude<keyof MemberConfig, 'aiAgentBrief'>;
export type TasksScope = 'own' | 'team';

export const CONFIG_KEYS: ConfigKey[] = [
  'allowedNavSections',
  'grantedPermissions',
  'healthGate',
  'captureCalls',
  'canChangeCallSync',
  'dailyTarget',
  'onboardingTour',
  'landingPage',
  'drawer',
  'tabs',
  'tasksKinds',
  'tasksScope',
  'tasksStartTab',
  'tasksStartSegment',
  'tasksGroupBy',
  'tasksFilters',
  'tasksTools',
  'inboxCard',
  'tasksCard',
  'workLanguage',
  'aiAgent',
  'aiAgentPanel',
  'aiAgentCallAssist',
  'aiAgentGhostReply',
  'aiAgentSendDirect',
  'aiAgentNudgesPerDay',
  'aiAgentCoaching',
  'aiAgentVoice',
  'aiAgentMotion',
  'aiAgentSounds',
  'aiAgentQuiet',
  'aiAgentSkipPrepUntil',
  'aiAgentSchedules',
];

/** Message keys for each setting's name (translate with t()). */
export const CONFIG_KEY_LABELS: Record<ConfigKey, AppKey> = {
  allowedNavSections: 'webSettings.memberConfig.key.allowedNavSections',
  grantedPermissions: 'webSettings.memberConfig.key.grantedPermissions',
  healthGate: 'webSettings.memberConfig.key.healthGate',
  captureCalls: 'webSettings.memberConfig.key.captureCalls',
  canChangeCallSync: 'webSettings.memberConfig.key.canChangeCallSync',
  dailyTarget: 'webSettings.memberConfig.key.dailyTarget',
  onboardingTour: 'webSettings.memberConfig.key.onboardingTour',
  landingPage: 'webSettings.memberConfig.key.landingPage',
  drawer: 'webSettings.memberConfig.key.drawer',
  tabs: 'webSettings.memberConfig.key.tabs',
  tasksKinds: 'webSettings.memberConfig.key.tasksKinds',
  tasksScope: 'webSettings.memberConfig.key.tasksScope',
  tasksStartTab: 'webSettings.memberConfig.key.tasksStart',
  tasksStartSegment: 'webSettings.memberConfig.key.tasksStart',
  tasksGroupBy: 'webSettings.memberConfig.key.tasksGroupBy',
  tasksFilters: 'webSettings.memberConfig.key.tasksFilters',
  tasksTools: 'webSettings.memberConfig.key.tasksTools',
  inboxCard: 'webSettings.memberConfig.key.inboxCard',
  tasksCard: 'webSettings.memberConfig.key.tasksCard',
  workLanguage: 'webSettings.memberConfig.key.workLanguage',
  aiAgent: 'webAgent.memberConfig.label',
  aiAgentPanel: 'webAgent.settings.panel.label',
  aiAgentCallAssist: 'webAgent.settings.callAssist.label',
  aiAgentGhostReply: 'webAgent.settings.ghostReply.label',
  aiAgentSendDirect: 'webAgent.settings.sendDirect.label',
  aiAgentNudgesPerDay: 'webAgent.settings.nudgesPerDay.label',
  aiAgentCoaching: 'webAgent.settings.coaching.label',
  aiAgentVoice: 'webAgentSettings.member.voice',
  aiAgentMotion: 'webAgent.settings.motion.label',
  aiAgentSounds: 'webAgent.settings.sounds.label',
  aiAgentQuiet: 'webAgentSettings.member.quiet',
  aiAgentSkipPrepUntil: 'webAgentSettings.member.skipPrep',
  aiAgentSchedules: 'webAgentSettings.member.schedules',
};

/** 'auto' or a phone page id (backend member-pages.ts). */
export type LandingPage = string;
export type WorkLanguage = AppLanguage;

export const EMPTY_CONFIG: MemberConfig = {
  allowedNavSections: null,
  grantedPermissions: [],
  healthGate: true,
  captureCalls: null,
  canChangeCallSync: null,
  dailyTarget: null,
  onboardingTour: null,
  landingPage: null,
  drawer: null,
  tabs: null,
  tasksKinds: null,
  tasksScope: null,
  tasksStartTab: null,
  tasksStartSegment: null,
  tasksGroupBy: null,
  tasksFilters: null,
  tasksTools: null,
  inboxCard: null,
  tasksCard: null,
  workLanguage: null,
  aiAgent: null,
  aiAgentPanel: null,
  aiAgentCallAssist: null,
  aiAgentGhostReply: null,
  aiAgentSendDirect: null,
  aiAgentNudgesPerDay: null,
  aiAgentCoaching: null,
  aiAgentVoice: null,
  aiAgentMotion: null,
  aiAgentSounds: null,
  aiAgentQuiet: null,
  aiAgentSkipPrepUntil: null,
  aiAgentSchedules: null,
};

/** What the phone actually does (backend member-app-config ResolvedAppConfig). */
export interface ResolvedAppConfig {
  captureCalls: boolean;
  canChangeCallSync: boolean;
  healthGate: boolean;
  dailyTarget: boolean;
  onboardingTour: boolean;
  /** A page id ('none' = no phone page). */
  landingPage: LandingPage;
  workLanguage: string | null;
  drawer: string[];
  tabs: string[];
  tasks: ResolvedTasksPage;
  inboxCard: string[];
  tasksCard: Record<string, string[]>;
  pagesChosen: boolean;
  /** AI Agent is on (unset from older servers = off). */
  aiAgent?: boolean;
  /** AI Agent switches with defaults applied (absent on older servers). */
  aiAgentPanel?: boolean;
  aiAgentCallAssist?: boolean;
  aiAgentGhostReply?: boolean;
  aiAgentSendDirect?: boolean;
  aiAgentNudgesPerDay?: number | null;
  aiAgentCoaching?: boolean;
  aiAgentVoice?: boolean;
  aiAgentMotion?: AiAgentMotion;
  aiAgentSounds?: boolean;
  aiAgentQuiet?: Record<string, { until: string }>;
  aiAgentSkipPrepUntil?: string | null;
  aiAgentSchedules?: Record<string, { on: boolean; until?: string }>;
}

export interface ResolvedTasksPage {
  kinds: string[];
  kindsChosen: boolean;
  scope: TasksScope;
  startTab: string | null;
  startSegment: string | null;
  filters: string[];
  tools: string[];
}

/** Every page a member can be given (backend member-pages.ts). */
export interface MemberPage {
  id: string;
  label: string;
  group: 'sales' | 'work' | 'products' | 'reports' | 'admin';
  grants: string[];
  app: boolean;
  web: boolean;
  tab?: boolean;
  needs?: 'manageMarketing';
}

export interface TaskFilterDef {
  id: string;
  label: string;
  group: 'common' | 'sales' | 'fms';
  kinds?: string[];
  team?: boolean;
}

export interface PageCatalogue {
  groups: MemberPage['group'][];
  pages: MemberPage[];
  minTabs: number;
  maxTabs: number;
  taskKinds: string[];
  taskFilters: TaskFilterDef[];
  taskTools: { id: string; label: string }[];
  inboxCardFields: { id: string; label: string; default: boolean }[];
  taskCardFields: { id: string; label: string; kinds: string[] }[];
}

export interface PreviewStep {
  id: string;
  title: string;
  detail: string;
}

export interface AppPreview {
  landing: { id: string; label: string };
  tabs: { id: string; label: string; icon: string }[];
  drawer: { id: string; label: string; icon: string }[];
  firstOpen: PreviewStep[];
  everyDay: PreviewStep[];
  permissionsAsked: string[];
  cards?: { inbox: string[]; tasks: { kind: string; parts: string[] }[] };
}

export interface PreviewResponse {
  resolved: ResolvedAppConfig;
  catalogue: PageCatalogue;
  /** What they may open with this setup (null = everything). */
  access: string[] | null;
  preview: AppPreview;
}

export interface MemberConfigResponse extends PreviewResponse {
  userId: string;
  role: string;
  config: MemberConfig;
  template: { id: string; name: string; customized: string[] } | null;
}

export interface TemplateSummary {
  id: string;
  name: string;
  description: string | null;
  config: Partial<MemberConfig>;
  updatedAt: string;
  members: { id: string; name: string; customized?: string[] }[];
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: string;
  whatsappNumber?: string;
  /** Job title in this org ("Sales executive"). */
  designation?: string | null;
  /** Other numbers of the member (office SIM, second phone): identify them, never receive messages. */
  extraWhatsappNumbers?: string[];
  isDefaultEscalationAgent?: boolean;
  isSourcingAgent?: boolean;
  allowedNavSections?: string[] | null;
  reportsToUserId?: string | null;
  canSeeUnassigned?: boolean;
  skipDeviceHealthGate?: boolean;
  grantedPermissions?: string[];
  appConfig?: ResolvedAppConfig;
  configTemplate?: { id: string; customized: string[] } | null;
  /** Access to this org blocked; their data stays put. */
  blocked?: { at: string; reason: string | null; byId: string | null } | null;
}

/** Only the keys a template/request should carry (drops nothing). */
export function toRequestConfig(config: MemberConfig): MemberConfig {
  return { ...config };
}
