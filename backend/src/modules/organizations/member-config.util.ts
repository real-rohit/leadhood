import { BadRequestException } from '@nestjs/common';
import { normalizeAllowedNavSections } from '../../core/auth/rbac/nav-sections.js';
import { normalizeGrantedPermissions } from '../../core/auth/rbac/permissions.js';
import { isTaskEngineLanguage } from '../../core/database/schema/task_engine.js';
import {
  APP_SETTING_KEYS,
  PAGE_SETTING_KEYS,
  TEMPLATE_SKIP_APP_KEYS,
  type AiAgentMotion,
  type MemberAppSettings,
  parseAppSettings,
  parseTasksCardPatch,
} from '../../shared/policies/member-app-config.js';
import type { MemberBrief } from '../../shared/policies/member-brief.js';
import { parseMembershipSettings } from '../../shared/utils/membership-settings.util.js';

/**
 * One member setup — what a template holds and what the member page edits.
 * Access keys map to membership columns; app keys to settings.app; null on an
 * app key or workLanguage = the default.
 */
export interface MemberConfig {
  allowedNavSections?: string[] | null;
  grantedPermissions?: string[];
  /** false = the owner lets this phone past the health gate. */
  healthGate?: boolean;
  captureCalls?: boolean | null;
  canChangeCallSync?: boolean | null;
  dailyTarget?: boolean | null;
  onboardingTour?: boolean | null;
  landingPage?: string | null;
  /** Side menu pages / bottom tabs / Tasks settings (member-pages.ts). */
  drawer?: string[] | null;
  tabs?: string[] | null;
  tasksKinds?: string[] | null;
  tasksScope?: string | null;
  tasksStartTab?: string | null;
  tasksStartSegment?: string | null;
  tasksGroupBy?: string | null;
  tasksFilters?: string[] | null;
  tasksTools?: string[] | null;
  inboxCard?: string[] | null;
  /** Per kind; { kind: null } = that kind back to every part. */
  tasksCard?: Record<string, string[] | null> | null;
  /** AI Agent (staff assistant) on for this member. */
  aiAgent?: boolean | null;
  /** AI Agent switches (member-app-config.ts MemberAppSettings); null = default. */
  aiAgentPanel?: boolean | null;
  aiAgentCallAssist?: boolean | null;
  aiAgentGhostReply?: boolean | null;
  aiAgentSendDirect?: boolean | null;
  aiAgentNudgesPerDay?: number | null;
  aiAgentCoaching?: boolean | null;
  aiAgentVoice?: boolean | null;
  aiAgentMotion?: AiAgentMotion | null;
  aiAgentSounds?: boolean | null;
  aiAgentQuiet?: Record<string, { until: string }> | null;
  aiAgentSkipPrepUntil?: string | null;
  aiAgentSchedules?: Record<string, { on: boolean; until?: string }> | null;
  /** Morning Brief setup (member-brief.ts); null = today's fixed recipe. */
  aiAgentBrief?: MemberBrief | null;
  workLanguage?: string | null;
}

/** The owner's part of a Morning Brief setup: the member's own order (`mine`) is never copied or compared. */
export function briefWithoutMine(brief: MemberBrief): MemberBrief {
  const { mine: _mine, ...rest } = brief;
  return rest;
}

/**
 * A template never carries the member's short-lived AI Agent state (quiet map, skip prep) or
 * their own order of the Morning Brief.
 */
export function withoutTemplateSkips(config: MemberConfig): MemberConfig {
  const out = { ...config } as Record<string, unknown>;
  for (const k of TEMPLATE_SKIP_APP_KEYS) delete out[k];
  if (config.aiAgentBrief) out.aiAgentBrief = briefWithoutMine(config.aiAgentBrief);
  return out as MemberConfig;
}

export const CONFIG_KEYS = [
  'allowedNavSections',
  'grantedPermissions',
  'healthGate',
  ...APP_SETTING_KEYS,
  'workLanguage',
] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];

