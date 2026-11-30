/**
 * AI orchestration redesign — per-org follow-up policy (see
 * ai-orchestration-redesign/06-current-state-and-resume-guide.md §10i). Replaces several
 * previously hardcoded silence/attempt/escalation constants (spread across ColdLeadScannerService,
 * FollowupsWorker.scheduleNextIfSilent, and AutoLostScannerService) with one set of real per-org
 * settings, stored the same way highValueDealThreshold is — under
 * organizations.settings.aiSettings.followupPolicy.
 *
 * Deliberately narrow, per the owner's own direction on what followup_rules (the old, disconnected
 * NL-trigger/message-template table) should have been: "sirf frequency and limits and channels" — not
 * a natural-language rule-interpretation layer, since the AI already nudges based on the actual
 * conversation. Owner's own framing: "simple logic" — how many attempts, how far apart, how long to
 * wait after giving up before escalating to a human.
 *
 * Defaults below are sensible starting values, not mandated numbers — every field is fully
 * user-configurable via MCP (update_ai_orchestration_settings) and the AI Orchestration UI.
 */
export interface FollowupPolicy {
  /** Minutes between consecutive auto-chain follow-up attempts on a silent lead. */
  intervalMinutes: number;
  /** Follow-up attempts before the lead is parked to Future / nurture-later. */
  maxAttempts: number;
  /** Channels eligible for automated follow-ups. */
  channels: string[];
  /** Whether exhausting maxAttempts + continued silence auto-opens a human task. */
  autoEscalateOnSilence: boolean;
  /** Hours of continued silence after maxAttempts is reached before auto-escalating to a human. */
  escalateAfterSilenceHours: number;
  /**
   * §10bf — silent lead → agent task, independent of follow-ups (Evolution quotas mean most silent
   * leads never reach maxAttempts). AI keeps running; the task closes itself when the customer replies.
   */
  silentTaskEnabled: boolean;
  /** A lead that has replied at least once and then went quiet gets a task this many minutes after our reply. */
  silentTaskAfterMinutes: number;
  /** A new lead that never replied at all gets a "first call" task this many hours after it came in. */
  neverRepliedTaskAfterHours: number;
  /** §10bh follow-up buckets (see followup-bucket.util.ts). Off = old behaviour (no cold skip, no priority). */
  bucketsEnabled: boolean;
  /** Customer wrote within this many days → hot (first in line for the send quota). */
  hotWithinDays: number;
  /** No customer message for this many days → cold: no 1:1 AI follow-ups, broadcast only. */
  coldAfterDays: number;

  // ── Don't disturb customers (follow-up-fix 2026-10-05, owner request) ─────────────────────────
  /** 'ladder' = gaps from scheduleHours (default); 'interval' = old fixed intervalMinutes. */
  cadence: 'ladder' | 'interval';
  /** Hours to wait before attempt 1, 2, 3… after the customer went quiet (last value repeats). */
  scheduleHours: number[];
  /** Most AI follow-ups one customer gets in a day (org timezone). */
  maxPerDay: number;
  /** An agent messaged / called the customer within this many hours → AI does not follow up. 0 = off. */
  agentContactPauseHours: number;
  /** Customer's last message is still unanswered → task for the agent instead of an AI nudge. */
  customerWaitingToAgent: boolean;
  /**
   * F4: automatic sales follow-ups (AI nudges, window-closed templates, the missed-task fallback) also
   * go to a chat that is handed to the team with an open hand-over task. Default false: they wait.
   */
  followupsOnHandedOverChats: boolean;
  /** Products in follow-ups: 'discussed' = only the stone the chat was about; 'similar' = old rotation; 'off'. */
  productMode: 'discussed' | 'similar' | 'off';
  /** Campaigns skip customers who wrote within this many days (they are in an active conversation). 0 = off. */
  campaignSkipActiveDays: number;

  // ── Missed task → DoubleTick fallback (PRD 2026-10-25) ───────────────────────────────────────
  /** A lead task overdue by fallbackAfterHours with no agent work → one approved Utility template from DoubleTick. */
  missedTaskFallbackEnabled: boolean;
  /** Hours a lead task must be overdue (24–168). */
  fallbackAfterHours: number;
  /** whatsapp_instances.id of the DoubleTick number to send from; null = the org's connected DoubleTick number. */
  fallbackInstanceId: string | null;
  /** Most fallbacks sent per org per day (hot stages first). */
  fallbackMaxPerDay: number;
  /** No second fallback / paid template to the same phone within this many days. */
  fallbackRepeatDays: number;
  /** 'personal_only' = only chats on a personal (Evolution) number; 'all_chats' = every chat. */
  fallbackScope: 'personal_only' | 'all_chats';
  /** Template when no category / colour template fits; null = the one named fu_requirement_check. */
  fallbackDefaultTemplateId: string | null;

