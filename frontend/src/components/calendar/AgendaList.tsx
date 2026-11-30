'use client';

import { useMemo, type CSSProperties } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { Badge, Text } from '@mantine/core';
import type { AppT } from '@/i18n/app';
import type { CalendarItem, ColourBy } from './calendarTypes';
import { dayKey, seriesFor, seriesVar } from './calendarUtils';
import { itemTitle, ownerLabel, timeFmt, typeLabel } from './calendarLabels';
import classes from './calendar.module.css';

export function AgendaList(props: {
  days: Dayjs[];
  items: CalendarItem[];
  colourBy: ColourBy;
  locale: string;
  t: AppT;
  onOpen: (item: CalendarItem, rect: DOMRect) => void;
}) {
  const { days, items, colourBy, locale, t } = props;
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const it of items) {
      const k = dayKey(it.startAt);
      const list = map.get(k) ?? [];
      list.push(it);
      map.set(k, list);
    }
    return map;
  }, [items]);
  const shown = days.filter((d) => (byDay.get(dayKey(d)) ?? []).length > 0);
  const todayKey = dayKey(dayjs());

  if (!shown.length) {
    return (
      <div className={classes.agenda}>
        <Text c="dimmed" size="sm" ta="center" mt="xl">
          {t('webCalendar.empty.range')}
        </Text>
      </div>
    );
  }

  return (
    <div className={classes.agenda}>
      {shown.map((d) => {
        const k = dayKey(d);
        return (
          <section key={k} className={classes.agendaDay} aria-label={new Intl.DateTimeFormat(locale, { dateStyle: 'full' }).format(d.toDate())}>
            <div className={classes.agendaDate}>
              <b>{d.date()}</b>
              {k === todayKey ? t('webCalendar.today') : new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short' }).format(d.toDate())}
            </div>
            <div>
              {(byDay.get(k) ?? []).map((it) => (
                <button
                  type="button"
                  key={it.key}
                  className={`${classes.agendaRow} ${it.done ? classes.eventDone : ''}`}
                  style={{ '--ev': seriesVar(seriesFor(it, colourBy)) } as CSSProperties}
                  onClick={(e) => props.onOpen(it, e.currentTarget.getBoundingClientRect())}
                >
                  <span className={classes.agendaTime}>{it.allDay ? t('webCalendar.allDay') : timeFmt(locale, it.startAt)}</span>
                  <span className={classes.agendaBar} />
                  <span style={{ minWidth: 0 }}>
                    <span className={`${classes.agendaTitle} ${classes.eventTitle}`}>{itemTitle(t, it)}</span>
                    <span className={classes.agendaSub} style={{ display: 'block' }}>
                      {typeLabel(t, it.type)} · {ownerLabel(t, it)}
                      {it.leadName ? ` · ${it.leadName}` : ''}
                    </span>
                  </span>
                  {it.overdue ? (
                    <Badge size="xs" color="danger" variant="light">
                      {t('webCalendar.overdue')}
                    </Badge>
                  ) : it.done ? (
                    <Badge size="xs" color="success" variant="light">
                      {t('webCalendar.done')}
                    </Badge>
                  ) : (
                    <span />
                  )}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
