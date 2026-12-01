'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import dayjs from 'dayjs';
import { ActionIcon, Badge, Button, Group, Portal, Stack, Text } from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { IconCheck, IconClockEdit, IconExternalLink, IconX } from '@tabler/icons-react';
import type { AppT } from '@/i18n/app';
import type { CalendarItem, ColourBy } from './calendarTypes';
import { seriesFor, seriesVar } from './calendarUtils';
import { itemTitle, ownerLabel, timeFmt, typeLabel } from './calendarLabels';
import classes from './calendar.module.css';

export function ItemPopover(props: {
  item: CalendarItem;
  anchor: DOMRect;
  colourBy: ColourBy;
  locale: string;
  t: AppT;
  busy: boolean;
  onClose: () => void;
  onOpenLink: (item: CalendarItem) => void;
  onDone: (item: CalendarItem) => void;
  onMove: (item: CalendarItem, startAt: string) => void;
}) {
  const { item, anchor, colourBy, locale, t } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });
  const [editing, setEditing] = useState(false);
  const [when, setWhen] = useState<string | null>(dayjs(item.startAt).format('YYYY-MM-DD HH:mm'));

  // Next to the clicked item, kept inside the screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const clampX = (x: number) => Math.max(12, Math.min(vw - w - 12, x));
    let left: number;
    let top = anchor.top;
    if (anchor.right + 8 + w <= vw - 12) left = anchor.right + 8;
    else if (anchor.left - w - 8 >= 12) left = anchor.left - w - 8;
    else {
      // No room at the sides (phone): below the item.
      left = clampX(anchor.left);
      top = anchor.bottom + 6;
    }
    if (top + h > vh - 12) top = Math.max(12, vh - h - 12);
    setPos({ left, top });
  }, [anchor, editing]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      // Clicks inside the date picker's dropdown (portal) stay open.
      if (ref.current?.contains(target) || target?.closest('.mantine-Popover-dropdown')) return;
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

  const start = new Date(item.startAt);
  const dateLine = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(start);

  // In a portal: a desktop window is moved with a transform, which would shift a fixed box.
  return (
    <Portal>
    <div
      ref={ref}
      className={classes.pop}
      style={{ ...pos, '--ev': seriesVar(seriesFor(item, colourBy)) } as CSSProperties}
      role="dialog"
      aria-label={itemTitle(t, item)}
      tabIndex={-1}
    >
      <div className={classes.popBar} />
      <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
        <Text fw={700} size="sm" style={{ overflowWrap: 'anywhere' }}>
          {itemTitle(t, item)}
        </Text>
        <ActionIcon variant="subtle" color="neutral" size="sm" onClick={props.onClose} aria-label={t('webCalendar.close')}>
          <IconX size={14} />
        </ActionIcon>
      </Group>
      <Stack gap={4} mt={6}>
        <Text size="xs" c="dimmed">
          {dateLine}
          {item.allDay ? ` · ${t('webCalendar.allDay')}` : ` · ${timeFmt(locale, item.startAt)}${item.endAt ? `–${timeFmt(locale, item.endAt)}` : ''}`}
        </Text>
        <Group gap={6}>
          <Badge size="xs" variant="light" color="neutral">
            {typeLabel(t, item.type)}
          </Badge>
          {item.recurring && (
            <Badge size="xs" variant="light" color="info">
              {t('webCalendar.repeats')}
            </Badge>
          )}
          {item.overdue && (
            <Badge size="xs" variant="light" color="danger">
              {t('webCalendar.overdue')}
            </Badge>
          )}
          {item.done && (
            <Badge size="xs" variant="light" color="success">
              {t('webCalendar.done')}
            </Badge>
          )}
        </Group>
        <Text size="xs">
          <Text span c="dimmed" size="xs">
            {t('webCalendar.who')}:{' '}
          </Text>
          {ownerLabel(t, item)}
        </Text>
        {item.leadName && (
          <Text size="xs">
            <Text span c="dimmed" size="xs">
              {t('webCalendar.lead')}:{' '}
            </Text>
            {item.leadName}
          </Text>
        )}
        {item.detail && (
          <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
            {item.detail}
          </Text>
        )}
        {!item.canMove && !item.canComplete && (item.type === 'ai_duty' || item.type === 'veda' || item.type === 'ai_wakeup') && (
          <Text size="xs" c="dimmed">
            {t('webCalendar.aiReadOnly')}
          </Text>
        )}
      </Stack>

      {editing && (
        <Stack gap={6} mt="sm">
          <DateTimePicker
            size="xs"
            label={t('webCalendar.newTime')}
            value={when}
            onChange={setWhen}
            valueFormat="DD MMM YYYY, hh:mm A"
            minDate={dayjs().subtract(1, 'hour').format('YYYY-MM-DD')}
            popoverProps={{ withinPortal: true }}
          />
          <Group gap={6} justify="flex-end">
            <Button size="xs" variant="subtle" color="neutral" onClick={() => setEditing(false)}>
              {t('webCalendar.cancel')}
            </Button>
            <Button
              size="xs"
              loading={props.busy}
              disabled={!when}
              onClick={() => when && props.onMove(item, dayjs(when).toISOString())}
            >
              {t('webCalendar.save')}
            </Button>
          </Group>
        </Stack>
      )}

      {!editing && (
        <Group gap={6} mt="sm">
          {(item.link || item.leadId || item.owner.kind === 'ai') && (
            <Button size="xs" variant="light" leftSection={<IconExternalLink size={14} />} onClick={() => props.onOpenLink(item)}>
              {item.leadId ? t('webCalendar.openLead') : t('webCalendar.open')}
            </Button>
          )}
          {item.canComplete && (
            <Button size="xs" variant="light" color="success" leftSection={<IconCheck size={14} />} loading={props.busy} onClick={() => props.onDone(item)}>
              {item.type === 'reminder' ? t('webCalendar.clear') : t('webCalendar.markDone')}
            </Button>
          )}
          {item.canMove && (
            <Button size="xs" variant="light" color="neutral" leftSection={<IconClockEdit size={14} />} onClick={() => setEditing(true)}>
              {t('webCalendar.reschedule')}
            </Button>
          )}
        </Group>
      )}
    </div>
    </Portal>
  );
}