/** Validates a config from a request: known keys, right types. */
export function parseMemberConfig(raw: unknown): MemberConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('config must be an object');
  }
  const r = raw as Record<string, unknown>;
  const unknown = Object.keys(r).filter(
    (k) => !(CONFIG_KEYS as readonly string[]).includes(k),
  );
  if (unknown.length) {
    throw new BadRequestException(`Unknown config keys: ${unknown.join(', ')}`);
  }
  const out: MemberConfig = {};
  if ('allowedNavSections' in r) {
    out.allowedNavSections = normalizeAllowedNavSections(r.allowedNavSections);
  }
  if ('grantedPermissions' in r) {
    out.grantedPermissions = normalizeGrantedPermissions(r.grantedPermissions);
  }
  if ('healthGate' in r) {
    if (typeof r.healthGate !== 'boolean') {
      throw new BadRequestException('healthGate must be true or false');
    }
    out.healthGate = r.healthGate;
  }
  for (const key of APP_SETTING_KEYS) {
    if (!(key in r)) continue;
    if (r[key] === null) {
      out[key] = null;
      continue;
    }
    if (key === 'tasksCard') {
      const change = parseTasksCardPatch(r[key]);
      if (!change) throw new BadRequestException('Invalid value for tasksCard');
      out.tasksCard = change;
      continue;
    }
    const parsed = parseAppSettings({ [key]: r[key] });
    if (!(key in parsed)) throw new BadRequestException(`Invalid value for ${key}`);
    (out as Record<string, unknown>)[key] = parsed[key];
  }
  if ('workLanguage' in r) {
    if (r.workLanguage !== null && !isTaskEngineLanguage(r.workLanguage)) {
      throw new BadRequestException('Unknown work language');
    }
    out.workLanguage = r.workLanguage as string | null;
  }
  return out;
}

/** A member's current setup, from the membership row. */
export function memberConfigOf(row: {
  allowedNavSections: unknown;
  permissions: unknown;
  skipDeviceHealthGate: boolean | null;
  settings: unknown;
}): Required<MemberConfig> {
  const settings = parseMembershipSettings(row.settings);
  const app: MemberAppSettings = parseAppSettings(settings.app);
  return {
    allowedNavSections: (row.allowedNavSections as string[] | null) ?? null,
    grantedPermissions: normalizeGrantedPermissions(row.permissions),
    healthGate: row.skipDeviceHealthGate !== true,
    captureCalls: app.captureCalls ?? null,
    canChangeCallSync: app.canChangeCallSync ?? null,
    dailyTarget: app.dailyTarget ?? null,
    onboardingTour: app.onboardingTour ?? null,
    landingPage: app.landingPage ?? null,
    drawer: app.drawer ?? null,
    tabs: app.tabs ?? null,
    tasksKinds: app.tasksKinds ?? null,
    tasksScope: app.tasksScope ?? null,
    tasksStartTab: app.tasksStartTab ?? null,
    tasksStartSegment: app.tasksStartSegment ?? null,
    tasksGroupBy: app.tasksGroupBy ?? null,
    tasksFilters: app.tasksFilters ?? null,
    tasksTools: app.tasksTools ?? null,
    inboxCard: app.inboxCard ?? null,
    tasksCard: app.tasksCard ?? null,
    aiAgent: app.aiAgent ?? null,
    aiAgentPanel: app.aiAgentPanel ?? null,
    aiAgentCallAssist: app.aiAgentCallAssist ?? null,
    aiAgentGhostReply: app.aiAgentGhostReply ?? null,
    aiAgentSendDirect: app.aiAgentSendDirect ?? null,
    aiAgentNudgesPerDay: app.aiAgentNudgesPerDay ?? null,
    aiAgentCoaching: app.aiAgentCoaching ?? null,
    aiAgentVoice: app.aiAgentVoice ?? null,
    aiAgentMotion: app.aiAgentMotion ?? null,
    aiAgentSounds: app.aiAgentSounds ?? null,
    aiAgentQuiet: app.aiAgentQuiet ?? null,
    aiAgentSkipPrepUntil: app.aiAgentSkipPrepUntil ?? null,
    aiAgentSchedules: app.aiAgentSchedules ?? null,
    aiAgentBrief: app.aiAgentBrief ?? null,
    workLanguage:
      typeof settings.taskEngineLanguage === 'string'
        ? settings.taskEngineLanguage
        : null,
  };
}

