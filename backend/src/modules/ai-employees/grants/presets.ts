/**
 * AI Employees v2 presets → grant rows (plan §2/§3). Pure: the rows written to `ai_employee_grants`
 * are exactly what PolicyGateService.grantFor reads (tier, tool | null, mode, limits).
 */
import {
  GRANT_MODES,
  type GrantMode,
  type Limits,
  type PresetName,
  type Tier,
} from '../contracts.js';

/** "Act like me" (P5) is not live yet: the wizard shows it locked. */
export const ACT_LIKE_ME_LIVE = false;
export const EMPLOYEE_V2_ROLES = [
  'sales_supervisor',
  'followup_desk',
  'quality_auditor',
  'order_desk',
  'collections_desk',
  'lead_intake',
  'purchase_desk',
  'reputation_desk',
] as const;
export type EmployeeV2Role = (typeof EMPLOYEE_V2_ROLES)[number];

export type PresetRow = {
  tier: Tier;
  tool?: string | null;
  mode: GrantMode;
  limits?: Limits;
};

/** Preset → grant rows (plan §3 table: the "Assistant" column, Manager adds T2, "Act like me" = §3 last paragraph). */
export const PRESET_GRANTS: Record<PresetName, PresetRow[]> = {
  watcher: [{ tier: 0, mode: 'auto' }],
  assistant: [
    { tier: 0, mode: 'auto' },
    { tier: 1, mode: 'auto', limits: { perDay: 50 } },
    { tier: 2, mode: 'suggest' },
    { tier: 3, tool: 'create_followup', mode: 'auto', limits: { perDay: 20 } },
  ],
  manager: [
    { tier: 0, mode: 'auto' },
    { tier: 1, mode: 'auto', limits: { perDay: 50 } },
    { tier: 2, mode: 'auto', limits: { rowCap: 25 } },
    { tier: 3, tool: 'create_followup', mode: 'auto', limits: { perDay: 20 } },
  ],
  act_like_me: [
    { tier: 0, mode: 'auto', limits: { scope: { leads: 'all' } } },
    { tier: 1, mode: 'auto' },
    { tier: 2, mode: 'auto', limits: { rowCap: 25 } },
    { tier: 3, mode: 'auto', limits: { perDay: 30, perLead: 2 } },
    { tier: 4, mode: 'ask' },
    { tier: 5, mode: 'ask', limits: { amountCeilingInr: 5000 } },
    { tier: 6, mode: 'ask' },
    { tier: 7, mode: 'ask' },
  ],
  // Bot quality (owner decision 2026-11-11): audits the AI bot's replies. Reads and its own notes /
  // tasks / mistake log run on Auto, T2 (rule proposals, rule-watch checks) is only a suggestion,
  // T3+ has no row (= off): it never contacts customers and never applies a rule.
  bot_quality: [
    { tier: 0, mode: 'auto' },
    { tier: 1, mode: 'auto', limits: { perDay: 100 } },
    { tier: 2, mode: 'suggest' },
  ],
};

/**
 * Preset of an employee created without one while v2 is on (MCP, REST, agent chat): the most
 * restrictive one (reads only).
 */
export const DEFAULT_V2_PRESET: PresetName = 'watcher';
/** Presets a plain create / upgrade may pick (Act like me only through the hire wizard's typed confirm). */
export const SELF_SERVE_PRESETS: readonly PresetName[] = ['watcher', 'assistant', 'manager', 'bot_quality'];

/** Modes a tier may take, whoever asks (D1: T8 never; T7 Ask at most; T4/T6 per call; T5 Ask until P5). */
export function allowedModes(tier: Tier): GrantMode[] {
  if (tier === 8) return ['off'];
  if (tier >= 4) return ['off', 'suggest', 'ask'];
  return [...GRANT_MODES];
}
/** Owner only (admin may set T0–T4). */
export const ownerOnlyTier = (tier: Tier) => tier >= 5;
