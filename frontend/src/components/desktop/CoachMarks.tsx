'use client';

/**
 * The Desktop tour: a first-run guide through the dock, the agent, Launchpad, desks, widgets, AI
 * employees and Customize desktop. Role-aware (the owner / an admin also hears about team desks
 * and the team default), skippable, resumable (the step is saved with the member's Desktop
 * preferences, so a reload or another device picks up where they left), and re-opened from the
 * tray menu → Take the tour (or the agent: "show me around").
 *
 * A step whose part of the screen is not there (no desks yet, no AI employees, a phone) is left
 * out; the welcome and last cards sit in the middle.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { desktopMotion } from '@/theme/tokens.generated';
import { useT, type AppKey } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { AppIcon } from './AppIcon';
import { AppArt } from './icons';
import { SHORTCUTS, shortcutText, useIsMac } from './shortcuts';
import { setPrefs, usePrefsStore } from './prefs/sync';
import { START_TOUR_EVENT } from './customize/events';
import { useAgentIdentity } from './agent/identity';
import { useOnboardingUi } from '@/components/platform-onboarding/useOnboardingUi';
import { useAuthStore } from '@/store/auth.store';

/** Bump when the tour gains steps people who finished it should see. */
export const TOUR_VERSION = 2;

type StepId = 'welcome' | 'dock' | 'agent' | 'launchpad' | 'desks' | 'widgets' | 'employees' | 'customize' | 'finish';

type Step = {
  id: StepId;
  /** CSS selector of what the ring circles; none = a card in the middle. */
  target?: string;
  /** Left out when its target is not on screen. */
  optional?: boolean;
  title: AppKey;
  body: AppKey;
  /** Extra line for the owner / an admin. */
  ownerBody?: AppKey;
  icon: ReactNode;
  kind?: 'agent' | 'launchpad';
  tone?: 'accent';
  /** A tour step from the published onboarding flow: its own text (already in the reader's language). */
  text?: { title: string; body: string };
};

