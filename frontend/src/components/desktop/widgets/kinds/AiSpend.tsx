'use client';

import { IconAlertTriangle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAiSpend } from '../data';
import { CountUp, Ring } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, fmtCompact } from './shared';
import classes from '../widgets.module.css';

/** Credits only, never money (same rule as the header AI credits widget). */
export function AiSpendWidget({ size }: WidgetProps) {
  const { t } = useT();
  const q = useAiSpend();
  const d = q.data;
  const limited = d?.quotaTotal != null;
  // The ring shows how much is LEFT, so green = plenty.
  const leftPct = limited ? Math.max(0, 100 - (d?.usedPct ?? 0)) : 100;

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {d && (
        <div className={classes.split} style={size === 'large' ? { flexDirection: 'column', justifyContent: 'center' } : undefined}>
          {size !== 'small' && (
            <Ring pct={leftPct} size={size === 'large' ? 168 : 112} tone="var(--color-series-5)">
              <div className={classes.heroSmall} style={{ fontSize: 22 }}>
                {limited ? fmtCompact(Math.round(d.remaining ?? 0)) : '∞'}
              </div>
              <div className={classes.sub}>{limited ? t('webDesktopWidgets.aiSpend.leftWord') : t('webDesktopWidgets.aiSpend.noLimit')}</div>
            </Ring>
          )}
          <div className={size === 'small' ? classes.stack : undefined} style={size === 'small' ? undefined : { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, alignItems: size === 'large' ? 'center' : 'flex-start' }}>
            <div className={classes.label}>{t('webDesktopWidgets.aiSpend.today')}</div>
            <div className={classes.hero}>
              <CountUp value={Math.round(d.today * 10) / 10} />
            </div>
            <div className={classes.sub}>
              {t('webDesktopWidgets.aiSpend.month')} <span className={classes.num}>{fmtCompact(Math.round(d.month))}</span> {t('webDesktopWidgets.aiSpend.credits')}
            </div>
            {(d.warning || d.exhausted) && (
              <span className={`${classes.pill} ${d.exhausted ? classes.toneDanger : classes.toneWarning}`} style={{ alignSelf: size === 'large' ? 'center' : 'flex-start' }}>
                <IconAlertTriangle size={12} /> {t(d.exhausted ? 'webDesktopWidgets.aiSpend.out' : 'webDesktopWidgets.aiSpend.low')}
              </span>
            )}
          </div>
        </div>
      )}
    </Loadable>
  );
}
