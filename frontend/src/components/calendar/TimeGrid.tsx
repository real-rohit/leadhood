'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import type { AppT } from '@/i18n/app';
import type { CalendarItem, ColourBy } from './calendarTypes';
import { dayKey, minutesOfDay, seriesFor, seriesVar, spanOf } from './calendarUtils';
import { dayEntries, entrySeries, groupCount, groupOwner, itemsOf, layoutEntries, timedEntries, type CalendarGroup, type Entry } from './calendarGroups';
import { itemTitle, ownerLabel, timeFmt } from './calendarLabels';
import classes from './calendar.module.css';

const HOUR_PX = 44;
const GUTTER = 52;
const SNAP_MIN = 15;

type Drag = {
  item: CalendarItem;
  pointerId: number;
  x0: number;
  y0: number;
  moved: boolean;
  dayIndex: number;
  deltaMin: number;
};

export function TimeGrid(props: {
  days: Dayjs[];
  items: CalendarItem[];
  colourBy: ColourBy;
  workHours: { start: string; end: string };
  locale: string;
  t: AppT;
  onOpen: (item: CalendarItem, rect: DOMRect) => void;
  onMove: (item: CalendarItem, startAt: string) => void;
  onPickDay: (day: Dayjs) => void;
  viewerId: string;
  /** Opens the list behind a count chip or "+N". */
  onOpenList: (title: string, subtitle: string, items: CalendarItem[], rect: DOMRect) => void;
}) {
  const { days, items, colourBy, locale, t } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const workStart = minutesOfDay(props.workHours.start, 600);
  const workEnd = minutesOfDay(props.workHours.end, 1140);

  // Open at the start of the working day (or just before now, when it is later).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const n = new Date();
    const nowMin = n.getHours() * 60 + n.getMinutes();
    const target = Math.max(0, Math.min(workStart, nowMin - 90)) - 30;
    el.scrollTop = Math.max(0, (target / 60) * HOUR_PX);
    // Only when the shown days change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days[0]?.valueOf(), days.length]);

  const { timed, allDay } = useMemo(() => {
    const timedMap = new Map<string, CalendarItem[]>();
    const allMap = new Map<string, CalendarItem[]>();
    for (const it of items) {
      const k = dayKey(it.startAt);
      const map = it.allDay ? allMap : timedMap;
      const list = map.get(k) ?? [];
      list.push(it);
      map.set(k, list);
    }
    return { timed: timedMap, allDay: allMap };
  }, [items]);

  const cols = `${GUTTER}px repeat(${days.length}, minmax(0, 1fr))`;
  const todayKey = dayKey(dayjs());
  const hasAllDay = days.some((d) => (allDay.get(dayKey(d)) ?? []).length > 0);
  // Fewer lanes per column when many days share the width.
  const maxLanes = days.length > 3 ? 3 : 4;
  const allDayCap = days.length > 3 ? 3 : 5;
  const dayLine = (d: Dayjs) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(d.toDate());
  const openGroup = (g: CalendarGroup, rect: DOMRect, due: boolean) => {
    const when = g.allDay ? dayLine(dayjs(g.start)) : `${dayLine(dayjs(g.start))} · ${timeFmt(locale, new Date(g.start).toISOString())}–${timeFmt(locale, new Date(g.end).toISOString())}`;
    props.onOpenList(`${groupCount(t, g, due)} · ${groupOwner(t, g)}`, when, g.items, rect);
  };
  const allDayPill = (it: CalendarItem) => (
    <button
      type="button"
      key={it.key}
      className={`${classes.pill} ${it.done ? classes.eventDone : ''}`}
      style={{ '--ev': seriesVar(seriesFor(it, colourBy)) } as CSSProperties}
      title={`${itemTitle(t, it)} · ${ownerLabel(t, it)}`}
      onClick={(e) => props.onOpen(it, e.currentTarget.getBoundingClientRect())}
    >
      <span className={classes.eventTitle}>{itemTitle(t, it)}</span>
    </button>
  );
  const chip = (e: Extract<Entry, { kind: 'group' }>, due: boolean, extra?: CSSProperties, tall = false) => {
    const g = e.group;
    return (
      <button
        type="button"
        key={e.key}
        className={`${tall ? classes.event : classes.pill} ${classes.groupChip}`}
        style={{ '--ev': seriesVar(entrySeries(e, colourBy)), ...extra } as CSSProperties}
        title={`${groupCount(t, g, due)} · ${groupOwner(t, g)}${g.overdue ? ` · ${t('webCalendar.group.overdue', { n: g.overdue })}` : ''}`}
        onClick={(ev) => openGroup(g, ev.currentTarget.getBoundingClientRect(), due)}
      >
        <span className={`${classes.eventTitle} ${classes.groupCount}`}>{groupCount(t, g, due)}</span>
        <span className={classes.eventSub}>
          {groupOwner(t, g)}
          {g.overdue > 0 && <span className={classes.groupOverdue}> · {t('webCalendar.group.overdue', { n: g.overdue })}</span>}
        </span>
      </button>
    );
  };
  const nowDate = new Date(now);
  const nowTop = ((nowDate.getHours() * 60 + nowDate.getMinutes()) / 60) * HOUR_PX;

  const dayIndexAt = (clientX: number): number => {
    const el = colsRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    const w = (r.width - GUTTER) / days.length;
    return Math.max(0, Math.min(days.length - 1, Math.floor((clientX - r.left - GUTTER) / w)));
  };

  const onPointerDown = (e: RPointerEvent<HTMLButtonElement>, item: CalendarItem, dayIndex: number) => {
    if (e.button !== 0) return;
    const d: Drag = { item, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, dayIndex, deltaMin: 0 };
    dragRef.current = d;
    if (item.canMove) e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: RPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId || !d.item.canMove) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    const next: Drag = {
      ...d,
      moved: true,
      deltaMin: Math.round(((dy / HOUR_PX) * 60) / SNAP_MIN) * SNAP_MIN,
      dayIndex: dayIndexAt(e.clientX),
    };
    dragRef.current = next;
    setDrag(next);
  };
  const onPointerUp = (e: RPointerEvent<HTMLButtonElement>, origIndex: number) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.moved) {
      props.onOpen(d.item, e.currentTarget.getBoundingClientRect());
      return;
    }
    const dayShift = d.dayIndex - origIndex;
    if (!d.deltaMin && !dayShift) return;
    const start = dayjs(d.item.startAt).add(dayShift, 'day').add(d.deltaMin, 'minute');
    props.onMove(d.item, start.toISOString());
  };

  return (
    <>
      <div className={classes.gridHead} style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => (
          <button
            type="button"
            key={d.valueOf()}
            className={`${classes.dayHead} ${dayKey(d) === todayKey ? classes.today : ''}`}
            onClick={() => props.onPickDay(d)}
            aria-label={new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(d.toDate())}
          >
            {new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(d.toDate())}
            <span className={classes.dayNum}>{d.date()}</span>
          </button>
        ))}
      </div>
      {hasAllDay && (
        <div className={classes.allDayRow} style={{ gridTemplateColumns: cols }}>
          <div className={classes.hourLabel} style={{ transform: 'none', paddingTop: 4 }}>
            {t('webCalendar.allDay')}
          </div>
          {days.map((d) => (
            <div key={d.valueOf()} className={classes.allDayCell}>
              {(() => {
                const entries = dayEntries(allDay.get(dayKey(d)) ?? [], props.viewerId, true);
                const shownE = entries.length > allDayCap ? entries.slice(0, allDayCap - 1) : entries;
                const rest = entries.slice(shownE.length);
                return (
                  <>
                    {shownE.map((e) => (e.kind === 'group' ? chip(e, true) : allDayPill(e.item)))}
                    {rest.length > 0 && (
                      <button
                        type="button"
                        className={classes.moreLink}
                        onClick={(ev) => props.onOpenList(t('webCalendar.allDay'), dayLine(d), itemsOf(rest), ev.currentTarget.getBoundingClientRect())}
                      >
                        {t('webCalendar.more', { n: itemsOf(rest).length })}
                      </button>
                    )}
                  </>
                );
              })()}
            </div>
          ))}
        </div>
      )}
      <div className={classes.scroller} ref={scroller}>
        <div className={classes.grid} ref={colsRef} style={{ gridTemplateColumns: cols, height: 24 * HOUR_PX }}>
          <div style={{ position: 'relative' }}>
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className={classes.hourLabel} style={{ position: 'absolute', top: h * HOUR_PX, right: 0 }}>
                {h === 0 ? '' : new Intl.DateTimeFormat(locale, { hour: 'numeric' }).format(new Date(2000, 0, 1, h))}
              </div>
            ))}
          </div>
          {days.map((d, di) => {
            const k = dayKey(d);
            const { placed, overflow } = layoutEntries(timedEntries(timed.get(k) ?? [], props.viewerId), maxLanes);
            const dayStart = d.startOf('day').valueOf();
            const isToday = k === todayKey;
            return (
              <div key={d.valueOf()} className={classes.dayCol}>
                <div className={classes.offHours} style={{ top: 0, height: (workStart / 60) * HOUR_PX }} />
                <div className={classes.offHours} style={{ top: (workEnd / 60) * HOUR_PX, height: ((1440 - workEnd) / 60) * HOUR_PX }} />
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h} className={classes.hourLine} style={{ top: h * HOUR_PX }} />
                ))}
                {isToday && <div className={classes.nowLine} style={{ top: nowTop }} aria-hidden />}
                {placed.map(({ entry, lane, lanes }) => {
                  if (entry.kind === 'group') {
                    const top = ((entry.start - dayStart) / 3_600_000) * HOUR_PX + 1;
                    return chip(entry, false, { top, height: HOUR_PX - 3, left: `calc(${(lane / lanes) * 100}% + 1px)`, width: `calc(${100 / lanes}% - 3px)` }, true);
                  }
                  const item = entry.item;
                  const { start, end } = spanOf(item);
                  const isDragging = drag?.item.key === item.key && drag.moved;
                  const top = ((start - dayStart) / 3_600_000) * HOUR_PX + (isDragging ? (drag.deltaMin / 60) * HOUR_PX : 0);
                  const height = Math.max(18, ((end - start) / 3_600_000) * HOUR_PX - 2);
                  const shift = isDragging ? (drag.dayIndex - di) * 100 : 0;
                  const style = {
                    '--ev': seriesVar(seriesFor(item, colourBy)),
                    top,
                    height,
                    left: `calc(${(lane / lanes) * 100}% + 1px + ${shift}%)`,
                    width: `calc(${100 / lanes}% - 3px)`,
                  } as CSSProperties;
                  const when = isDragging
                    ? timeFmt(locale, dayjs(item.startAt).add(drag.deltaMin, 'minute').toISOString())
                    : timeFmt(locale, item.startAt);
                  return (
                    <button
                      type="button"
                      key={item.key}
                      className={`${classes.event} ${item.done ? classes.eventDone : ''} ${isDragging ? classes.eventDragging : ''}`}
                      style={style}
                      title={`${when} · ${itemTitle(t, item)} · ${ownerLabel(t, item)}`}
                      onPointerDown={(e) => onPointerDown(e, item, di)}
                      onPointerMove={onPointerMove}
                      onPointerUp={(e) => onPointerUp(e, di)}
                      onPointerCancel={() => {
                        dragRef.current = null;
                        setDrag(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          props.onOpen(item, e.currentTarget.getBoundingClientRect());
                        }
                      }}
                    >
                      <span className={classes.eventTitle}>{itemTitle(t, item)}</span>
                      {height > 30 && (
                        <span className={classes.eventSub}>
                          {when}
                          {item.leadName ? ` · ${item.leadName}` : ` · ${ownerLabel(t, item)}`}
                        </span>
                      )}
                    </button>
                  );
                })}
                {overflow.map((o) => {
                  const list = itemsOf(o.entries);
                  return (
                    <button
                      type="button"
                      key={o.start}
                      className={classes.moreChip}
                      style={{
                        top: ((o.start - dayStart) / 3_600_000) * HOUR_PX + 1,
                        height: Math.max(18, ((Math.min(o.end, o.start + 3_600_000) - o.start) / 3_600_000) * HOUR_PX - 3),
                        left: `calc(${((maxLanes - 1) / maxLanes) * 100}% + 1px)`,
                        width: `calc(${100 / maxLanes}% - 3px)`,
                      }}
                      onClick={(ev) =>
                        props.onOpenList(
                          t('webCalendar.group.items', { n: list.length }),
                          `${dayLine(d)} · ${timeFmt(locale, new Date(o.start).toISOString())}`,
                          list,
                          ev.currentTarget.getBoundingClientRect(),
                        )
                      }
                      title={t('webCalendar.moreHint')}
                    >
                      +{list.length}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
