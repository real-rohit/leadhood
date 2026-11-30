'use client';

import { IconCalendarCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useFollowupsToday } from '../data';
import { CountUp, Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, heroSize } from './shared';
import { FitList } from '../FitList';
import classes from '../widgets.module.css';

/**
 * Follow-ups due today and late; large adds the leads to call back. The counts and the rows come
 * from one list (the Follow-ups page's Today view, one row per lead), so they always agree.
 */
export function FollowUpsWidget({ size }: WidgetProps) {
  const { t, locale } = useT();
  const big = size === 'large';
  const s = useFollowupsToday();
  const list = s;
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  // "Now" = when the list was fetched (it refetches every minute), so render stays pure.
  const isLate = (iso: string) => new Date(iso).getTime() < list.dataUpdatedAt;
  const rows = list.data ?? [];
  const late = rows.filter((f) => isLate(f.dueAt)).length;
  const today = rows.length - late;

  return (
    <Loadable loading={s.isLoading} error={s.isError} retry={() => void s.refetch()} rows={3}>
      {today + late === 0 ? (
        <Empty icon={<IconCalendarCheck size={22} />} text={t('webDesktopWidgets.followups.empty')} />
      ) : size === 'small' ? (
        <div className={classes.stack}>
          <div className={classes.label}>{t('webDesktopWidgets.followups.due')}</div>
          <div className={classes.hero} style={heroSize(52)}>
            <CountUp value={today + late} />
          </div>
          {late > 0 && (
            <span className={`${classes.pill} ${classes.toneDanger} ${classes.stackFoot}`} style={{ alignSelf: 'flex-start' }}>
              <span className={classes.num}>{late}</span> {t('webDesktopWidgets.followups.late')}
            </span>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
          <div className={`${classes.tiles} ${classes.tilesTwo}`}>
            <div className={classes.tile}>
              <div className={`${classes.tileLabel} ${classes.toneWarning}`}>{t('webDesktopWidgets.followups.today')}</div>
              <div className={classes.tileValue} style={{ fontSize: 40 }}>
                <CountUp value={today} />
              </div>
            </div>
            <div className={classes.tile}>
              <div className={`${classes.tileLabel} ${late > 0 ? classes.toneDanger : classes.toneSuccess}`}>{t('webDesktopWidgets.followups.late')}</div>
              <div className={classes.tileValue} style={{ fontSize: 40 }}>
                <CountUp value={late} />
              </div>
            </div>
          </div>
          {big && (
            <FitList total={(list.data ?? []).length} more={(n) => t('webDesktopWidgets.tasks.more', { n })}>
              {(list.data ?? []).slice(0, 8).map((f) => (
                <li key={f.id} className={classes.row} data-testid="followup-row">
                  <span className={`${classes.dot} ${isLate(f.dueAt) ? classes.toneDanger : classes.toneWarning}`} />
                  <span className={classes.rowTitle}>{f.lead?.name || f.lead?.phone || ''}</span>
                  {isLate(f.dueAt) ? (
                    <span className={`${classes.pill} ${classes.toneDanger}`}>{t('webDesktopWidgets.followups.late')}</span>
                  ) : (
                    <span className={classes.rowMeta}>{time(f.dueAt)}</span>
                  )}
                </li>
              ))}
            </FitList>
          )}
        </div>
      )}
    </Loadable>
  );
}
