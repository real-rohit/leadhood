'use client';

import { IconPhoneOff } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCallsToday } from '../data';
import { CountUp, Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, talkTime, heroSize } from './shared';
import { FitList } from '../FitList';
import classes from '../widgets.module.css';

/** Connected share in whole percent; null when the phone log has not said which calls connected. */
export function connectedPct(calls: number, connected: number | undefined): number | null {
  if (!calls || connected === undefined || connected === null) return null;
  // Connected comes from the phone log (every call), calls from the CRM: never show over 100 %.
  return Math.min(100, Math.round((connected / calls) * 100));
}

/** Today's calls: how many, how many connected, talk time; large lists each agent. */
export function CallsWidget({ size }: WidgetProps) {
  const { t, locale } = useT();
  const q = useCallsToday();
  const tot = q.data?.totals;
  const calls = tot?.callsCount ?? 0;
  const pct = connectedPct(calls, tot?.connectedCallsCount);
  const agents = [...(q.data?.agents ?? [])].filter((a) => a.callsCount > 0).sort((a, b) => b.callsCount - a.callsCount);
  const pctText = (p: number | null) => (p === null ? '–' : `${p}%`);

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} rows={3}>
      {calls === 0 ? (
        <Empty icon={<IconPhoneOff size={22} />} text={t('webDesktopWidgets.calls.empty')} tone="neutral" />
      ) : size === 'small' ? (
        <div className={classes.stack}>
          <div className={classes.label}>{t('webDesktopWidgets.calls.calls')}</div>
          <div className={classes.hero} style={heroSize(52)}>
            <CountUp value={calls} />
          </div>
          <span className={`${classes.sub} ${classes.stackFoot}`}>
            <span className={classes.num}>{pctText(pct)}</span> {t('webDesktopWidgets.calls.connected')}
          </span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
          <div className={classes.tiles}>
            <div className={classes.tile}>
              <div className={`${classes.tileLabel} ${classes.toneInfo}`}>{t('webDesktopWidgets.calls.calls')}</div>
              <div className={classes.tileValue}>
                <CountUp value={calls} />
              </div>
            </div>
            <div className={classes.tile}>
              <div className={`${classes.tileLabel} ${classes.toneSuccess}`}>{t('webDesktopWidgets.calls.connected')}</div>
              <div className={`${classes.tileValue} ${classes.num}`}>{pctText(pct)}</div>
            </div>
            <div className={classes.tile}>
              <div className={`${classes.tileLabel} ${classes.toneCaution}`}>{t('webDesktopWidgets.calls.talk')}</div>
              <div className={`${classes.tileValue} ${classes.num}`} style={{ fontSize: 20 }}>
                {talkTime(tot?.totalDurationSeconds ?? 0, locale)}
              </div>
            </div>
          </div>
          {size === 'large' && (
            <FitList total={agents.length} more={(n) => t('webDesktopWidgets.tasks.more', { n })}>
              {agents.slice(0, 8).map((a) => (
                <li key={a.agentId} className={classes.row} data-testid="calls-agent">
                  <span className={classes.rowTitle}>{a.agentName}</span>
                  <span className={classes.rowMeta}>
                    <span className={classes.num}>{a.callsCount}</span> · {pctText(connectedPct(a.callsCount, a.connectedCallsCount))} · {talkTime(a.totalDurationSeconds, locale)}
                  </span>
                </li>
              ))}
            </FitList>
          )}
        </div>
      )}
    </Loadable>
  );
}
