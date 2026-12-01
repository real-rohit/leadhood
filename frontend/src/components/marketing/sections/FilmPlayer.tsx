'use client';

import '@/app/marketing-sections/film.css';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { IconPlayerPlayFilled } from '@tabler/icons-react';
import type { LandingKey } from '@/i18n/landing';
import { cx } from '../config';
import { useMkt } from '../context';
import type { FilmHandle } from '../context';
import type { ImgDef } from '../crops';
import { Container, Section, SectionHeader } from '../primitives';

export interface FilmChapter {
  key: LandingKey;
  /** Start, in seconds. */
  at: number;
}

/** The landing text keys one film section reads. */
export interface FilmKeys {
  kicker?: LandingKey;
  title: LandingKey;
  lead: LandingKey;
  play: LandingKey;
  duration: LandingKey;
  desc: LandingKey;
  chaptersLabel: LandingKey;
}

export interface FilmPlayerProps {
  /** Section id (the scroll target), e.g. `film`. */
  id: string;
  src: string;
  poster: ImgDef;
  chapters: readonly FilmChapter[];
  keys: FilmKeys;
  /** Filled with `{ play }` while mounted, so a pill elsewhere can start the film. */
  handle: RefObject<FilmHandle | null>;
  className?: string;
}

/** Registers the film handle. Kept outside the component so the ref is written here. */
function registerFilm(ref: RefObject<FilmHandle | null>, handle: FilmHandle | null) {
  ref.current = handle;
}

/** True while any film on the page is playing (two films share the house lights). */
function anyFilmPlaying(): boolean {
  return Array.from(document.querySelectorAll<HTMLVideoElement>('.mkt-film-video')).some(
    (v) => !v.paused && !v.ended,
  );
}

/**
 * A film section. Click-to-load: the video has no `src` until someone asks for it, so no video
 * bytes are requested before a click. House lights dim the page while it plays; Esc, pause, end
 * or scrolling the film out of view restores them. Starting one film pauses any other.
 */
export default function FilmPlayer({ id, src, poster, chapters, keys, handle, className }: FilmPlayerProps) {
  const { t, setHouseLights } = useMkt();
  const videoRef = useRef<HTMLVideoElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const loadedRef = useRef(false);
  const [started, setStarted] = useState(false);
  const headingId = `mkt-h-${id}`;

  const play = useCallback(
    (at = 0) => {
      const v = videoRef.current;
      if (!v) return;
      if (!loadedRef.current) {
        v.src = src;
        v.preload = 'auto';
        loadedRef.current = true;
      }
      setStarted(true);
      if (at > 0) v.currentTime = at;
      void v.play().catch(() => {});
    },
    [src],
  );

  useEffect(() => {
    registerFilm(handle, { play: (at?: number) => play(at ?? 0) });
    return () => registerFilm(handle, null);
  }, [handle, play]);

  // Restore the page when the film leaves the screen or Esc is pressed while it plays.
  useEffect(() => {
    const section = sectionRef.current;
    const video = videoRef.current;
    if (!section || !video) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting && !video.paused) video.pause();
      },
      { threshold: 0.2 },
    );
    io.observe(section);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !video.paused) video.pause();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      io.disconnect();
      document.removeEventListener('keydown', onKey);
      setHouseLights(false);
    };
  }, [setHouseLights]);

  const onPlay = () => {
    const self = videoRef.current;
    document.querySelectorAll<HTMLVideoElement>('.mkt-film-video').forEach((v) => {
      if (v !== self && !v.paused) v.pause();
    });
    setHouseLights(true);
  };
  const onStop = () => setHouseLights(anyFilmPlaying());

  return (
    <Section id={id} labelledBy={headingId} className={cx('mkt-film', className)} ref={sectionRef}>
      <Container>
        <SectionHeader id={headingId} kicker={keys.kicker ? t(keys.kicker) : undefined} title={t(keys.title)} lead={t(keys.lead)} />
        <div className="mkt-film-frame">
          <div className="mkt-film-screen">
            <video
              ref={videoRef}
              className="mkt-film-video"
              controls
              playsInline
              preload="none"
              width={poster.w}
              height={poster.h}
              poster={poster.src}
              aria-label={t(keys.title)}
              onPlay={onPlay}
              onPause={onStop}
              onEnded={onStop}
            />
            {!started && (
              <button type="button" className="mkt-film-poster" onClick={() => play(0)}>
                <img src={poster.src} alt="" width={poster.w} height={poster.h} loading="lazy" decoding="async" />
                <span className="mkt-film-play" aria-hidden>
                  <IconPlayerPlayFilled size={26} />
                </span>
                <span className="mkt-film-label">{t(keys.play)}</span>
              </button>
            )}
          </div>
        </div>
        <div className="mkt-film-meta">
          <p className="mkt-film-duration">{t(keys.duration)}</p>
          <p className="mkt-film-desc">{t(keys.desc)}</p>
        </div>
        <nav aria-label={t(keys.chaptersLabel)} className="mkt-film-chapters">
          <ul className="mkt-list">
            {chapters.map((c) => (
              <li key={c.key}>
                <button type="button" className="mkt-film-chip" onClick={() => play(c.at)}>
                  {t(c.key)}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </Container>
    </Section>
  );
}
