/**
 * Sign-up watch step rules (round 3): which step a new sign-up is stuck on, what to do with the one
 * open follow-up task, the task text (where they are stuck + what to say on the call) and the daily
 * WhatsApp summary for the Leadhood owner. Pure functions, no I/O. English lives in the Task Engine
 * messages (`signupWatch.*`); `tr` gives Hinglish / Hindi / the other app languages.
 */
import type { TaskEngineLanguage } from '../../core/database/schema/task_engine.js';
import { languageLocale } from '../../shared/i18n/app-languages.js';
import { lateLabelIn, tr } from '../task-engine/i18n/translate.js';
import type { OnboardingSnapshot, SignupWatchSettings, StuckStep } from './signup-onboarding.util.js';

export type { StuckStep } from './signup-onboarding.util.js';
export const STUCK_STEPS: StuckStep[] = ['popup', 'whatsapp', 'products', 'trial_end'];

const H = 3_600_000;
const hoursSince = (iso: string | null | undefined, now: Date) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? (now.getTime() - t) / H : null;
};

/** The sign-up is under the step rules: signed up at or after the cut-over the watch recorded. */
export function usesStepRules(signedUpAt: string | null | undefined, stepRulesFrom: string | null): boolean {
  if (!stepRulesFrom || !signedUpAt) return false;
  const a = Date.parse(signedUpAt);
  const b = Date.parse(stepRulesFrom);
  return Number.isFinite(a) && Number.isFinite(b) && a >= b;
}

/**
 * Where the owner is stuck now, or null. Only while the trial runs (or has not started yet) and
 * nothing is paid. "Trial ending" wins; otherwise the first unfinished step whose time has passed,
 * in the order the owner meets them: pop-up → WhatsApp → products.
 */
export function stuckStepFor(s: OnboardingSnapshot, settings: SignupWatchSettings, now: Date): StuckStep | null {
  if (!settings.stuckTaskEnabled || s.paid || s.subscriptionStatus !== 'trial') return null;
  if (s.trialEndsAt) {
    const left = (Date.parse(s.trialEndsAt) - now.getTime()) / H;
    if (!Number.isFinite(left) || left <= 0) return null;
    if (left <= settings.stepTrialEndHours) return 'trial_end';
  }
  const since = hoursSince(s.signedUpAt, now);
  if (since === null) return null;
  if (s.popupRequired && !s.popupDone && since >= settings.stepPopupHours) return 'popup';
  if (!s.whatsappConnected && since >= settings.stepWhatsappHours) return 'whatsapp';
  if (s.productCount <= 0 && since >= settings.stepProductsHours) return 'products';
  return null;
}

export type OpenSignupTask = { id: string; step: StuckStep | null };

/**
 * One open task per sign-up. Same step open → nothing. A different (or no) step → close the old
 * task and open the next. Each step gets a task once (the trial step again only when the trial end
 * moves), so a task the agent closed is not reopened every pass. An open task from the older rules
 * (no step) is left alone.
 */
export function stepTaskPlan(
  step: StuckStep | null,
  open: OpenSignupTask | null,
  s: Pick<OnboardingSnapshot, 'stepTasks' | 'trialEndsAt'>,
): { close: string | null; open: StuckStep | null } {
  if (open && !open.step) return { close: null, open: null };
  if (open && open.step === step) return { close: null, open: null };
  const last = step ? s.stepTasks?.[step] : undefined;
  const already = Boolean(last) && (step !== 'trial_end' || last!.trialEndsAt === s.trialEndsAt);
  return { close: open ? open.id : null, open: step && !already ? step : null };
}

