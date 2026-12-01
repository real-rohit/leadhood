import api from '@/utils/api';
import type {
  StudioAspect,
  StudioProjectMode,
  StudioProjectStatus,
  StudioResolvedSettings,
  StudioScriptSource,
} from '@/services/video-studio.service';

/**
 * Video Studio morning brief plans + "My morning brief" web client. Mirrors the brief plan types of
 * backend/src/modules/video-studio/studio.types.ts (change both together).
 * Spec: docs/video-studio/scripts-wave.md §1 and §3.
 */

/** `mixed` alternates on-camera and faceless drafts; `pure_ai` makes Pure AI drafts. */
export type StudioBriefPlanMode = Exclude<StudioProjectMode, 'custom'> | 'pure_ai' | 'mixed';
export const STUDIO_BRIEF_PLAN_MODES: StudioBriefPlanMode[] = ['on_camera', 'faceless', 'avatar', 'pure_ai', 'mixed'];
export type StudioBriefTone = NonNullable<StudioScriptSource['tone']>;
export const STUDIO_BRIEF_TONES: StudioBriefTone[] = ['friendly', 'expert', 'energetic', 'calm'];
export const STUDIO_BRIEF_LANGUAGES = ['en', 'hi', 'hinglish'] as const;
export type StudioBriefLanguage = (typeof STUDIO_BRIEF_LANGUAGES)[number];

export const STUDIO_BRIEF_NAME_MAX = 80;
export const STUDIO_BRIEF_INSTRUCTIONS_MAX = 2000;
export const STUDIO_BRIEF_COUNT_MIN = 1;
export const STUDIO_BRIEF_COUNT_MAX = 5;
export const STUDIO_BRIEF_SECONDS_MIN = 15;
export const STUDIO_BRIEF_SECONDS_MAX = 120;
/** 0 = Sunday … 6 = Saturday. */
export const STUDIO_BRIEF_ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

export interface StudioBriefPlanRecipients {
  userIds: string[];
  /** Teams: every member of the team gets their own drafts. */
  teamIds: string[];
  /** Work groups: the people who do the group's work get their own drafts. */
  workGroupIds: string[];
}

export interface StudioBriefPlanFocus {
  productIds: string[];
  categoryIds: string[];
  offerIds: string[];
  /** The social post ideas (what customers keep asking). */
  useIdeas: boolean;
  /** Products added in the last 30 days. */
  useNewStock: boolean;
}

