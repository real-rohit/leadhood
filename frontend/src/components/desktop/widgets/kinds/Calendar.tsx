'use client';

import { useEffect, useState } from 'react';
import { IconSun } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useCalendarToday } from '../data';
import { itemTitle } from '@/components/calendar/calendarLabels';
import { seriesFor, seriesVar } from '@/components/calendar/calendarUtils';
import type { CalendarItem } from '@/components/calendar/calendarTypes';
import { Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, heroSize } from './shared';
import { FitList } from '../FitList';
import classes from '../widgets.module.css';

export function CalendarWidget({ size }: WidgetProps) {
  const { t, locale } = useT();
  const q = useCalendarToday();
  const rows = q.data ?? [];
  // Re-check every minute which items are still ahead.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, []);
  const upcoming = rows.filter((r) => !r.done && new Date(r.dueAt).getTime() >= now - 15 * 60_000);
  const list = upcoming.length ? upcoming : rows;
  const limit = 10;
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const label = (r: (typeof rows)[number]) => itemTitle(t, r as CalendarItem);
  const dayNum = new Date().getDate();
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date());

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} rows={3}>
      {size === 'small' ? (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 2 }}>
          <div className={`${classes.label} ${classes.toneDanger}`} style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}>{weekday}</div>
          <div className={classes.hero} style={{ ...heroSize(56), fontWeight: 300 }}>{dayNum}</div>
          <div className={classes.sub} style={{ marginTop: 'auto' }}>
            {list[0] ? (
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}>
                <span className={classes.bar} style={{ background: 'var(--color-brand-whatsapp)', height: 14 }} />
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  {list[0].allDay ? '' : `${time(list[0].dueAt)} · `}{list[0].leadName ?? label(list[0])}
                </span>
              </span>
            ) : (
              t('webDesktopWidgets.calendar.empty')
            )}
          </div>
        </div>
      ) : rows.length === 0 ? (
        <Empty icon={<IconSun size={22} />} text={t('webDesktopWidgets.calendar.empty')} />
      ) : (
        <FitList total={list.length} more={(n) => t('webDesktopWidgets.tasks.more', { n })}>
          {list.slice(0, limit).map((r) => (
            <li key={r.id} className={classes.row}>
              <span
                className={classes.bar}
                style={{ background: seriesVar(seriesFor(r, 'type')) }}
                title={t(`webCalendar.type.${r.type}` as AppKey)}
              />
              <span className={classes.rowText}>
                <span className={classes.rowTitle}>{r.leadName ?? label(r)}</span>
                {r.leadName && <span className={classes.rowSub}>{label(r)}</span>}
              </span>
              <span className={classes.rowMeta}>{r.allDay ? t('webCalendar.allDay') : time(r.dueAt)}</span>
            </li>
          ))}
        </FitList>
      )}
    </Loadable>
  );
}
