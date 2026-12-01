'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Panel } from '@/components/command-center/parts';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import api from '@/utils/api';
import { EM_KEY, type EmDayList, type EmProgress, type EmStage } from './types';

const STAGE_KEY: Record<EmStage, AppKey> = {
  plan: 'webMorningEm.stage.plan',
  report: 'webMorningEm.stage.report',
  mistakes: 'webMorningEm.stage.mistakes',
  training: 'webMorningEm.stage.training',
  score: 'webMorningEm.stage.score',
};

/** "Step 2 of 5 · Yesterday's report": where a member who has not finished is right now. */
export function emProgressLabel(t: AppT, p: EmProgress | undefined): string {
  if (!p || !p.stages.length) return t('webMorningEm.open');
  if (!p.stage || p.reached === 0) return t('webMorningEm.dash.opened');
  return t('webMorningEm.dash.stepOf', { i: p.reached, n: p.stages.length, stage: t(STAGE_KEY[p.stage]) });
}

/** One block per stage of the member's EM, filled up to the stage they reached. */
export function EmSteps({ progress, tone }: { progress?: EmProgress; tone: 'done' | 'open' | 'none' }) {
  const total = progress?.stages.length || 5;
  const reached = tone === 'done' ? total : tone === 'none' ? 0 : (progress?.reached ?? 0);
  return (
    <div className="cc-em-steps" data-tone={tone} aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} data-on={i < reached ? '' : undefined} />
      ))}
    </div>
  );
}

type Row = {
  userId: string;
  name: string;
  tone: 'done' | 'open' | 'none';
  label: string;
  progress?: EmProgress;
  flagged: boolean;
  lastAt: string | null;
};

/**
 * Today's Morning EM on the home dashboard (owner / admin): who has done it, who has not opened it
 * and how far the others are. Renders nothing when the EM is off or set for nobody.
 */
export function EmTodayPanel({ delay = 0 }: { delay?: number }) {
  const { t, locale } = useT();
  const router = useRouter();
  const q = useQuery({
    queryKey: [...EM_KEY, 'home-today'],
    queryFn: () => api.get<EmDayList>('/morning-em/sessions'),
    refetchInterval: 60_000,
    retry: false,
  });
  const data = q.data;
  if (!data || data.enabled === false) return null;

  const rows: Row[] = [
    ...(data.pending ?? []).map((m) => ({
      userId: m.userId,
      name: m.name || '—',
      tone: 'none' as const,
      label: t('webMorningEm.dash.notOpened'),
      flagged: false,
      lastAt: null,
    })),
    ...data.sessions.map((s) => ({
      userId: s.userId,
      name: s.name || '—',
      tone: s.status === 'open' ? ('open' as const) : ('done' as const),
      label:
        s.status === 'done'
          ? s.score == null
            ? t('webMorningEm.done')
            : t('webMorningEm.dash.doneScore', { score: s.score })
          : s.status === 'skipped'
            ? t('webMorningEm.day.skipped')
            : emProgressLabel(t, s.progress),
      progress: s.progress,
      flagged: s.flagged,
      lastAt: s.status === 'open' ? (s.progress?.lastAt ?? null) : s.completedAt,
    })),
  ];
  if (!rows.length) return null;

  const order = { none: 0, open: 1, done: 2 } as const;
  rows.sort((a, b) => order[a.tone] - order[b.tone] || (a.progress?.reached ?? 0) - (b.progress?.reached ?? 0));
  const count = (tone: Row['tone']) => rows.filter((r) => r.tone === tone).length;
  const open = () => router.push('/dashboard/settings/morning-em?tab=day');
  const clock = (iso: string | null) => {
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) : '';
  };

  return (
    <Panel
      title={t('webMorningEm.dash.title')}
      className="cc-span-12"
      accent={count('none') + count('open') > 0 ? 'gold' : 'live'}
      delay={delay}
      right={
        <div className="cc-em-head">
          <div className="cc-panel-hint">{t('webMorningEm.dash.hint', { done: count('done'), total: rows.length })}</div>
          <button type="button" className="cc-btn" onClick={open}>
            {t('webMorningEm.dash.openTeam')}
          </button>
        </div>
      }
    >
      <div className="cc-em-counts cc-mono">
        <span data-tone="none">{t('webMorningEm.dash.cNotOpened', { n: count('none') })}</span>
        <span data-tone="open">{t('webMorningEm.dash.cOpen', { n: count('open') })}</span>
        <span data-tone="done">{t('webMorningEm.dash.cDone', { n: count('done') })}</span>
      </div>
      <div className="cc-em-grid">
        {rows.map((r) => (
          <div
            key={r.userId}
            className="cc-item cc-click cc-em-row"
            data-tone={r.tone}
            role="button"
            tabIndex={0}
            onClick={open}
            onKeyDown={(e) => e.key === 'Enter' && open()}
          >
            <div className="cc-item-main">
              <div className="cc-item-title">
                {r.name}
                {r.flagged ? <span className="cc-feed-tag cc-tone-alert cc-em-flag">{t('webMorningEm.flagged')}</span> : null}
              </div>
              <EmSteps progress={r.progress} tone={r.tone} />
              <div className="cc-item-sub">
                {r.label}
                {clock(r.lastAt) ? <span className="cc-mono"> · {clock(r.lastAt)}</span> : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}
