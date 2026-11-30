'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  IconArrowRight,
  IconBrandWhatsapp,
  IconBuildingFactory2,
  IconCalendarRepeat,
  IconCamera,
  IconPhotoHeart,
  IconSpeakerphone,
  type Icon,
} from '@tabler/icons-react';
import '@/app/marketing-sections/employee.css';
import type { LandingKey } from '@/i18n/landing';
import { NAV_PATHS } from '../../config';
import { useMkt } from '../../context';
import { useInView } from '../../hooks';
import { Container, Section } from '../../primitives';

/*
 * "Meet the jobs" (#jobs), spec §3 item 4. Six job cards: a horizontal snap row on phones, a
 * 3 × 2 grid from 1024px. Each card has a square looping video from session D.
 *
 * ── Video contract (session D) ──────────────────────────────────────────────
 * `/marketing/employee/<job>.mp4` (muted loop) + `/marketing/employee/<job>.jpg` poster, job ids
 * below. Every other site language has its own render with translated on-screen text in
 * `/marketing/employee/<locale>/` (marketing/landing-videos, "Other languages"); a missing
 * translated file falls back to the English one. The video only gets its `src` once the card is
 * on screen and never under reduced motion (the poster shows instead). A missing video falls back
 * to the poster; a missing poster falls back to a drawn tile (job icon on the stage colour), so
 * the card never shows a broken image.
 *
 * ── Jobs → skills explorer contract (session B) ─────────────────────────────
 * "See all N skills" links to the URL hash `#skills-<job>` (e.g. `#skills-ads`).
 *   - The explorer is `<section id="skills">` and, on mount and on every `hashchange`, reads
 *     `location.hash`; if it matches `/^#skills-([a-z]+)$/` and the id is one of its jobs, it
 *     selects that job chip. It must not render elements with the ids `skills-<job>`.
 *   - Here, on a page that has `#skills`, the click sets `location.hash` (which fires
 *     `hashchange`; we dispatch one ourselves when the hash is already the same) and scrolls to
 *     `#skills`. On a page without the explorer the link opens `/features#skills-<job>`.
 * Job ids are the spec §6 ids: sales, followups, social, ads, studio, operations.
 */

export const EMPLOYEE_JOBS = [
  'sales',
  'followups',
  'social',
  'ads',
  'studio',
  'operations',
] as const;
export type EmployeeJob = (typeof EMPLOYEE_JOBS)[number];

/**
 * Skills per job (docs/landing/skills-inventory.md). When session B's `skills-data.ts` lands,
 * replace this with counts from that list so the number follows the data.
 */
const SKILL_COUNTS: Record<EmployeeJob, number> = {
  sales: 25,
  followups: 10,
  social: 14,
  ads: 13,
  studio: 10,
  operations: 17,
};

const ICONS: Record<EmployeeJob, Icon> = {
  sales: IconBrandWhatsapp,
  followups: IconCalendarRepeat,
  social: IconPhotoHeart,
  ads: IconSpeakerphone,
  studio: IconCamera,
  operations: IconBuildingFactory2,
};

const cap = (j: EmployeeJob) => j.charAt(0).toUpperCase() + j.slice(1);
const jobKey = (j: EmployeeJob, part: string) =>
  `empJob${cap(j)}${part}` as LandingKey;

