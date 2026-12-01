'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ActionIcon, Badge, Group, Portal, Text } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import type { AppT } from '@/i18n/app';
import type { CalendarItem, ColourBy } from './calendarTypes';
import { seriesFor, seriesVar } from './calendarUtils';
import { itemTitle, ownerLabel, timeFmt } from './calendarLabels';
import classes from './calendar.module.css';

/** The list behind a count chip ("12 follow-ups · Priyanka") or a "+N". Picking a row opens it. */
export function GroupPopover(props: {
  title: string;
  subtitle: string;
  items: CalendarItem[];
  anchor: DOMRect;
  colourBy: ColourBy;
  locale: string;
  t: AppT;
  onClose: () => void;
  onPick: (item: CalendarItem, rect: DOMRect) => void;
}) {
  const { items, anchor, colourBy, locale, t } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });
  // Long piles render in pages so a 300-row list stays quick.
  const [shown, setShown] = useState(60);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left: number;
    let top = anchor.top;
    if (anchor.right + 8 + w <= vw - 12) left = anchor.right + 8;
    else if (anchor.left - w - 8 >= 12) left = anchor.left - w - 8;
    else {
      left = Math.max(12, Math.min(vw - w - 12, anchor.left));
      top = anchor.bottom + 6;
    }
    if (top + h > vh - 12) top = Math.max(12, vh - h - 12);
    setPos({ left, top });
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      props.onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const overdue = items.filter((i) => i.overdue).length;

  return (
    <Portal>
      <div ref={ref} className={`${classes.pop} ${classes.listPop}`} role="dialog" aria-label={props.title} tabIndex={-1} style={pos as CSSProperties}>
        <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
          <div style={{ minWidth: 0 }}>
            <Text fw={700} size="sm">
              {props.title}
            </Text>
            <Text size="xs" c="dimmed">
              {props.subtitle}
            </Text>
          </div>
          <Group gap={4} wrap="nowrap">
            {overdue > 0 && (
              <Badge size="xs" variant="light" color="danger">
                {t('webCalendar.group.overdue', { n: overdue })}
              </Badge>
            )}
            <ActionIcon variant="subtle" color="neutral" size="sm" onClick={props.onClose} aria-label={t('webCalendar.close')}>
              <IconX size={14} />
            </ActionIcon>
          </Group>
        </Group>
        <div className={classes.listPopBody}>
          {items.slice(0, shown).map((it) => (
            <button
              type="button"
              key={it.key}
              className={`${classes.agendaRow} ${it.done ? classes.eventDone : ''}`}
              style={{ '--ev': seriesVar(seriesFor(it, colourBy)) } as CSSProperties}
              onClick={(e) => props.onPick(it, e.currentTarget.getBoundingClientRect())}
            >
              <span className={classes.agendaTime}>{it.allDay ? t('webCalendar.allDay') : timeFmt(locale, it.startAt)}</span>
              <span className={classes.agendaBar} />
              <span style={{ minWidth: 0 }}>
                <span className={classes.eventTitle}>{itemTitle(t, it)}</span>
                <span className={classes.eventSub}>{it.leadName ? `${it.leadName} · ${ownerLabel(t, it)}` : ownerLabel(t, it)}</span>
              </span>
              {it.overdue ? <span className={classes.listOverdue} aria-label={t('webCalendar.overdue')} /> : <span />}
            </button>
          ))}
          {items.length > shown && (
            <button type="button" className={classes.moreLink} onClick={() => setShown((n) => n + 100)}>
              {t('webCalendar.more', { n: items.length - shown })}
            </button>
          )}
        </div>
      </div>
    </Portal>
  );
}
