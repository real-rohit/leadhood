'use client';

import {
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  IconBrandWhatsapp,
  IconFileTypePdf,
  IconPhoto,
  IconPlayerPlay,
  IconSpeakerphone,
} from '@tabler/icons-react';
import '@/app/marketing-sections/employee.css';
import type { LandingKey } from '@/i18n/landing';
import { cx } from '../../config';
import { useMkt } from '../../context';
import { priceListFor, useDisplayCurrency } from '@/lib/display-currency';
import { useInView } from '../../hooks';
import { Button, Section } from '../../primitives';

/*
 * Hero, "The night shift" (#top). Spec §3 item 1.
 *
 * Left: H1, sub, CTAs (#mkt-hero-ctas, watched by StickyBar), audience line. Right (below on
 * phones): the shift panel, one night as six hour chips (time + job) and the picked hour's card.
 *
 * The one orchestrated moment of the page: once the panel is on screen, the hours light up one by
 * one (STEP_MS each) with the newest card shown, and it stops on the morning brief. Any chip tap
 * stops the play and shows that hour. Reduced motion: the brief is shown from the start. The panel
 * never changes height (all cards share one grid cell), so the copy beside it never moves.
 */

const STEP_MS = 1500;

type Step = {
  n: 1 | 2 | 3 | 4 | 5 | 6;
  card: 'chat' | 'chat-back' | 'doc' | 'ad' | 'post' | 'brief';
};

const STEPS: readonly Step[] = [
  { n: 1, card: 'chat' },
  { n: 2, card: 'chat-back' },
  { n: 3, card: 'doc' },
  { n: 4, card: 'ad' },
  { n: 5, card: 'post' },
  { n: 6, card: 'brief' },
];

const LAST = STEPS.length - 1;
const key = (n: Step['n'], part: string) => `empNight${n}${part}` as LandingKey;

function Bubble({
  who,
  from,
  children,
}: {
  who: string;
  from: 'in' | 'out';
  children: ReactNode;
}) {
  return (
    <p className={cx('mkt-emp-bubble', `mkt-emp-bubble--${from}`)}>
      <span className="mkt-emp-bubble-who">{who}</span>
      {children}
    </p>
  );
}

function StepCard({ step }: { step: Step }) {
  const { t } = useMkt();
  const k = (part: string) => t(key(step.n, part));
  const meta = <p className="mkt-emp-card-meta">{k('Meta')}</p>;
  switch (step.card) {
    case 'chat':
      return (
        <>
          <Bubble who={t('empNightYou')} from="in">
            {k('In')}
          </Bubble>
          <Bubble who={t('empNightAi')} from="out">
            {k('Out')}
          </Bubble>
          <div className="mkt-emp-card-photos" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="mkt-emp-card-photo">
                <IconPhoto size={16} stroke={1.6} />
              </span>
            ))}
          </div>
          {meta}
        </>
      );
    case 'chat-back':
      return (
        <>
          <Bubble who={t('empNightAi')} from="out">
            {k('Out')}
          </Bubble>
          <Bubble who={t('empNightYou')} from="in">
            {k('In')}
          </Bubble>
          <p className="mkt-emp-card-meta mkt-emp-card-meta--hot">
            {k('Meta')}
          </p>
        </>
      );
    case 'doc':
      return (
        <>
          <div className="mkt-emp-doc">
            <IconFileTypePdf
              size={22}
              stroke={1.6}
              aria-hidden="true"
              className="mkt-emp-doc-icon"
            />
            <div>
              <p className="mkt-emp-doc-name">{k('Doc')}</p>
              <p className="mkt-emp-doc-line">{k('Line')}</p>
            </div>
          </div>
          {meta}
        </>
      );
    case 'ad':
      return (
        <>
          <div className="mkt-emp-doc">
            <IconSpeakerphone
              size={22}
              stroke={1.6}
              aria-hidden="true"
              className="mkt-emp-doc-icon"
            />
            <div>
              <p className="mkt-emp-doc-name">{k('Ad')}</p>
              <p className="mkt-emp-doc-line">{k('Line')}</p>
            </div>
          </div>
          <p className="mkt-emp-card-ask">{k('Ask')}</p>
          <p className="mkt-emp-card-meta mkt-emp-card-meta--wait">
            {k('Meta')}
          </p>
        </>
      );
    case 'post':
      return (
        <>
          <p className="mkt-emp-card-text">{k('Line')}</p>
          {meta}
        </>
      );
    case 'brief':
      return (
        <>
          <blockquote className="mkt-emp-brief">{k('Brief')}</blockquote>
          <p className="mkt-emp-card-meta">
            <IconBrandWhatsapp size={14} stroke={1.8} aria-hidden="true" />
            {k('Meta')}
          </p>
        </>
      );
  }
}

