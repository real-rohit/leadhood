/**
 * Team late → AI takes the chat back (owner request 2026-10-30, Galti Zero action 8a17225c).
 *
 * After a handoff the AI stays paused until a human resumes it. Prod data (200 escalations,
 * Oct 2026): first agent action median ~43 h; only 14% inside 15 business minutes and none
 * between 15 and 30; customers who wait over 4 h come back 28% of the time vs 55–80% before.
 *
 * Rule (owner, 1 Nov 2026): the customer wrote and nobody on the team replied or called within
 * `newMessageMinutes` (30) → the AI answers from the same number, reading the whole chat. Any chat
 * where the AI is not answering counts (imported Excel leads, stalled, handoff, Validate-blocked,
 * Extract Only numbers in "backup mode"). Wall-clock minutes, 24x7, unless `businessHoursOnly`.
 * Only a human reply / call AFTER that customer message cancels it. The PR #280 pause clock (N
 * business minutes after a handoff) still applies as an earlier trigger. Angry customers, order /
 * payment, manager / human asked for → urgent task + renotify, no AI reply. Manual pauses, stop
 * labels, Vendor / Junk / Lost and a closed 24h window are never taken over. At most `maxPerDay`
 * takeovers per lead per day. Follow-ups for silent customers are a separate path (working hours).
 *
 * Pure decision code — the worker (escalation-reminder.processor.ts) loads the facts and acts.
 */

import { isAiProviderWaitingPause } from '../../ai/utils/ai-provider-waiting.util.js';
import { isAutoReplyMetadata } from '../../ai/utils/auto-reply.util.js';

export interface BusinessHoursLike {
  start?: string;
  end?: string;
  days?: number[];
}

export const DEFAULT_TAKEOVER_HOURS: Required<BusinessHoursLike> = {
  start: '09:30',
  end: '20:00',
  days: [0, 1, 2, 3, 4, 5, 6],
};

/** Escalation categories the AI may take back. Everything else stays with humans. */
export const TAKEOVER_CATEGORIES = new Set(['llm', 'validate_flagged', 'stall', 'handoff']);

/**
 * Pause reasons that must stay with a human even under an allowed category: angry customer,
 * order / advance / payment / bill, manager or human asked for.
 */
const HUMAN_ONLY_REASON =
  /(angry|abus|gussa|complain|order (confirm|book|final)|confirm (the )?order|advance|payment|pay(ing)? |bill banao|invoice|proforma|\bPI\b|manager|supervisor|owner se|insaan|real person|team member se baat|kisi (insaan|aadmi) se|not a bot|bot se nahi)/i;

/**
 * "human" only when the CUSTOMER asked for one. The model's own reasons almost always say
 * "requires human intervention / handover for a human" — on 31 Oct that wording alone skipped
 * 9 of 23 recent llm handoffs (video-call time given, factory visit planned), the exact chats
 * this takeover is for.
 */
const CUSTOMER_ASKED_HUMAN =
  /((talk|speak|chat|connect)(ing)? (to|with) (a |an |some )?(human|person|someone)|(wants?|asked|asks|asking|requests?|requested|demand(s|ed|ing)?) (for |to talk to |to speak to |to speak with )?(a |an )?(human|real person|live person|person)\b)/i;

export function isHumanOnlyReason(reason: string | null | undefined): boolean {
  const text = String(reason || '');
  return HUMAN_ONLY_REASON.test(text) || CUSTOMER_ASKED_HUMAN.test(text);
}

/**
 * Pauses that mean "the AI must not reply here" although their category is not 'manual': a bot on
 * the customer's side (reply loop), a customer type set to ignore, an opt-out / cancel request.
 */
const NO_TAKEOVER_REASON = /(bot loop detected|automated bot|customer type is set to ignore|opted out|cancel_request)/i;

/** Segments / tags where a sales AI reply is wrong (vendor, junk, opted out, job seeker…). */
const NO_TAKEOVER_TAG =
  /^(type: vendor|type: junk|supplier|vendor_promotion|opted out|do not contact|invalid number|not interested|non-stone business|auto-reply|not in whatsapp)$/i;
const NO_TAKEOVER_SEGMENT = /suplier|supplier|vendor|auto_reply/i;

export function hasNoTakeoverMarker(tags: string[] | null | undefined, segmentSlug?: string | null): boolean {
  if (segmentSlug && NO_TAKEOVER_SEGMENT.test(segmentSlug)) return true;
  return (tags || []).some((t) => NO_TAKEOVER_TAG.test(String(t).trim()));
}

