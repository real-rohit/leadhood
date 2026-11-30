'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, CloseButton, Group, Paper, Select, Stack, Text, TextInput } from '@mantine/core';
import { useT } from '@/i18n/app';
import { ROOMS, type RoomResult, type RoomType, type VastuState } from '../lib';

const FX_COLOR = { good: 'teal', ok: 'yellow', bad: 'red' } as const;
const TYPES = (Object.keys(ROOMS) as RoomType[]).map(k => ({ value: k, label: ROOMS[k].label }));

type Props = {
  at: { x: number; y: number };
  room: RoomResult;
  state: VastuState;
  onClose: () => void;
  onChange: (c: { name?: string; type?: RoomType }) => void;
  onRemove: () => void;
  /** Open the room in the list with its recommended spots. */
  onFix: () => void;
};

/** Tap on a room on the map: rename, change type, remove, or see where it should go. */
export function RoomPopover({ at, room, onClose, onChange, onRemove, onFix }: Props) {
  const { t } = useT();
  const [name, setName] = useState(room.label);
  useEffect(() => setName(room.label), [room.id, room.label]);
  const left = Math.min(at.x + 12, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 300);
  const top = Math.min(at.y + 12, (typeof window !== 'undefined' ? window.innerHeight : 800) - 300);

  return (
    <Paper className="vastu-roompop" style={{ left, top }} shadow="lg" p="sm" radius="md" withBorder>
      <Stack gap={8}>
        <Group justify="space-between" wrap="nowrap">
          <Group gap={6}>
            <Text fw={600} size="sm">{room.label}</Text>
            {room.fx && <Badge size="xs" variant="light" color={FX_COLOR[room.fx]}>{room.verdict}</Badge>}
          </Group>
          <CloseButton size="sm" onClick={onClose} />
        </Group>
        <Text size="xs" c="dimmed">{room.b.toFixed(1)}° · {room.z} zone</Text>
        <Text size="xs">{room.reason}</Text>
        <TextInput size="xs" label={t('webVastu.ed.roomName')} value={name} maxLength={40}
          onChange={e => setName(e.currentTarget.value)}
          onBlur={() => { const v = name.trim(); if (v && v !== room.label) onChange({ name: v }); }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') onClose(); }} />
        <Select size="xs" label={t('webVastu.ed.roomType')} data={TYPES} value={room.type} allowDeselect={false} comboboxProps={{ withinPortal: false }}
          onChange={v => { if (v) onChange({ type: v as RoomType, name: name === ROOMS[room.type].label ? ROOMS[v as RoomType].label : undefined }); }} />
        <Group gap={6} grow>
          {room.fx !== 'good' && <Button size="xs" color="teal" onClick={onFix}>{t('webVastu.ed.showSpots')}</Button>}
          <Button size="xs" variant="light" color="red" onClick={onRemove}>{t('webVastu.ed.remove')}</Button>
        </Group>
        <Text size="10px" c="dimmed">{t('webVastu.ed.dragHint')}</Text>
      </Stack>
    </Paper>
  );
}
