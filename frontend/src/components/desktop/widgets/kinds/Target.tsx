'use client';

import { IconTarget, IconTrophy } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { useTargetsToday, useTodaySnapshot } from '../data';
import { CountUp, Empty, Ring } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable } from './shared';
import classes from '../widgets.module.css';
import type { WorkTargetsProgress } from '@/services/work-targets.service';

/** Today's work-target progress: an agent sees their own row, a manager the whole team. */
export function sumTargets(p: WorkTargetsProgress | undefined, userId?: string) {
  const rows = (p?.agents ?? []).filter((a) => !userId || a.userId === userId);
  const pick = rows.length ? rows : p?.agents ?? [];
  const per = { calls: { done: 0, target: 0 }, tasks_completed: { done: 0, target: 0 } };
  for (const a of pick)
    for (const m of a.metrics ?? []) {
      const slot = per[m.metric as keyof typeof per];
      if (!slot) continue; // a metric this widget does not show
      slot.done += Number(m.actual) || 0;
      slot.target += Number(m.target) || 0;
    }
  const done = per.calls.done + per.tasks_completed.done;
  const target = per.calls.target + per.tasks_completed.target;
  return { done, target, pct: target > 0 ? (done / target) * 100 : 0, per };
}

export function TargetWidget({ size }: WidgetProps) {
  const { t } = useT();
  const me = useAuthStore((s) => s.userProfile);
  const q = useTargetsToday();
  const snap = useTodaySnapshot();
  const isAgent = me?.role === 'agent';
  const canSet = !isAgent;
  const sum = sumTargets(q.data, isAgent ? me?.id : undefined);
  const won = snap.data?.pulse.wonToday ?? 0;
  const ringSize = size === 'large' ? 188 : size === 'medium' ? 116 : 108;

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {sum.target === 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 6 }}>
          <Empty icon={<IconTarget size={22} />} text={t(canSet ? 'webDesktopWidgets.target.noneAction' : 'webDesktopWidgets.target.noneAgent')} tone="neutral" />
          <div className={`${classes.pill} ${classes.toneSuccess}`} style={{ alignSelf: 'center' }}>
            <IconTrophy size={12} stroke={2.4} /> {t('webDesktopWidgets.target.won', { n: won })}
          </div>
        </div>
      ) : (
        <div className={classes.split} style={size === 'large' ? { flexDirection: 'column', justifyContent: 'center' } : { justifyContent: size === 'small' ? 'center' : undefined }}>
          <Ring pct={sum.pct} size={ringSize}>
            <div className={size === 'large' ? classes.hero : classes.heroSmall}>
              <CountUp value={Math.round(sum.pct)} />
              <span style={{ fontSize: '0.55em', fontWeight: 600 }}>%</span>
            </div>
            {size === 'small' && <div className={classes.sub}>{t('webDesktopWidgets.target.of', { done: sum.done, target: sum.target })}</div>}
          </Ring>
          {size !== 'small' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, alignItems: size === 'large' ? 'center' : 'flex-start' }}>
              <div className={classes.label}>{t('webDesktopWidgets.target.of', { done: sum.done, target: sum.target })}</div>
              {sum.per.calls.target > 0 && (
                <div className={classes.sub}>
                  {t('webDesktopWidgets.target.calls')} <span className={classes.num}>{sum.per.calls.done}/{sum.per.calls.target}</span>
                </div>
              )}
              {sum.per.tasks_completed.target > 0 && (
                <div className={classes.sub}>
                  {t('webDesktopWidgets.target.tasks')} <span className={classes.num}>{sum.per.tasks_completed.done}/{sum.per.tasks_completed.target}</span>
                </div>
              )}
              <div className={`${classes.pill} ${classes.toneSuccess}`}>
                <IconTrophy size={12} stroke={2.4} /> {t('webDesktopWidgets.target.won', { n: won })}
              </div>
            </div>
          )}
        </div>
      )}
    </Loadable>
  );
}