function hm(s: string | undefined, fallback: string): number {
  const [h, m] = String(s || fallback).split(':').map((x) => parseInt(x, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

// Building an Intl formatter is slow and the minute scans below call this up to ~10k times.
const formatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock parts of `d` in time zone `tz`. */
function localParts(d: Date, tz: string): { day: number; minutes: number } {
  let fmt = formatters.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(tz, fmt);
  }
  const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return { day, minutes: parseInt(parts.hour, 10) * 60 + parseInt(parts.minute, 10) };
}

export function resolveTakeoverHours(bh: BusinessHoursLike | null | undefined): Required<BusinessHoursLike> {
  if (!bh || !bh.start || !bh.end) return DEFAULT_TAKEOVER_HOURS;
  const days = Array.isArray(bh.days) && bh.days.length ? bh.days.map(Number) : DEFAULT_TAKEOVER_HOURS.days;
  return { start: bh.start, end: bh.end, days };
}

export function isBusinessMinute(d: Date, hours: Required<BusinessHoursLike>, tz: string): boolean {
  const { day, minutes } = localParts(d, tz);
  if (!hours.days.includes(day)) return false;
  return minutes >= hm(hours.start, '09:30') && minutes < hm(hours.end, '20:00');
}

const MINUTE = 60_000;
const MAX_SCAN_MINUTES = 7 * 24 * 60;

/** Whole business minutes between `from` and `to` (minute steps, capped at 7 days). */
export function businessMinutesBetween(
  from: Date,
  to: Date,
  hours: Required<BusinessHoursLike>,
  tz: string,
): number {
  if (to <= from) return 0;
  const total = Math.min(Math.floor((to.getTime() - from.getTime()) / MINUTE), MAX_SCAN_MINUTES);
  let count = 0;
  for (let i = 0; i < total; i++) {
    if (isBusinessMinute(new Date(from.getTime() + i * MINUTE), hours, tz)) count++;
  }
  return count;
}

/** Wall-clock ms from `from` until `minutesNeeded` more business minutes have passed. */
export function msUntilBusinessMinutes(
  from: Date,
  minutesNeeded: number,
  hours: Required<BusinessHoursLike>,
  tz: string,
): number {
  if (minutesNeeded <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < MAX_SCAN_MINUTES; i++) {
    if (isBusinessMinute(new Date(from.getTime() + i * MINUTE), hours, tz)) {
      seen++;
      if (seen >= minutesNeeded) return (i + 1) * MINUTE;
    }
  }
  return MAX_SCAN_MINUTES * MINUTE;
}

export interface TakeoverSettings {
  enabled: boolean;
  /** Pause clock: business minutes after the handoff (no new customer message needed). */
  minutes: number;
  validateMinutes: number;
  /** Customer clock: minutes after the customer's unanswered message (wall clock unless businessHoursOnly). */
  newMessageMinutes: number;
  maxPerDay: number;
  /** Count the customer clock in business hours only (default false = 24x7). */
  businessHoursOnly: boolean;
  /** On a passive (Extract Only) number: send one backup reply (true) or only open a task (false). */
  passiveBackup: boolean;
}

export type InstanceAiMode = 'active' | 'passive' | 'disabled';

export interface TakeoverFacts {
  now: Date;
  aiStatus: string;
  /** Soft pause end (inbox-reply pause) or the 2099 marker of imported_historical chats. */
  aiAutoResumeAt: Date | null;
  escalationCategory: string | null;
  pauseReason: string | null;
  /** When the AI was paused (null on a passive number whose chat was never paused). */
  pausedAt: Date | null;
  /** The customer's latest real message (no reaction / sticker-only / auto-reply). */
  lastCustomerMessageAt: Date | null;
  /** A team member replied or called after lastCustomerMessageAt. */
  humanAfterCustomerMessage: boolean;
  /** The AI already sent a real reply (not holding / follow-up / template) after lastCustomerMessageAt. */
  aiAnsweredCustomerMessage: boolean;
  /** This customer message was already taken over / handed to a task by this worker. */
  alreadyHandled: boolean;
  /** Any team member WhatsApp reply / call after pausedAt (pause clock only). */
  teamActedSincePause: boolean;
  /** AI mode of the number the customer wrote to. */
  instanceMode: InstanceAiMode;
  stoppedByLabel: boolean;
  /** Customer's last message is over 24 h old: a free-form reply may not be delivered. */
  windowClosed: boolean;
  noTakeoverMarker: boolean;
  closedStage: boolean;
  takeoversToday: number;
  hours: Required<BusinessHoursLike>;
  timezone: string;
}

export type TakeoverDecision =
  /** `send`: 'resume' = AI back on for the chat; 'passive_once' = one reply, chat stays with the team. */
  | { action: 'take_over'; reason: string; send: 'resume' | 'passive_once' }
  /** Due, but no AI reply: urgent task + renotify only. */
  | { action: 'needs_human'; reason: string; why: 'human_only' | 'passive_no_backup' }
  | { action: 'wait'; waitMs: number; reason: string }
  | { action: 'skip'; reason: string };

/** Categories that always stay with humans (angry customer, manual pause, price approval). */
const HUMAN_CATEGORIES = new Set(['angry', 'approval']);

/** The AI is not answering this chat right now (so a late team means nobody answers). */
function aiNotActive(f: TakeoverFacts): boolean {
  if (f.aiStatus === 'paused_by_system') return true;
  if (f.aiStatus === 'paused_by_human') {
    // Inbox-reply soft pause whose auto-resume should already have happened; a manual pause
    // (no auto-resume time) stays manual.
    return Boolean(f.aiAutoResumeAt && f.aiAutoResumeAt.getTime() <= f.now.getTime());
  }
  // Extract Only number: the AI never answers there even when the chat says "active".
  return f.aiStatus === 'active' && f.instanceMode === 'passive';
}

/**
 * Owner rule (1 Nov 2026): the customer wrote and no one on the team replied or called within
 * `newMessageMinutes` → the AI answers from the same number, reading the whole chat. Any chat where
 * the AI is not answering: imported Excel leads, stalled, handoff, Validate-blocked, Extract Only.
 * 24x7 unless `businessHoursOnly`. Only a human reply / call AFTER the customer's message cancels it.
 * Follow-ups for silent customers are a different path (working hours) and are not touched here.
 */
export function decideTeamLateTakeover(s: TakeoverSettings, f: TakeoverFacts): TakeoverDecision {
  if (!s.enabled) return { action: 'skip', reason: 'disabled' };
  if (f.instanceMode === 'disabled') return { action: 'skip', reason: 'instance_disabled' };
  if (!aiNotActive(f)) {
    // Active chat whose customer message is still unanswered (AI reply still running, or about to
    // stall / be Validate-blocked): keep checking until the customer clock is due instead of ending
    // the job. A stall after the first 10-min check would otherwise never auto-resume.
    if (
      f.aiStatus === 'active' &&
      f.lastCustomerMessageAt &&
      !f.humanAfterCustomerMessage &&
      !f.aiAnsweredCustomerMessage
    ) {
      const dueAt = f.lastCustomerMessageAt.getTime() + s.newMessageMinutes * MINUTE;
      if (f.now.getTime() < dueAt) {
        return { action: 'wait', waitMs: Math.max(MINUTE, dueAt - f.now.getTime()), reason: 'ai_active_unanswered' };
      }
    }
    return {
      action: 'skip',
      reason: f.aiStatus === 'paused_by_human' ? 'manual_pause' : `ai_${f.aiStatus}`,
    };
  }
  if (f.escalationCategory === 'manual') return { action: 'skip', reason: 'category_manual' };
  // Provider / quota outage: a replay would fail again. "Resume waiting leads" answers them later.
  if (isAiProviderWaitingPause({ escalationCategory: f.escalationCategory, aiPauseReason: f.pauseReason })) {
    return { action: 'skip', reason: 'provider_wait' };
  }
  if (f.pauseReason && NO_TAKEOVER_REASON.test(f.pauseReason)) return { action: 'skip', reason: 'no_ai_pause' };
  if (f.stoppedByLabel) return { action: 'skip', reason: 'stop_label' };
  if (f.noTakeoverMarker) return { action: 'skip', reason: 'no_takeover_tag' };
  if (f.closedStage) return { action: 'skip', reason: 'closed_stage' };
  if (!f.lastCustomerMessageAt) return { action: 'skip', reason: 'no_customer_message' };
  if (f.humanAfterCustomerMessage) return { action: 'skip', reason: 'team_acted' };
  if (f.aiAnsweredCustomerMessage) return { action: 'skip', reason: 'already_answered' };
  if (f.alreadyHandled) return { action: 'skip', reason: 'already_handled' };
  if (f.windowClosed) return { action: 'skip', reason: 'window_closed' };

  // Customer clock: wall-clock minutes (24x7) unless the org asked for business hours only.
  const need = s.newMessageMinutes;
  let dueReason: string | null = null;
  let waitMs: number;
  if (s.businessHoursOnly) {
    const since = businessMinutesBetween(f.lastCustomerMessageAt, f.now, f.hours, f.timezone);
    if (since >= need) dueReason = `customer_waiting_${need}m`;
    waitMs = msUntilBusinessMinutes(f.now, need - since, f.hours, f.timezone);
  } else {
    const dueAt = f.lastCustomerMessageAt.getTime() + need * MINUTE;
    if (f.now.getTime() >= dueAt) dueReason = `customer_waiting_${need}m`;
    waitMs = dueAt - f.now.getTime();
  }

  // Pause clock (PR #280): a handoff the team left alone for N business minutes.
  if (
    !dueReason &&
    f.aiStatus === 'paused_by_system' &&
    f.pausedAt &&
    f.escalationCategory &&
    TAKEOVER_CATEGORIES.has(f.escalationCategory) &&
    !f.teamActedSincePause
  ) {
    const pauseNeed = f.escalationCategory === 'validate_flagged' ? s.validateMinutes : s.minutes;
    const sincePause = businessMinutesBetween(f.pausedAt, f.now, f.hours, f.timezone);
    if (sincePause >= pauseNeed) dueReason = `team_late_${pauseNeed}m`;
    else waitMs = Math.min(waitMs, msUntilBusinessMinutes(f.now, pauseNeed - sincePause, f.hours, f.timezone));
  }

  if (!dueReason) return { action: 'wait', waitMs: Math.max(MINUTE, waitMs), reason: 'not_yet' };

  // A Validate hold's reason is the judge's rule text ("…hand over to a human…"), not the customer's
  // words: the reason check would wrongly keep those chats with the team.
  const humanOnly =
    (f.escalationCategory ? HUMAN_CATEGORIES.has(f.escalationCategory) : false) ||
    (f.escalationCategory !== 'validate_flagged' && isHumanOnlyReason(f.pauseReason));
  if (humanOnly) return { action: 'needs_human', reason: dueReason, why: 'human_only' };
  if (f.instanceMode === 'passive' && !s.passiveBackup) {
    return { action: 'needs_human', reason: dueReason, why: 'passive_no_backup' };
  }
  if (f.takeoversToday >= s.maxPerDay) return { action: 'skip', reason: 'daily_cap' };
  return {
    action: 'take_over',
    reason: dueReason,
    send: f.instanceMode === 'passive' ? 'passive_once' : 'resume',
  };
}

/** A customer row that counts as "the customer wrote": not a reaction, sticker-only or their bot. */
export function isRealCustomerMessage(
  content: string | null | undefined,
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  const m = (metadata || {}) as Record<string, unknown>;
  if (isAutoReplyMetadata(m)) return false;
  if (m.isReaction === true || m.reaction || String(m.messageType || '') === 'reaction') return false;
  const text = String(content || '').trim();
  const mediaType = String(m.mediaType || m.messageType || '').toLowerCase();
  const placeholder = /^\[[a-z_ ]+\]$/i.test(text);
  if ((mediaType === 'sticker' || /^\[sticker\]$/i.test(text)) && (!text || placeholder)) return false;
  if (!text && !mediaType) return false;
  return true;
}

/** Text of the urgent task when the AI must not / cannot answer (English: app text rule). */
export function needsHumanTaskText(params: {
  why: 'human_only' | 'passive_no_backup';
  customerMessage: string;
  customerMessageAt: Date;
  minutes: number;
  timezone: string;
}): string {
  const time = params.customerMessageAt.toLocaleTimeString('en-IN', {
    timeZone: params.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  const msg = String(params.customerMessage || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const tail =
    params.why === 'passive_no_backup'
      ? 'this number is Extract Only, so the AI did not reply. Reply to the customer yourself.'
      : 'this chat stays with the team (angry customer / order or payment / manager asked). Reply or call now.';
  return `Customer wrote '${msg}' at ${time}, no reply for ${params.minutes} min — ${tail}`;
}

/** Internal note the AI reads as team context before its reply (not sent to the customer). */
export const TAKEOVER_NOTE =
  'The team has not replied to the customer yet, so the AI is answering now. Read the whole chat above. ' +
  "First answer the customer's LAST message directly, in the customer's own language, 1–2 short lines, " +
  'only ONE question. When it fits, ask which day and time suits a factory visit, a video call or a phone call. ' +
  'Do not promise an immediate call and do not say again that the team will connect or confirm.';

export const TAKEOVER_LABEL = 'Bot auto-resume';
export const TAKEOVER_ACTIVITY = 'ai_team_late_takeover';
/** Due, but sent to the team as an urgent task instead of an AI reply. */
export const TAKEOVER_NEEDS_HUMAN_ACTIVITY = 'ai_team_late_needs_human';
/** Pause reason after a one-off backup reply on an Extract Only number. */
export const PASSIVE_BACKUP_PAUSE_REASON = 'Team late backup reply sent — Extract Only number, team handles this chat';