  // ── Not in WhatsApp auto-tag (2026-10-29) ────────────────────────────────────────────────────
  /** Every 15 min: check numbers behind failed WhatsApp sends and tag the ones WhatsApp says have no account. */
  notOnWhatsappAutoTag: boolean;
  /** whatsapp_instances.id of the Evolution number that runs the check; null = the org's default / unowned number. */
  notOnWhatsappCheckerInstanceId: string | null;

  // ── Team late → AI takes the chat back (2026-10-30, see inbox/utils/team-late-takeover.util.ts) ──
  /** After a handoff, if no team member replied or called in time, the AI answers the customer again. */
  teamLateTakeoverEnabled: boolean;
  /** Business minutes after the handoff before the AI takes over. */
  teamLateTakeoverMinutes: number;
  /** Same, when the AI was paused only because Validate blocked its own reply. */
  teamLateTakeoverValidateMinutes: number;
  /** Minutes after a customer message the team left unanswered (wall clock unless BusinessHoursOnly). */
  teamLateTakeoverNewMessageMinutes: number;
  /** Most takeovers per lead per day (org timezone). */
  teamLateTakeoverMaxPerDay: number;
  /** Count the customer-message clock in business hours only. Default false = 24x7 (owner, 1 Nov 2026). */
  teamLateTakeoverBusinessHoursOnly: boolean;
  /**
   * "Backup mode" for passive (Extract Only) numbers: the AI still never chats there, but when the
   * team is late it sends one reply from that number. A number's metadata.teamLateTakeoverOnPassive
   * overrides this. Default true.
   */
  teamLateTakeoverOnPassive: boolean;

  // ── "Promise detected" task (2026-10-31, see inbox/utils/promise-task.util.ts) ──
  /** A team member wrote "abhi bhejta hoon" and sent no photo / price in time → one high task. */
  promiseTaskEnabled: boolean;
  /** Business minutes after the promise before the task opens. */
  promiseTaskMinutes: number;

  // ── Lead memory & task briefs (2026-11-02) ──
  /** Refresh the lead's rolling AI summary after customer messages / notes / calls (5–15 min debounce). Off = only after an automated follow-up is sent (pre-November behaviour). */
  memoryRefreshOnMessages: boolean;
  /** Rewrite the briefs of a lead's open tasks after the summary run consumed a call, note or task remark (≤3 per run, ≤6 per lead per day). */
  taskBriefAutoRefresh: boolean;
}

export const DEFAULT_FOLLOWUP_POLICY: FollowupPolicy = {
  intervalMinutes: 90,
  maxAttempts: 5,
  channels: ['whatsapp', 'instagram', 'messenger'],
  autoEscalateOnSilence: true,
  escalateAfterSilenceHours: 24,
  silentTaskEnabled: true,
  silentTaskAfterMinutes: 60,
  neverRepliedTaskAfterHours: 24,
  bucketsEnabled: true,
  hotWithinDays: 7,
  coldAfterDays: 30,
  cadence: 'ladder',
  scheduleHours: [3, 24, 72, 168],
  maxPerDay: 1,
  agentContactPauseHours: 24,
  customerWaitingToAgent: true,
  productMode: 'discussed',
  campaignSkipActiveDays: 3,
  missedTaskFallbackEnabled: false,
  fallbackAfterHours: 48,
  fallbackInstanceId: null,
  fallbackMaxPerDay: 50,
  fallbackRepeatDays: 7,
  fallbackScope: 'personal_only',
  fallbackDefaultTemplateId: null,
  notOnWhatsappAutoTag: false,
  notOnWhatsappCheckerInstanceId: null,
  teamLateTakeoverEnabled: false,
  teamLateTakeoverMinutes: 20,
  teamLateTakeoverValidateMinutes: 10,
  teamLateTakeoverNewMessageMinutes: 30,
  teamLateTakeoverMaxPerDay: 2,
  teamLateTakeoverBusinessHoursOnly: false,
  teamLateTakeoverOnPassive: true,
  promiseTaskEnabled: true,
  promiseTaskMinutes: 60,
  followupsOnHandedOverChats: false,
  memoryRefreshOnMessages: true,
  taskBriefAutoRefresh: true,
};

