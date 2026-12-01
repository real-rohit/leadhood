import type { EmailBlock, EmailFollowupStep } from '../../../core/database/schema/email_marketing.js';
import { normalizeEmailBlocks } from './email-blocks.util.js';
import { collectLinks } from './email-render.util.js';

/**
 * Cold email rules (docs/prospecting-pipeline-plan.md, phase 2): mail to Prospecting lists goes
 * slowly, in working hours, from a separate domain, plain, with at most two follow-ups.
 */

/** Platform switch. Cold mail never leaves the server unless COLD_EMAIL_SENDING=on. */
export function coldSendingOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.COLD_EMAIL_SENDING || '').trim().toLowerCase() === 'on';
}

export const WARMUP_START = 20;
export const WARMUP_STEP = 10;
export const WARMUP_EVERY_DAYS = 3;
export const WARMUP_MAX = 100;

/** Mails one sender address may send to prospects today: 20, +10 every 3 days, at most 100. */
export function warmupCap(startedAt: Date | null | undefined, now: Date = new Date()): number {
  if (!startedAt) return WARMUP_START;
  const days = Math.max(0, Math.floor((now.getTime() - startedAt.getTime()) / 86_400_000));
  return Math.min(WARMUP_MAX, WARMUP_START + WARMUP_STEP * Math.floor(days / WARMUP_EVERY_DAYS));
}

/** Weekdays, 10:00 to 18:00 in the org's time zone. */
export const WINDOW_START_HOUR = 10;
export const WINDOW_END_HOUR = 18;

function localParts(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { weekday, hour: Number(get('hour')), minute: Number(get('minute')) };
}

export function inSendWindow(now: Date, timeZone: string): boolean {
  const { weekday, hour } = localParts(now, timeZone);
  return weekday >= 1 && weekday <= 5 && hour >= WINDOW_START_HOUR && hour < WINDOW_END_HOUR;
}

/** Milliseconds until the window opens next (0 when it is open). Steps by minutes, at most 4 days. */
export function msUntilWindow(now: Date, timeZone: string): number {
  if (inSendWindow(now, timeZone)) return 0;
  const { minute } = localParts(now, timeZone);
  // Jump to the next full hour first, then by hours.
  let t = now.getTime() + (60 - minute) * 60_000;
  for (let i = 0; i < 24 * 4; i++, t += 3_600_000) {
    if (inSendWindow(new Date(t), timeZone)) return t - now.getTime();
  }
  return 3_600_000;
}

/** Start of "today" (00:00) in the time zone, as a Date. */
export function startOfLocalDay(now: Date, timeZone: string): Date {
  const { hour, minute } = localParts(now, timeZone);
  const d = new Date(now.getTime() - (hour * 60 + minute) * 60_000);
  d.setUTCSeconds(0, 0);
  return d;
}

/** Block types a cold mail may use: it should read like a person's mail, not a newsletter. */
export const COLD_BLOCK_TYPES = ['heading', 'text', 'button', 'divider', 'spacer'];
export const COLD_MAX_LINKS = 1;

/** Why this content is not fit for a cold mail (codes), or none. */
export function coldContentProblems(blocks: EmailBlock[]): string[] {
  const out: string[] = [];
  if (blocks.some((b) => !COLD_BLOCK_TYPES.includes(b.type))) out.push('cold_blocks');
  if (collectLinks(blocks).length > COLD_MAX_LINKS) out.push('cold_links');
  return out;
}

export const MAX_STEPS = 2;
export const STEP_DAYS_MIN = 2;
export const STEP_DAYS_MAX = 14;
export const STEP_DEFAULT_DAYS = [3, 4];

/** Follow-ups as given, cleaned: at most 2, 2–14 days apart, each with content. */
export function cleanSteps(raw: unknown): EmailFollowupStep[] {
  if (!Array.isArray(raw)) return [];
  const out: EmailFollowupStep[] = [];
  for (const [i, s] of raw.slice(0, MAX_STEPS).entries()) {
    if (!s || typeof s !== 'object') continue;
    const r = s as Record<string, unknown>;
    const days = Math.floor(Number(r.afterDays));
    const blocks = normalizeEmailBlocks(r.blocks);
    if (!blocks.length) continue;
    out.push({
      afterDays: Number.isFinite(days) ? Math.min(STEP_DAYS_MAX, Math.max(STEP_DAYS_MIN, days)) : STEP_DEFAULT_DAYS[i] ?? 4,
      subject: typeof r.subject === 'string' ? r.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 255) : '',
      blocks,
    });
  }
  return out;
}

/** The mail for a step: 0 = the campaign's own; a follow-up without a subject answers in the same thread. */
export function contentForStep(
  campaign: { subject: string; preheader: string; blocks: EmailBlock[]; steps: EmailFollowupStep[] },
  step: number,
): { subject: string; preheader: string; blocks: EmailBlock[] } {
  if (step <= 0) return { subject: campaign.subject, preheader: campaign.preheader, blocks: campaign.blocks };
  const s = campaign.steps[step - 1];
  if (!s) return { subject: campaign.subject, preheader: campaign.preheader, blocks: campaign.blocks };
  const subject = s.subject || (/^re:/i.test(campaign.subject) ? campaign.subject : `Re: ${campaign.subject}`);
  return { subject, preheader: '', blocks: s.blocks };
}

/** When the follow-up after `step` is due, or null when there is none. */
export function nextStepAt(sentAt: Date, step: number, steps: EmailFollowupStep[]): Date | null {
  const s = steps[step];
  return s ? new Date(sentAt.getTime() + s.afterDays * 86_400_000) : null;
}

/** Last sends counted by the guard, and its limits. */
export const GUARD_WINDOW = 200;
export const GUARD_MIN_SENT = 50;
export const GUARD_BOUNCE_RATE = 0.03;

/** Stops a cold campaign: a spam report, or more than 3% bounces once 50 mails went out. */
export function guardTrip(input: { sent: number; bounced: number; complaints: number }): 'complaint' | 'bounces' | null {
  if (input.complaints > 0) return 'complaint';
  if (input.sent >= GUARD_MIN_SENT && input.bounced / input.sent > GUARD_BOUNCE_RATE) return 'bounces';
  return null;
}

export { COLD_STOP_REASONS } from '../email-marketing.constants.js';