function JobMedia({ job }: { job: EmployeeJob }) {
  const { reducedMotion, locale } = useMkt();
  // Translated render first; English if that file is missing.
  const [lang, setLang] = useState<string>(locale);
  useEffect(() => setLang(locale), [locale]);
  const dir = lang === 'en' ? '' : `${lang}/`;
  /** Switches to the English file; false when already on it. */
  const fallBack = (): boolean => {
    if (lang === 'en') return false;
    setLang('en');
    return true;
  };
  const [boxRef, inView] = useInView<HTMLDivElement>({ threshold: 0.4 });
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoOk, setVideoOk] = useState(true);
  const [posterOk, setPosterOk] = useState(true);
  const posterRef = useRef<HTMLImageElement>(null);
  // A 404 can happen before hydration, when onError is not attached yet: check once on mount.
  useEffect(() => {
    const img = posterRef.current;
    if (img && img.complete && img.naturalWidth === 0 && !fallBack())
      setPosterOk(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-check when the file changes
  }, [dir]);
  const [videoReady, setVideoReady] = useState(false);
  useEffect(() => setVideoReady(false), [dir]);
  const FallbackIcon = ICONS[job];

  const wantVideo = !reducedMotion && videoOk;
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (wantVideo && inView) setArmed(true);
  }, [wantVideo, inView]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !armed) return;
    if (inView && wantVideo) void v.play().catch(() => {});
    else v.pause();
  }, [armed, inView, wantVideo]);

  return (
    <div ref={boxRef} className="mkt-emp-job-media" aria-hidden="true">
      <span className="mkt-emp-job-fallback">
        <FallbackIcon size={44} stroke={1.4} />
      </span>
      {posterOk ? (
        <img
          ref={posterRef}
          key={dir}
          src={`/marketing/employee/${dir}${job}.jpg`}
          alt=""
          width={1080}
          height={1080}
          loading="lazy"
          decoding="async"
          className="mkt-emp-job-poster"
          onError={() => {
            if (!fallBack()) setPosterOk(false);
          }}
        />
      ) : null}
      {wantVideo && armed ? (
        <video
          ref={videoRef}
          key={dir}
          className="mkt-emp-job-video"
          data-ready={videoReady ? '' : undefined}
          src={`/marketing/employee/${dir}${job}.mp4`}
          muted
          loop
          playsInline
          autoPlay
          preload="metadata"
          disablePictureInPicture
          tabIndex={-1}
          onPlaying={() => setVideoReady(true)}
          onError={() => {
            if (!fallBack()) setVideoOk(false);
          }}
        />
      ) : null}
    </div>
  );
}

export default function Jobs() {
  const { t, page, scrollToId } = useMkt();
  const hasExplorer = page === 'home' || page === 'features';

  const goToSkills =
    (job: EmployeeJob) => (e: MouseEvent<HTMLAnchorElement>) => {
      if (!document.getElementById('skills')) return; // let the link open /features#skills-<job>
      e.preventDefault();
      const hash = `#skills-${job}`;
      if (window.location.hash === hash)
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      else window.location.hash = hash;
      scrollToId('skills');
    };

  return (
    <Section id="jobs" labelledBy="mkt-h-jobs" className="mkt-emp-jobs">
      <Container>
        <header className="mkt-emp-head">
          <h2 id="mkt-h-jobs" className="mkt-h2 mkt-emp-h2">
            {t('empJobsTitle')}
          </h2>
          <p className="mkt-lead mkt-emp-lead">{t('empJobsLead')}</p>
          <p className="mkt-emp-swipe" aria-hidden="true">
            {t('empJobsSwipe')} <span>→</span>
          </p>
        </header>
      </Container>

      <ul className="mkt-list mkt-emp-job-row">
        {EMPLOYEE_JOBS.map((job) => {
          const titleId = `mkt-emp-job-${job}`;
          return (
            <li key={job} className="mkt-emp-job" aria-labelledby={titleId}>
              <JobMedia job={job} />
              <div className="mkt-emp-job-body">
                <h3 id={titleId} className="mkt-h3 mkt-emp-job-title">
                  {t(jobKey(job, 'Title'))}
                </h3>
                <p className="mkt-emp-job-desc">{t(jobKey(job, 'Desc'))}</p>
                <p className="mkt-emp-job-first">
                  <span className="mkt-emp-job-first-label">
                    {t('empJobFirst')}
                  </span>
                  {t(jobKey(job, 'First'))}
                </p>
                <ul className="mkt-list mkt-emp-job-skills">
                  {[1, 2, 3].map((n) => (
                    <li key={n}>{t(jobKey(job, String(n)))}</li>
                  ))}
                </ul>
                <a
                  className="mkt-emp-job-all"
                  href={
                    hasExplorer
                      ? `#skills-${job}`
                      : `${NAV_PATHS.features}#skills-${job}`
                  }
                  onClick={goToSkills(job)}
                >
                  {t('empJobSeeAll').replace('{n}', String(SKILL_COUNTS[job]))}
                  <IconArrowRight
                    size={16}
                    stroke={2}
                    aria-hidden="true"
                    className="mkt-flip-rtl"
                  />
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
