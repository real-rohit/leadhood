'use client';

import { IconBuildingFactory2 } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useFactoryToday } from '../data';
import { CountUp, Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, heroSize } from './shared';
import { FitList } from '../FitList';
import classes from '../widgets.module.css';

type Tone = 'toneInfo' | 'toneSuccess' | 'toneWarning' | 'toneDanger' | 'toneCaution';

/** The factory floor today: FMS slips due, late and blocked, and stock running low. Counts only. */
export function FactoryWidget({ size }: WidgetProps) {
  const { t } = useT();
  const q = useFactoryToday();
  const d = q.data;
  const tiles: { key: string; label: AppKey; value: number; tone: Tone }[] = d
    ? [
        { key: 'due', label: 'webDesktopWidgets.factory.due', value: d.dueToday, tone: 'toneInfo' },
        { key: 'late', label: 'webDesktopWidgets.factory.late', value: d.late, tone: d.late > 0 ? 'toneDanger' : 'toneSuccess' },
        { key: 'blocked', label: 'webDesktopWidgets.factory.blocked', value: d.blocked, tone: d.blocked > 0 ? 'toneWarning' : 'toneSuccess' },
        ...(d.lowStock !== null
          ? [{ key: 'stock', label: 'webDesktopWidgets.factory.lowStock' as AppKey, value: d.lowStock, tone: (d.lowStock > 0 ? 'toneCaution' : 'toneSuccess') as Tone }]
          : [{ key: 'done', label: 'webDesktopWidgets.factory.done' as AppKey, value: d.doneToday, tone: 'toneSuccess' as Tone }]),
      ]
    : [];
  const quiet = !!d && d.dueToday + d.late + d.blocked + d.doneToday + (d.lowStock ?? 0) === 0;
  const shown = size === 'medium' ? tiles.slice(0, 3) : tiles;

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} rows={3}>
      {quiet ? (
        <Empty icon={<IconBuildingFactory2 size={22} />} text={t('webDesktopWidgets.factory.empty')} tone="neutral" />
      ) : size === 'small' ? (
        <div className={classes.stack}>
          <div className={classes.label}>{t('webDesktopWidgets.factory.due')}</div>
          <div className={classes.hero} style={heroSize(52)}>
            <CountUp value={d?.dueToday ?? 0} />
          </div>
          {(d?.blocked ?? 0) > 0 ? (
            <span className={`${classes.pill} ${classes.toneWarning} ${classes.stackFoot}`} style={{ alignSelf: 'flex-start' }}>
              <span className={classes.num}>{d?.blocked}</span> {t('webDesktopWidgets.factory.blocked')}
            </span>
          ) : (
            (d?.late ?? 0) > 0 && (
              <span className={`${classes.pill} ${classes.toneDanger} ${classes.stackFoot}`} style={{ alignSelf: 'flex-start' }}>
                <span className={classes.num}>{d?.late}</span> {t('webDesktopWidgets.factory.late')}
              </span>
            )
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
          <div className={`${classes.tiles} ${size === 'large' ? classes.tilesTwo : ''}`}>
            {shown.map((tile) => (
              <div key={tile.key} className={classes.tile}>
                <div className={`${classes.tileLabel} ${classes[tile.tone]}`}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{t(tile.label)}</span>
                </div>
                <div className={classes.tileValue} style={size === 'large' ? { fontSize: 40 } : undefined}>
                  <CountUp value={tile.value} />
                </div>
              </div>
            ))}
          </div>
          {size === 'large' && (d?.blockedSteps.length ?? 0) > 0 && (
            <FitList total={d!.blockedSteps.length} more={(n) => t('webDesktopWidgets.tasks.more', { n })}>
              {d!.blockedSteps.map((s) => (
                <li key={s.stepId} className={classes.row} data-testid="factory-step">
                  <span className={`${classes.dot} ${classes.toneWarning}`} />
                  <span className={classes.rowTitle}>{s.name}</span>
                  <span className={`${classes.pill} ${classes.toneWarning}`}>
                    <span className={classes.num}>{s.count}</span> {t('webDesktopWidgets.factory.blocked')}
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
