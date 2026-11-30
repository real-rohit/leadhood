'use client';

import { useRef } from 'react';
import { IconFilter } from '@tabler/icons-react';
import { BarChart, Bar, Cell, ResponsiveContainer, XAxis } from 'recharts';
import { useT } from '@/i18n/app';
import { useTodaySnapshot } from '../data';
import { CountUp, Empty } from '../primitives';
import { motionSeconds, useFirstEntrance } from '../motion';
import type { WidgetProps } from '../types';
import { Loadable, fmtCompact, heroSize } from './shared';
import { useFitRows } from '../FitList';
import classes from '../widgets.module.css';

const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `var(--color-series-${n})`);

/** Won stages green, lost red, the rest the chart series in order. */
export function stageColor(kind: string, index: number) {
  if (/won|customer|closed_won/i.test(kind)) return 'var(--color-status-success-fg)';
  if (/lost|closed_lost|junk/i.test(kind)) return 'var(--color-status-danger-fg)';
  return SERIES[index % SERIES.length];
}

/**
 * Bar length on a square-root scale: the first stage is often 40× the next (61.8K new leads vs
 * 1.4K contacted), and on a straight scale every later stage shrank to a dot. The counts beside
 * the bars stay exact; the order of lengths is kept.
 */
export function barWidth(count: number, max: number) {
  return Math.max(4, Math.sqrt(Math.max(0, count) / Math.max(1, max)) * 100);
}

export function FunnelWidget({ size }: WidgetProps) {
  const { t } = useT();
  const enter = useFirstEntrance('funnel');
  const rowsRef = useRef<HTMLDivElement>(null);
  const q = useTodaySnapshot();
  const stages = (q.data?.pipeline ?? []).filter((s) => !/lost|junk/i.test(s.kind));
  const total = stages.reduce((s, x) => s + x.count, 0);
  const max = Math.max(1, ...stages.map((s) => s.count));
  // every stage that fits: big cards (2560 / 4K) show more, useFitRows hides what does not fit
  const limit = stages.length;
  // stage names may wrap: show the stages that fit whole (no "+N more" line in a funnel)
  const listed = Math.min(stages.length, limit);
  useFitRows(rowsRef, listed, listed, false);

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} rows={4}>
      {total === 0 ? (
        <Empty icon={<IconFilter size={22} />} text={t('webDesktopWidgets.funnel.emptyAction')} tone="neutral" />
      ) : size === 'small' ? (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 6 }}>
          <div className={classes.chart}>
            <ResponsiveContainer width="100%" height="100%">
              {/* No axes, no grid: rounded bars only. */}
              <BarChart data={stages} margin={{ top: 2, right: 0, bottom: 0, left: 0 }} barCategoryGap="22%">
                <XAxis dataKey="name" hide />
                <Bar
                  dataKey="count"
                  radius={[5, 5, 5, 5]}
                  minPointSize={4}
                  isAnimationActive={enter}
                  animationDuration={Math.round(motionSeconds('spatialSlow') * 1000)}
                  animationEasing="ease-out"
                >
                  {stages.map((s, i) => (
                    <Cell key={s.id} fill={stageColor(s.kind, i)} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span className={classes.heroSmall}>
              <CountUp value={total} format={fmtCompact} />
            </span>
            <span className={classes.sub}>{t('webDesktopWidgets.funnel.total', { n: '' }).trim()}</span>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
          {size !== 'medium' && (
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
              <span className={classes.hero} style={heroSize(34)}>
                <CountUp value={total} format={fmtCompact} />
              </span>
              <span className={classes.label}>{t('webDesktopWidgets.funnel.total', { n: '' }).trim()}</span>
            </div>
          )}
          <div ref={rowsRef} className={classes.funnelRows} style={size === 'medium' ? undefined : { justifyContent: 'flex-start', gap: 12 }}>
            {stages.slice(0, limit).map((s, i) => (
              <div key={s.id} className={classes.funnelRow} data-fit-row="true">
                <span className={classes.funnelName}>{s.name}</span>
                <div className={classes.funnelTrack}>
                  <div
                    className={`${classes.funnelBar} ${enter ? classes.funnelBarEnter : ''}`}
                    style={{ width: `${barWidth(s.count, max)}%`, background: stageColor(s.kind, i), animationDelay: `calc(var(--motion-stagger-step) * ${i})` }}
                  />
                </div>
                <span className={classes.funnelCount}>{fmtCompact(s.count)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Loadable>
  );
}