/** The member-update request that sets these keys. */
export function configToUpdate(config: MemberConfig) {
  const dto: {
    allowedNavSections?: string[] | null;
    grantedPermissions?: string[];
    skipDeviceHealthGate?: boolean;
    app?: Record<string, unknown>;
    workLanguage?: string | null;
  } = {};
  // Pages decide access; the old section list only applies on its own.
  const pages = PAGE_SETTING_KEYS.some((k) => config[k] !== undefined && config[k] !== null);
  if (config.allowedNavSections !== undefined && !pages) {
    dto.allowedNavSections = config.allowedNavSections;
  }
  if (config.grantedPermissions !== undefined) {
    dto.grantedPermissions = config.grantedPermissions;
  }
  if (config.healthGate !== undefined) {
    dto.skipDeviceHealthGate = !config.healthGate;
  }
  const app: Record<string, unknown> = {};
  for (const key of APP_SETTING_KEYS) {
    if (config[key] !== undefined) app[key] = config[key];
  }
  if (Object.keys(app).length) dto.app = app;
  if (config.workLanguage !== undefined) dto.workLanguage = config.workLanguage;
  return dto;
}

/** Which config keys a member-update request touches. */
export function configKeysIn(dto: {
  allowedNavSections?: unknown;
  grantedPermissions?: unknown;
  skipDeviceHealthGate?: unknown;
  app?: Record<string, unknown>;
  workLanguage?: unknown;
}): ConfigKey[] {
  const keys: ConfigKey[] = [];
  if (dto.allowedNavSections !== undefined) keys.push('allowedNavSections');
  if (dto.grantedPermissions !== undefined) keys.push('grantedPermissions');
  if (dto.skipDeviceHealthGate !== undefined) keys.push('healthGate');
  for (const key of APP_SETTING_KEYS) {
    if (dto.app && key in dto.app) keys.push(key);
  }
  if (dto.workLanguage !== undefined) keys.push('workLanguage');
  return keys;
}

/** Keys whose value differs (lists compared as sets). */
export function changedKeys(
  current: MemberConfig,
  wanted: MemberConfig,
): ConfigKey[] {
  const same = (k: ConfigKey, a: unknown, b: unknown): boolean => {
    // The Morning Brief is one ordered setup: compared whole, without the member's own order.
    if (k === 'aiAgentBrief' && a && b) {
      return JSON.stringify(briefWithoutMine(a as MemberBrief)) === JSON.stringify(briefWithoutMine(b as MemberBrief));
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      // Tabs are a bar: their order matters.
      if (k === 'tabs') return a.length === b.length && a.every((x, i) => b[i] === x);
      return a.length === b.length && a.every((x) => b.includes(x));
    }
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      // Per-kind lists (tasksCard): same kinds, same parts (a null kind = default = absent).
      const set = (o: object) =>
        Object.entries(o).filter(([, v]) => v !== null) as [string, unknown][];
      const ea = set(a);
      const rb = Object.fromEntries(set(b));
      return (
        ea.length === Object.keys(rb).length &&
        ea.every(([x, v]) => x in rb && same(k, v, rb[x]))
      );
    }
    return (a ?? null) === (b ?? null);
  };
  return CONFIG_KEYS.filter(
    (k) => wanted[k] !== undefined && !same(k, current[k], wanted[k]),
  );
}

/** Only these keys of a config. */
export function pickConfig(config: MemberConfig, keys: readonly string[]) {
  const out: MemberConfig = {};
  for (const k of keys) {
    if (k in config) (out as Record<string, unknown>)[k] = config[k as ConfigKey];
  }
  return out;
}