const clampNum = (raw: unknown, min: number, max: number, fallback: number) =>
  typeof raw === 'number' && Number.isFinite(raw) ? Math.min(max, Math.max(min, raw)) : fallback;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (raw: unknown): string | null =>
  typeof raw === 'string' && UUID_RE.test(raw.trim()) ? raw.trim() : null;

export function resolveFollowupPolicy(
  orgSettings: Record<string, unknown> | null | undefined,
): FollowupPolicy {
  const aiSettings = (orgSettings as any)?.aiSettings as Record<string, unknown> | undefined;
  const raw = aiSettings?.followupPolicy as Partial<FollowupPolicy> | undefined;

  const intervalMinutes =
    typeof raw?.intervalMinutes === 'number' && raw.intervalMinutes > 0
      ? raw.intervalMinutes
      : DEFAULT_FOLLOWUP_POLICY.intervalMinutes;

  const maxAttempts =
    typeof raw?.maxAttempts === 'number' && raw.maxAttempts > 0
      ? raw.maxAttempts
      : DEFAULT_FOLLOWUP_POLICY.maxAttempts;

  const channels =
    Array.isArray(raw?.channels) && raw.channels.length > 0
      ? raw.channels.filter((c): c is string => typeof c === 'string')
      : DEFAULT_FOLLOWUP_POLICY.channels;

  const autoEscalateOnSilence =
    typeof raw?.autoEscalateOnSilence === 'boolean'
      ? raw.autoEscalateOnSilence
      : DEFAULT_FOLLOWUP_POLICY.autoEscalateOnSilence;

  const escalateAfterSilenceHours =
    typeof raw?.escalateAfterSilenceHours === 'number' && raw.escalateAfterSilenceHours > 0
      ? raw.escalateAfterSilenceHours
      : DEFAULT_FOLLOWUP_POLICY.escalateAfterSilenceHours;

  const silentTaskEnabled =
    typeof raw?.silentTaskEnabled === 'boolean'
      ? raw.silentTaskEnabled
      : DEFAULT_FOLLOWUP_POLICY.silentTaskEnabled;

  const silentTaskAfterMinutes =
    typeof raw?.silentTaskAfterMinutes === 'number' && raw.silentTaskAfterMinutes > 0
      ? raw.silentTaskAfterMinutes
      : DEFAULT_FOLLOWUP_POLICY.silentTaskAfterMinutes;

  const neverRepliedTaskAfterHours =
    typeof raw?.neverRepliedTaskAfterHours === 'number' && raw.neverRepliedTaskAfterHours > 0
      ? raw.neverRepliedTaskAfterHours
      : DEFAULT_FOLLOWUP_POLICY.neverRepliedTaskAfterHours;

  const bucketsEnabled =
    typeof raw?.bucketsEnabled === 'boolean' ? raw.bucketsEnabled : DEFAULT_FOLLOWUP_POLICY.bucketsEnabled;
  const hotWithinDays =
    typeof raw?.hotWithinDays === 'number' && raw.hotWithinDays > 0
      ? raw.hotWithinDays
      : DEFAULT_FOLLOWUP_POLICY.hotWithinDays;
  const coldAfterDaysRaw =
    typeof raw?.coldAfterDays === 'number' && raw.coldAfterDays > 0
      ? raw.coldAfterDays
      : DEFAULT_FOLLOWUP_POLICY.coldAfterDays;
  // Cold must come after hot.
  const coldAfterDays = Math.max(coldAfterDaysRaw, hotWithinDays + 1);

  const scheduleHours =
    Array.isArray(raw?.scheduleHours) &&
    raw!.scheduleHours.filter((h) => typeof h === 'number' && h > 0).length > 0
      ? raw!.scheduleHours
          .filter((h): h is number => typeof h === 'number' && h > 0)
          .map((h) => Math.min(24 * 60, Math.max(0.5, h)))
          .slice(0, 10)
      : DEFAULT_FOLLOWUP_POLICY.scheduleHours;

  return {
    intervalMinutes,
    maxAttempts,
    channels,
    autoEscalateOnSilence,
    escalateAfterSilenceHours,
    silentTaskEnabled,
    silentTaskAfterMinutes,
    neverRepliedTaskAfterHours,
    bucketsEnabled,
    hotWithinDays,
    coldAfterDays,
    cadence: raw?.cadence === 'interval' ? 'interval' : 'ladder',
    scheduleHours,
    maxPerDay: Math.round(clampNum(raw?.maxPerDay, 1, 10, DEFAULT_FOLLOWUP_POLICY.maxPerDay)),
    agentContactPauseHours: clampNum(raw?.agentContactPauseHours, 0, 24 * 14, DEFAULT_FOLLOWUP_POLICY.agentContactPauseHours),
    customerWaitingToAgent:
      typeof raw?.customerWaitingToAgent === 'boolean'
        ? raw.customerWaitingToAgent
        : DEFAULT_FOLLOWUP_POLICY.customerWaitingToAgent,
    productMode:
      raw?.productMode === 'similar' || raw?.productMode === 'off' ? raw.productMode : 'discussed',
    campaignSkipActiveDays: clampNum(raw?.campaignSkipActiveDays, 0, 60, DEFAULT_FOLLOWUP_POLICY.campaignSkipActiveDays),
    missedTaskFallbackEnabled: raw?.missedTaskFallbackEnabled === true,
    fallbackAfterHours: clampNum(raw?.fallbackAfterHours, 24, 168, DEFAULT_FOLLOWUP_POLICY.fallbackAfterHours),
    fallbackInstanceId: uuidOrNull(raw?.fallbackInstanceId),
    fallbackMaxPerDay: Math.round(clampNum(raw?.fallbackMaxPerDay, 0, 500, DEFAULT_FOLLOWUP_POLICY.fallbackMaxPerDay)),
    fallbackRepeatDays: Math.round(clampNum(raw?.fallbackRepeatDays, 1, 60, DEFAULT_FOLLOWUP_POLICY.fallbackRepeatDays)),
    fallbackScope: raw?.fallbackScope === 'all_chats' ? 'all_chats' : 'personal_only',
    fallbackDefaultTemplateId: uuidOrNull(raw?.fallbackDefaultTemplateId),
    notOnWhatsappAutoTag: raw?.notOnWhatsappAutoTag === true,
    notOnWhatsappCheckerInstanceId: uuidOrNull(raw?.notOnWhatsappCheckerInstanceId),
    teamLateTakeoverEnabled: raw?.teamLateTakeoverEnabled === true,
    teamLateTakeoverMinutes: Math.round(
      clampNum(raw?.teamLateTakeoverMinutes, 5, 240, DEFAULT_FOLLOWUP_POLICY.teamLateTakeoverMinutes),
    ),
    teamLateTakeoverValidateMinutes: Math.round(
      clampNum(raw?.teamLateTakeoverValidateMinutes, 5, 240, DEFAULT_FOLLOWUP_POLICY.teamLateTakeoverValidateMinutes),
    ),
    teamLateTakeoverNewMessageMinutes: Math.round(
      clampNum(raw?.teamLateTakeoverNewMessageMinutes, 5, 240, DEFAULT_FOLLOWUP_POLICY.teamLateTakeoverNewMessageMinutes),
    ),
    teamLateTakeoverMaxPerDay: Math.round(
      clampNum(raw?.teamLateTakeoverMaxPerDay, 1, 5, DEFAULT_FOLLOWUP_POLICY.teamLateTakeoverMaxPerDay),
    ),
    teamLateTakeoverBusinessHoursOnly: raw?.teamLateTakeoverBusinessHoursOnly === true,
    teamLateTakeoverOnPassive: raw?.teamLateTakeoverOnPassive !== false,
    promiseTaskEnabled: raw?.promiseTaskEnabled !== false,
    followupsOnHandedOverChats: raw?.followupsOnHandedOverChats === true,
    promiseTaskMinutes: Math.round(
      clampNum(raw?.promiseTaskMinutes, 10, 480, DEFAULT_FOLLOWUP_POLICY.promiseTaskMinutes),
    ),
    memoryRefreshOnMessages: raw?.memoryRefreshOnMessages !== false,
    taskBriefAutoRefresh: raw?.taskBriefAutoRefresh !== false,
  };
}
