'use client';

import { useEffect, useState } from 'react';
import { browserApiBase } from '@/lib/site-public';
import { useLandingI18n } from '@/i18n/landing';

type PublicVideo = {
  title: string;
  description: string | null;
  chapter: string;
  durationSeconds: number | null;
  videoUrl: string | null;
  posterUrl: string | null;
};

type PublicGuideList = { features?: { featureKey: string; videos: PublicVideo[] }[] };

const duration = (s: number | null) => (s && s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');

/**
 * "Watch how it works" on a feature page: the web guide videos of the given feature keys
 * (GET /guide-videos/public, no sign-in), in the site language with English fallback. The
 * section is not shown at all until at least one video exists (Super Admin → Guide videos).
 */
export function TopicVideos({ featureKeys }: { featureKeys: string[] }) {
  const { appLanguage } = useLandingI18n();
  const [videos, setVideos] = useState<PublicVideo[]>([]);
  const keys = featureKeys.join(',');

  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ featureKey: keys, platform: 'web', language: appLanguage });
    fetch(`${browserApiBase()}/guide-videos/public?${q.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: PublicGuideList | null) => {
        if (cancelled) return;
        const list = (body?.features ?? []).flatMap((f) => f.videos ?? []).filter((v) => v.videoUrl);
        setVideos(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [keys, appLanguage]);

  if (!videos.length) return null;
  return (
    <section className="mkt-legal-section">
      <h2>Watch how it works</h2>
      <p>Short videos of the real screens, step by step.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 16 }}>
        {videos.map((v, i) => (
          <figure key={`${v.videoUrl}-${i}`} style={{ margin: 0 }}>
            <video
              src={v.videoUrl ?? undefined}
              poster={v.posterUrl ?? undefined}
              controls
              preload="none"
              playsInline
              style={{ width: '100%', borderRadius: 12, background: 'var(--mkt-stage)', aspectRatio: '16 / 9' }}
            />
            <figcaption style={{ marginTop: 6 }}>
              <strong translate="no">{v.title}</strong>
              {v.durationSeconds ? <span translate="no"> · {duration(v.durationSeconds)}</span> : null}
              {v.description ? (
                <span translate="no" style={{ display: 'block', opacity: 0.8, fontSize: '0.92em' }}>
                  {v.description}
                </span>
              ) : null}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
