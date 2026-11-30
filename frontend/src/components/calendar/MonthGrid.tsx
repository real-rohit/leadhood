'use client';

import { useMemo, useState, type CSSProperties } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import type { AppT } from '@/i18n/app';
import type { CalendarItem, CalendarWarning, ColourBy } from './calendarTypes';
import { dayKey, seriesFor, seriesVar } from './calendarUtils';
import { itemTitle, ownerLabel, timeFmt } from './calendarLabels';
import { dayEntries, entrySeries, groupCount, groupOwner, itemsOf } from './calendarGroups';
import classes from './calendar.module.css';

const DRAG_MIME = 'application/x-vq-calendar-item';

export function MonthGrid(props: {
  days: Dayjs[];
  anchor: Dayjs;
  items: CalendarItem[];
  warnings: CalendarWarning[];
  colourBy: ColourBy;
  locale: string;
  t: AppT;
  compact: boolean;
  onOpen: (item: CalendarItem, rect: DOMRect) => void;
  onMove: (item: CalendarItem, startAt: string) => void;
  onPickDay: (day: Dayjs) => void;
  viewerId: string;
  onOpenList: (title: string, subtitle: string, items: CalendarItem[], rect: DOMRect) => void;
}) {
  const { days, anchor, items, colourBy, locale, t, compact } = props;
  const [over, setOver] = useState<string | null>(null);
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
  const warnDays = useMemo(() => new Set(props.warnings.map((w) => w.day)), [props.warnings]);
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const todayKey = dayKey(dayjs());
  const perCell = compact ? 2 : 3;

  return (
    <>
      <div className={classes.monthHead}>
        {days.slice(0, 7).map((d) => (
          <div key={d.valueOf()}>{new Intl.DateTimeFormat(locale, { weekday: compact ? 'narrow' : 'short' }).format(d.toDate())}</div>
        ))}
      </div>
      <div className={classes.monthGrid}>
        {days.map((d) => {
          const k = dayKey(d);
          const list = byDay.get(k) ?? [];
          const other = d.month() !== anchor.month();
          return (
            <div
              key={k}
              className={`${classes.monthCell} ${other ? classes.monthCellOther : ''} ${k === todayKey ? classes.today : ''} ${over === k ? classes.monthCellOver : ''}`}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
                e.preventDefault();
                setOver(k);
              }}
              onDragLeave={() => setOver((o) => (o === k ? null : o))}
              onDrop={(e) => {
                setOver(null);
                const it = byKey.get(e.dataTransfer.getData(DRAG_MIME));
                if (!it || dayKey(it.startAt) === k) return;
                // Same time of day on the new date.
                const from = dayjs(it.startAt);
                const next = d.hour(from.hour()).minute(from.minute()).second(0);
                props.onMove(it, next.toISOString());
              }}
            >
              <button
                type="button"
                className={classes.monthDay}
                onClick={() => props.onPickDay(d)}
                aria-label={t('webCalendar.openDay', {
                  day: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(d.toDate()),
                  n: list.length,
                })}
              >
                {d.date()}
                {warnDays.has(k) && <span className={classes.loadDot} title={t('webCalendar.warn.dayHint')} />}
              </button>
              {(() => {
                const entries = dayEntries(list, props.viewerId, false);
                const shownE = entries.length > perCell ? entries.slice(0, perCell - 1) : entries;
                const rest = entries.slice(shownE.length);
                const dayName = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(d.toDate());
                return (
                  <>
                    {shownE.map((e) => {
                      if (e.kind === 'group') {
                        const g = e.group;
                        return (
                          <button
                            type="button"
                            key={e.key}
                            className={`${classes.pill} ${classes.groupChip}`}
                            style={{ '--ev': seriesVar(entrySeries(e, colourBy)) } as CSSProperties}
                            title={`${groupCount(t, g)} · ${groupOwner(t, g)}`}
                            onClick={(ev) => props.onOpenList(`${groupCount(t, g)} · ${groupOwner(t, g)}`, dayName, g.items, ev.currentTarget.getBoundingClientRect())}
                          >
                            <span className={`${classes.eventTitle} ${classes.groupCount}`}>{groupCount(t, g)}</span>
                          </button>
                        );
                      }
                      const it = e.item;
                      return (
                <button
                  type="button"
                  key={it.key}
                  draggable={it.canMove}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_MIME, it.key);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  className={`${classes.pill} ${it.done ? classes.eventDone : ''}`}
                  style={{ '--ev': seriesVar(seriesFor(it, colourBy)) } as CSSProperties}
                  title={`${it.allDay ? '' : `${timeFmt(locale, it.startAt)} · `}${itemTitle(t, it)} · ${ownerLabel(t, it)}`}
                  onClick={(e) => props.onOpen(it, e.currentTarget.getBoundingClientRect())}
                >
                  {!compact && !it.allDay && <span className={classes.pillTime}>{timeFmt(locale, it.startAt)}</span>}
                  <span className={classes.eventTitle}>{itemTitle(t, it)}</span>
                </button>
                      );
                    })}
                    {rest.length > 0 && (
                      <button
                        type="button"
                        className={classes.moreLink}
                        onClick={(ev) => props.onOpenList(dayName, t('webCalendar.group.items', { n: itemsOf(rest).length }), itemsOf(rest), ev.currentTarget.getBoundingClientRect())}
                      >
                        {t('webCalendar.more', { n: itemsOf(rest).length })}
                      </button>
                    )}
                  </>
                );
              })()}
            </div>
          );
        })}
      </div>
    </>
  );
}