function NightPanel() {
  const { t, reducedMotion } = useMkt();
  const [panelRef, inView] = useInView<HTMLDivElement>({
    threshold: 0.35,
    once: true,
  });
  // How many steps are visible, and which one is open. Server render: the first step.
  const [shown, setShown] = useState(1);
  const [open, setOpen] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [played, setPlayed] = useState(false);

  // Reduced motion: the whole night at once, brief open.
  useEffect(() => {
    if (!reducedMotion) return;
    setPlaying(false);
    setShown(STEPS.length);
    setOpen((o) => (played ? o : LAST));
  }, [reducedMotion, played]);

  // Start once, when the panel is on screen.
  useEffect(() => {
    if (inView && !reducedMotion && !played) setPlaying(true);
  }, [inView, reducedMotion, played]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setTimeout(() => {
      if (shown >= STEPS.length) {
        setPlaying(false);
        setPlayed(true);
        return;
      }
      setShown(shown + 1);
      setOpen(shown);
    }, STEP_MS);
    return () => window.clearTimeout(id);
  }, [playing, shown]);

  const pick = useCallback((i: number) => {
    setPlaying(false);
    setPlayed(true);
    setShown(STEPS.length);
    setOpen(i);
  }, []);

  const replay = useCallback(() => {
    setShown(1);
    setOpen(0);
    setPlayed(true);
    setPlaying(true);
  }, []);

  return (
    <div
      ref={panelRef}
      className="mkt-emp-night"
      data-playing={playing ? '' : undefined}
    >
      <div className="mkt-emp-night-head">
        <h2 id="mkt-h-night" className="mkt-emp-night-title">
          {t('empNightTitle')}
        </h2>
        {!reducedMotion ? (
          // Always rendered so the panel never changes height; only visible once the night has played.
          <button
            type="button"
            className={cx('mkt-emp-night-replay', !(played && !playing) && 'is-waiting')}
            onClick={replay}
            disabled={!(played && !playing)}
            aria-hidden={played && !playing ? undefined : true}
            tabIndex={played && !playing ? undefined : -1}
          >
            <IconPlayerPlay size={14} stroke={2} aria-hidden="true" />
            {t('empNightReplay')}
          </button>
        ) : null}
      </div>

      {/* The hours are the timeline: time + job in each chip, the picked hour's card below. */}
      <div className="mkt-emp-chips" role="group" aria-label={t('empNightJump')}>
        {STEPS.map((s, i) => (
          <button
            key={s.n}
            type="button"
            className={cx('mkt-emp-chip', i >= shown && 'is-pending')}
            aria-pressed={open === i && i < shown}
            aria-controls={`mkt-emp-step-${s.n}`}
            onClick={() => pick(i)}
          >
            <time className="mkt-emp-chip-time">{t(key(s.n, 'Time'))}</time>
            <span className="mkt-emp-chip-job">{t(key(s.n, 'Job'))}</span>
          </button>
        ))}
      </div>

      {/* Every step's card sits in the same grid cell, so the panel is always as tall as the
          tallest card and nothing around it moves when another hour is picked. */}
      <div className="mkt-emp-cards" aria-live="polite">
        {STEPS.map((s, i) => {
          const isOpen = i < shown && open === i;
          return (
            <div
              key={s.n}
              id={`mkt-emp-step-${s.n}`}
              className={cx('mkt-emp-card', isOpen && 'is-open')}
              aria-hidden={isOpen ? undefined : true}
              inert={!isOpen}
            >
              <p className="mkt-emp-card-head">
                <time>{t(key(s.n, 'Time'))}</time> {t(key(s.n, 'Title'))}
              </p>
              <StepCard step={s} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function EmployeeHero() {
  const { t, whatsappUrl } = useMkt();
  // India sees the rupee price; every other country the US dollar one (same guess as #pricing).
  const [displayCurrency] = useDisplayCurrency();
  const abroad = priceListFor(displayCurrency) !== 'INR';
  return (
    <Section id="top" labelledBy="mkt-h-hero" className="mkt-emp-hero">
      <div className="mkt-container mkt-emp-hero-grid">
        <div className="mkt-emp-hero-copy">
          <h1 id="mkt-h-hero" className="mkt-emp-hero-title">
            {t('empHeroTitle')}
          </h1>
          <p className="mkt-lead mkt-emp-hero-sub">{t('empHeroSub')}</p>
          <div id="mkt-hero-ctas" className="mkt-emp-hero-ctas">
            <Button
              variant="primary"
              size="lg"
              arrow
              href="/register?plan=growth"
            >
              {t('empHeroCta')}
            </Button>
            <Button variant="wa" size="lg" href={whatsappUrl}>
              {t('empHeroWa')}
            </Button>
          </div>
          <p className="mkt-emp-hero-audience">{t(abroad ? 'empHeroAudienceUsd' : 'empHeroAudience')}</p>
        </div>
        <NightPanel />
      </div>
    </Section>
  );
}
