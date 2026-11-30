'use client';

import { IconMoodHappy } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useEscalationCounts } from '../data';
import { CountUp, Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, heroSize } from './shared';
import classes from '../widgets.module.css';

/** Customers waiting for a person: one big numeral (red while anyone waits), and who's on it. */
export function EscalationsWidget({ size }: WidgetProps) {
  const { t } = useT();
  const q = useEscalationCounts();
  const needs = q.data?.needs_agent ?? 0;
  const engaged = q.data?.agent_engaged ?? 0;

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {needs + engaged === 0 ? (
        <Empty icon={<IconMoodHappy size={22} />} text={t('webDesktopWidgets.escalations.empty')} />
      ) : size === 'small' ? (
        <div className={classes.stack}>
          <div className={`${classes.label} ${needs > 0 ? classes.toneDanger : classes.toneSuccess}`}>{t('webDesktopWidgets.escalations.needs')}</div>
          <div className={classes.hero} style={heroSize(52)}>
            <CountUp value={needs} />
          </div>
          {/* the footer belongs to the number: 12 px under it, not pinned to the card bottom (critique r2 #4) */}
          <div className={classes.sub} style={{ marginTop: 12 }}>
            {t('webDesktopWidgets.escalations.engaged')} · <span className={classes.num}>{engaged}</span>
          </div>
        </div>
      ) : (
        <div className={`${classes.tiles} ${classes.tilesTwo}`}>
          <div className={classes.tile}>
            <div className={`${classes.tileLabel} ${needs > 0 ? classes.toneDanger : classes.toneSuccess}`}>{t('webDesktopWidgets.escalations.needs')}</div>
            <div className={classes.tileValue} style={{ fontSize: 40 }}>
              <CountUp value={needs} />
            </div>
          </div>
          <div className={classes.tile}>
            <div className={`${classes.tileLabel} ${classes.toneInfo}`}>{t('webDesktopWidgets.escalations.engaged')}</div>
            <div className={classes.tileValue} style={{ fontSize: 40 }}>
              <CountUp value={engaged} />
            </div>
          </div>
        </div>
      )}
    </Loadable>
  );
}