const dateIn = (lang: TaskEngineLanguage, iso: string) =>
  new Date(iso).toLocaleDateString(languageLocale(lang), { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

/** Task title and description: where the owner is stuck, what to say on the call, setup so far. */
export function stepTaskText(
  step: StuckStep,
  business: string,
  s: OnboardingSnapshot,
  lang: TaskEngineLanguage,
  now: Date,
): { title: string; description: string } {
  const ago = lateLabelIn(lang, Math.max(0, hoursSince(s.signedUpAt, now) ?? 0));
  const leftH = s.trialEndsAt ? Math.max(0, (Date.parse(s.trialEndsAt) - now.getTime()) / H) : 0;
  const params = {
    business,
    ago,
    left: lateLabelIn(lang, leftH),
    date: s.trialEndsAt ? dateIn(lang, s.trialEndsAt) : '',
  };
  const progress = [
    ...(s.popupRequired ? [tr(lang, s.popupDone ? 'signupWatch.progress.popupDone' : 'signupWatch.progress.popupOpen')] : []),
    tr(lang, s.whatsappConnected ? 'signupWatch.progress.whatsappOn' : 'signupWatch.progress.whatsappOff'),
    tr(lang, 'signupWatch.progress.products', { n: s.productCount }),
  ].join(' · ');
  return {
    title: tr(lang, `signupWatch.task.${step}.title`, params).slice(0, 255),
    description: tr(lang, 'signupWatch.task.body', {
      where: tr(lang, `signupWatch.task.${step}.where`, params),
      say: tr(lang, `signupWatch.task.${step}.say`, params),
      progress,
    }).slice(0, 2000),
  };
}

// ---- daily summary --------------------------------------------------------------------------

export type SummaryLead = {
  signedUpAt: string | null;
  createdAt: string | null;
  onboarding: Partial<OnboardingSnapshot> | null;
};

export type DailySummary = {
  newSignups: number;
  popupDone: number;
  whatsappConnected: number;
  productsAdded: number;
  stuck: Record<StuckStep, number>;
};

const IST_MS = 5.5 * H;

/** Yesterday in India time: [start, end) as instants, and its date key (YYYY-MM-DD). */
export function istYesterday(now: Date): { start: Date; end: Date; key: string } {
  const istNow = new Date(now.getTime() + IST_MS);
  const todayStartUtc = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - IST_MS;
  const start = new Date(todayStartUtc - 24 * H);
  return { start, end: new Date(todayStartUtc), key: new Date(start.getTime() + IST_MS).toISOString().slice(0, 10) };
}

/**
 * Yesterday's new sign-ups and how far they got (pop-up, WhatsApp, products, as of now), plus how
 * many watched sign-ups are stuck on each step right now (from the last pass).
 */
export function dailySummaryCounts(rows: SummaryLead[], start: Date, end: Date): DailySummary {
  const out: DailySummary = {
    newSignups: 0,
    popupDone: 0,
    whatsappConnected: 0,
    productsAdded: 0,
    stuck: { popup: 0, whatsapp: 0, products: 0, trial_end: 0 },
  };
  for (const r of rows) {
    const o = r.onboarding || {};
    const at = Date.parse(r.signedUpAt || r.createdAt || '');
    if (Number.isFinite(at) && at >= start.getTime() && at < end.getTime()) {
      out.newSignups++;
      if (o.popupDone) out.popupDone++;
      if (o.whatsappConnected) out.whatsappConnected++;
      if (Number(o.productCount || 0) > 0) out.productsAdded++;
    }
    if (!o.paid && o.stuckStep && STUCK_STEPS.includes(o.stuckStep)) out.stuck[o.stuckStep]++;
  }
  return out;
}

export function dailySummaryText(c: DailySummary, dateKey: string, lang: TaskEngineLanguage): string {
  const date = new Date(`${dateKey}T12:00:00.000Z`).toLocaleDateString(languageLocale(lang), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const stuckTotal = Object.values(c.stuck).reduce((a, b) => a + b, 0);
  return [
    tr(lang, 'signupWatch.summary.title', { date }),
    tr(lang, 'signupWatch.summary.counts', {
      n: c.newSignups,
      popup: c.popupDone,
      whatsapp: c.whatsappConnected,
      products: c.productsAdded,
    }),
    stuckTotal
      ? tr(lang, 'signupWatch.summary.stuck', {
          popup: c.stuck.popup,
          whatsapp: c.stuck.whatsapp,
          products: c.stuck.products,
          trial: c.stuck.trial_end,
        })
      : tr(lang, 'signupWatch.summary.noneStuck'),
  ].join('\n\n');
}