/** One plan in organizations.settings.videoStudio.briefPlans. */
export interface StudioBriefPlan {
  id: string;
  name: string;
  enabled: boolean;
  recipients: StudioBriefPlanRecipients;
  /** 'HH:mm', org local time. */
  time: string;
  days: number[];
  count: number;
  mode: StudioBriefPlanMode;
  instructions: string;
  focus: StudioBriefPlanFocus;
  /** null = the brand tone. */
  tone: StudioBriefTone | null;
  language: StudioBriefLanguage;
  targetSeconds: number;
  aspect: StudioAspect;
  notify: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A plan as the API sends it: plus the people it reaches now, edit right and next run. */
export interface StudioBriefPlanView extends StudioBriefPlan {
  /** Everyone the plan reaches (members, team members, work-group doers), resolved by the server. */
  members: { userId: string; name: string | null }[];
  canEdit: boolean;
  nextRunAt: string | null;
}

export interface StudioBriefPlanList {
  plans: StudioBriefPlanView[];
  timezone: string;
  /** 'YYYY-MM-DD', org local. */
  today: string;
  canManageAll: boolean;
  maxPlans: number;
}

/** Body of POST / PATCH: the editable keys (PATCH sends only the ones to change). */
export type StudioBriefPlanInput = Partial<Omit<StudioBriefPlan, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>;

export interface StudioBriefRunMemberResult {
  userId: string;
  made: number;
  projectIds: string[];
  /** Why nothing (or less) was made, in plain English. */
  note?: string;
}

/** What `POST /video-studio/brief-plans/:id/run` answers. */
export interface StudioBriefRunResult {
  planId: string;
  date: string;
  made: number;
  results: StudioBriefRunMemberResult[];
}

/** One of today's morning drafts (a normal Studio project) with the plan that made it. */
export interface StudioMorningBriefItem {
  id: string;
  title: string;
  status: StudioProjectStatus;
  mode: StudioProjectMode;
  aspect: StudioAspect;
  language: string;
  planId: string | null;
  planName: string | null;
  hook: string | null;
  estSeconds: number | null;
  lines: number;
  error: string | null;
  createdAt: string;
}

export interface StudioMorningBrief {
  date: string;
  timezone: string;
  items: StudioMorningBriefItem[];
  /** The enabled plans that reach the caller. */
  plans: { id: string; name: string; time: string }[];
  nextRunAt: string | null;
}

const B = '/video-studio';

export const videoStudioBriefsService = {
  /** Owner / admin get every plan; a member gets the plans that include them. */
  listPlans: () => api.get<StudioBriefPlanList>(`${B}/brief-plans`),
  createPlan: (input: StudioBriefPlanInput) => api.post<StudioBriefPlanView>(`${B}/brief-plans`, input),
  updatePlan: (id: string, patch: StudioBriefPlanInput) =>
    api.patch<StudioBriefPlanView>(`${B}/brief-plans/${id}`, patch),
  deletePlan: (id: string) => api.delete<{ deleted: true; id: string }>(`${B}/brief-plans/${id}`),
  /** Makes today's missing drafts now (one member with `userId`, else every recipient). Spends AI budget. */
  runPlan: (id: string, userId?: string) =>
    api.post<StudioBriefRunResult>(`${B}/brief-plans/${id}/run`, userId ? { userId } : {}, { timeout: 300000 }),
  /** The caller's drafts of today from all their plans. */
  morningBrief: () => api.get<StudioMorningBrief>(`${B}/morning-brief`),
};

export const STUDIO_BRIEF_PLANS_KEY = ['video-studio', 'brief-plans'] as const;
export const STUDIO_MORNING_BRIEF_KEY = ['video-studio', 'morning-brief'] as const;

/** A new plan on the spec defaults (length, shape and language from the org's Studio settings). */
export function newBriefPlanDraft(userId: string | null, settings?: StudioResolvedSettings): StudioBriefPlanInput {
  const language = STUDIO_BRIEF_LANGUAGES.find((l) => l === settings?.language) ?? 'en';
  const seconds = Math.min(STUDIO_BRIEF_SECONDS_MAX, Math.max(STUDIO_BRIEF_SECONDS_MIN, settings?.targetSeconds ?? 45));
  return {
    name: '',
    enabled: true,
    recipients: { userIds: userId ? [userId] : [], teamIds: [], workGroupIds: [] },
    time: '08:00',
    days: [...STUDIO_BRIEF_ALL_DAYS],
    count: 2,
    mode: 'on_camera',
    instructions: '',
    focus: { productIds: [], categoryIds: [], offerIds: [], useIdeas: false, useNewStock: false },
    tone: null,
    language,
    targetSeconds: seconds,
    aspect: settings?.defaultAspect ?? '9:16',
    notify: true,
  };
}

/** True when the plan's only recipient is this member ("My morning brief"). */
export function isOwnSinglePlan(r: StudioBriefPlanRecipients | undefined, userId: string | null): boolean {
  if (!r || !userId) return false;
  return r.userIds.length === 1 && r.userIds[0] === userId && r.teamIds.length === 0 && r.workGroupIds.length === 0;
}

/** Owner / admin manage every plan; a member only the plans whose only recipient is themself. */
export function canManageBriefPlan(
  plan: StudioBriefPlan & { canEdit?: boolean },
  userId: string | null,
  isAdmin: boolean,
): boolean {
  if (typeof plan.canEdit === 'boolean') return plan.canEdit;
  return isAdmin || isOwnSinglePlan(plan.recipients, userId);
}