export function CoachMarks({ phone }: { phone: boolean }) {
  const { t } = useT();
  const mac = useIsMac();
  const { userRole } = usePermissions();
  const owner = userRole === 'owner' || userRole === 'admin';
  const identity = useAgentIdentity();
  const onboarding = usePrefsStore((s) => s.effective.onboarding);
  const synced = usePrefsStore((s) => s.synced);
  const scope = usePrefsStore((s) => s.scope);
  const [step, setStep] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const started = useRef<string | null>(null);
  // The "Your Business" questions come first: the tour waits until they are answered (it would cover their buttons).
  const briefPending = useAuthStore((s) => Boolean(s.userProfile?.onboardingSummary?.needsBusinessBrief));

  const builtin: Step[] = useMemo(
    () => [
      { id: 'welcome', title: 'webDesktopCustomize.tourStep.welcomeTitle', body: owner ? 'webDesktopCustomize.tourStep.welcomeOwner' : 'webDesktopCustomize.tourStep.welcomeMember', icon: <AppArt id="dock" />, tone: 'accent' },
      { id: 'dock', target: phone ? '[data-testid="mobile-tabbar"]' : '.vq-dock', title: 'webDesktop.coach.dockTitle', body: 'webDesktopCustomize.tourStep.dockBody', icon: <AppArt id="dock" />, tone: 'accent' },
      { id: 'agent', target: phone ? '[data-testid="desktop-agent"]' : '.vq-agent2__compose, [data-testid="desktop-agent"]', title: 'webDesktopLife.tour.agentTitle', body: 'webDesktopCustomize.tourStep.agentBody', icon: <AppArt id="agent" />, kind: 'agent' },
      { id: 'launchpad', target: phone ? '[data-testid="mobile-tabbar"]' : '[data-dock-app="launchpad"]', title: 'webDesktop.coach.launchpadTitle', body: 'webDesktopCustomize.tourStep.launchpadBody', icon: <AppArt id="launchpad" />, kind: 'launchpad' },
      { id: 'desks', target: '.vq-desk-knob-slot', optional: true, title: 'webDesktopCustomize.tourStep.desksTitle', body: 'webDesktopCustomize.tourStep.desksBody', ownerBody: 'webDesktopCustomize.tourStep.desksOwner', icon: <AppArt id="window" /> },
      { id: 'widgets', target: '[data-testid="desktop-widgets"] [data-widget], [data-testid="desktop-widgets"]', optional: true, title: 'webDesktopCustomize.tourStep.widgetsTitle', body: 'webDesktopCustomize.tourStep.widgetsBody', icon: <AppArt id="window" /> },
      { id: 'employees', target: '[data-testid="employee-side-dock"]', optional: true, title: 'webDesktopCustomize.tourStep.employeesTitle', body: 'webDesktopCustomize.tourStep.employeesBody', icon: <AppArt id="agent" />, kind: 'agent' },
      { id: 'customize', target: '[data-testid="tray-brand"]', optional: true, title: 'webDesktopCustomize.tourStep.customizeTitle', body: 'webDesktopCustomize.tourStep.customizeBody', ownerBody: 'webDesktopCustomize.tourStep.customizeOwner', icon: <AppArt id="dock" /> },
      { id: 'finish', title: 'webDesktopCustomize.tourStep.finishTitle', body: 'webDesktopCustomize.tourStep.finishBody', icon: <AppArt id="agent" />, kind: 'agent' },
    ],
    [owner, phone],
  );
  // Super Admin → Onboarding flow → Screens → Tour: when the published flow has tour steps, they
  // replace the built-in tour (a step whose target is not on screen is left out).
  const { ui: flowUi } = useOnboardingUi();
  const all: Step[] = useMemo(
    () =>
      flowUi?.tour.length
        ? flowUi.tour.map((s) => ({
            id: s.id as StepId,
            target: s.target || undefined,
            optional: Boolean(s.target),
            title: 'webDesktopCustomize.tourStep.welcomeTitle' as AppKey,
            body: 'webDesktopCustomize.tourStep.welcomeTitle' as AppKey,
            text: { title: s.title, body: s.body },
            icon: <AppArt id="agent" />,
          }))
        : builtin,
    [flowUi, builtin],
  );

  // Steps whose target is on screen now (measured when the tour starts).
  const [steps, setSteps] = useState<Step[]>(all);
  const present = useCallback(() => all.filter((s) => !s.optional || (s.target && document.querySelector(s.target))), [all]);

  const begin = useCallback(
    (at: number) => {
      const list = present();
      setSteps(list);
      setStep(Math.min(Math.max(0, at), list.length - 1));
    },
    [present],
  );

  // First run: once the server copy is in (a member who finished on another device is not asked
  // again), start, or resume where they stopped.
  useEffect(() => {
    if (!synced || !scope || started.current === scope || briefPending) return;
    if (onboarding?.done || onboarding?.skipped) {
      started.current = scope;
      return;
    }
    // Counted as started only when it starts: a prefs refresh in the meantime re-runs this effect
    // (and clears the timer), it must not leave the tour unstarted for good.
    const id = window.setTimeout(() => {
      started.current = scope;
      begin(onboarding?.step ?? 0);
    }, 900);
    return () => window.clearTimeout(id);
  }, [synced, scope, onboarding, begin, briefPending]);

  // Help → Take the tour (or the agent / MCP).
  useEffect(() => {
    const onStart = (e: Event) => {
      const fromStart = ((e as CustomEvent).detail ?? {}).fromStart !== false;
      begin(fromStart ? 0 : (usePrefsStore.getState().effective.onboarding?.step ?? 0));
      setPrefs({ onboarding: { done: false, skipped: false, version: TOUR_VERSION } });
    };
    window.addEventListener(START_TOUR_EVENT, onStart);
    return () => window.removeEventListener(START_TOUR_EVENT, onStart);
  }, [begin]);

  const cur = step === null ? null : steps[step] ?? null;
  const target = cur?.target ?? null;
  useEffect(() => {
    if (!target) {
      setRect(null);
      return;
    }
    const measure = () => setRect(document.querySelector(target)?.getBoundingClientRect() ?? null);
    measure();
    const id = window.setInterval(measure, 400);
    window.addEventListener('resize', measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', measure);
    };
  }, [target]);

  const go = useCallback(
    (next: number) => {
      setStep(next);
      setPrefs({ onboarding: { step: next, version: TOUR_VERSION } });
    },
    [],
  );
  const finish = useCallback(() => {
    setStep(null);
    setPrefs({ onboarding: { done: true, skipped: false, step: 0, version: TOUR_VERSION } });
  }, []);
  const skip = useCallback(() => {
    setStep(null);
    // Kept where it stopped: Help → Take the tour can resume.
    setPrefs({ onboarding: { skipped: true, step: step ?? 0, version: TOUR_VERSION } });
  }, [step]);

  const last = step !== null && step >= steps.length - 1;
  useEffect(() => {
    if (step === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') skip();
      else if (e.key === 'ArrowRight') {
        if (last) finish();
        else go(step + 1);
      }
      else if (e.key === 'ArrowLeft' && step > 0) go(step - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, last, skip, finish, go]);

  const pad = 10;
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardSize, setCardSize] = useState({ w: 440, h: 200 });
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (el) setCardSize({ w: el.offsetWidth, h: el.offsetHeight });
  }, [step, rect?.width]);
  const centered = !cur?.target || !rect;
  const place = !centered && rect ? placeCard(rect, cardSize, pad) : null;
  // A target that went away (desk drawer opened, window covered it): the card moves to the middle.
  const showing = cur && (centered || rect);

  const params = { agent: identity.name, desks: shortcutText(SHORTCUTS.desks, mac), deskN: shortcutText(['alt', 'N'], mac), customize: shortcutText(SHORTCUTS.customize, mac), launchpad: shortcutText(SHORTCUTS.launchpad, mac) };

  return (
    <AnimatePresence>
      {showing ? (
        <motion.div key="coach" className="vq-coach" role="dialog" aria-modal="true" aria-label={cur.text ? cur.text.title : t(cur.title, { agent: identity.name })} data-testid="coach-mark" data-step={cur.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          {!centered && rect ? (
            <motion.div
              className="vq-coach__ring"
              animate={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }}
              transition={{ type: 'spring', ...desktopMotion.spring.snappy }}
            />
          ) : null}
          <motion.div
            key={step}
            className="vq-coach__card"
            ref={cardRef}
            data-centered={centered ? 'true' : undefined}
            style={place ? { left: place.left, top: place.top } : undefined}
            initial={{ opacity: 0, y: place?.side === 'below' ? -10 : 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', ...desktopMotion.spring.bouncy }}
          >
            <div className="vq-coach__head">
              <AppIcon kind={cur.kind} tone={cur.tone} size={44}>
                {cur.icon}
              </AppIcon>
              <div>
                <div className="vq-coach__title">{cur.text ? cur.text.title : t(cur.title, params)}</div>
                <div className="vq-coach__step">{t('webDesktopCustomize.tour.stepOf', { n: (step ?? 0) + 1, total: steps.length })}</div>
              </div>
            </div>
            <p className="vq-coach__body">{cur.text ? cur.text.body : t(cur.body, params)}</p>
            {owner && cur.ownerBody ? <p className="vq-coach__body">{t(cur.ownerBody, params)}</p> : null}
            <div className="vq-coach__progress" aria-hidden>
              {steps.map((s, i) => (
                <span key={s.id} data-on={i <= (step ?? 0) ? 'true' : undefined} />
              ))}
            </div>
            <div className="vq-coach__actions">
              {!last ? (
                <button type="button" className="vq-coach__skip" onClick={skip} data-testid="coach-skip">
                  {t('webDesktopCustomize.tour.skip')}
                </button>
              ) : (
                <span />
              )}
              <span style={{ display: 'flex', gap: 8 }}>
                {step! > 0 ? (
                  <button type="button" className="vq-coach__skip" onClick={() => go(step! - 1)} data-testid="coach-back">
                    {t('webDesktopCustomize.tour.back')}
                  </button>
                ) : null}
                <button type="button" className="vq-coach__next" onClick={() => (last ? finish() : go(step! + 1))} autoFocus data-testid="coach-next">
                  {last ? t('webDesktop.coach.done') : step === 0 ? t('webDesktopCustomize.tour.begin') : t('webDesktop.coach.next')}
                </button>
              </span>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** Space kept clear at the screen edges, and above the dock. */
const INSET = 24;
const GAP = 16;

/**
 * Where the card goes: under the target when it fits, else above, else beside it, else clamped
 * on screen. Never past an edge (24 px inset) and never over the dock (16 px clear above it).
 */
function placeCard(rect: DOMRect, size: { w: number; h: number }, pad: number) {
  const vw = window.innerWidth;
  const dockTop = document.querySelector('.vq-dock')?.getBoundingClientRect().top ?? window.innerHeight;
  const floor = Math.min(window.innerHeight - INSET, dockTop > rect.top ? dockTop - GAP : window.innerHeight - INSET);
  const clampX = (x: number) => Math.min(Math.max(INSET, x), vw - INSET - size.w);
  const clampY = (y: number) => Math.min(Math.max(INSET, y), floor - size.h);
  const centreX = clampX(rect.left + rect.width / 2 - size.w / 2);
  const ring = { top: rect.top - pad, bottom: rect.bottom + pad, left: rect.left - pad, right: rect.right + pad };
  if (ring.bottom + GAP + size.h <= floor) return { side: 'below' as const, left: centreX, top: ring.bottom + GAP };
  if (ring.top - GAP - size.h >= INSET) return { side: 'above' as const, left: centreX, top: ring.top - GAP - size.h };
  const midY = clampY(rect.top + rect.height / 2 - size.h / 2);
  if (ring.right + GAP + size.w <= vw - INSET) return { side: 'right' as const, left: ring.right + GAP, top: midY };
  if (ring.left - GAP - size.w >= INSET) return { side: 'left' as const, left: ring.left - GAP - size.w, top: midY };
  return { side: 'inside' as const, left: centreX, top: clampY(floor - size.h) };
}
