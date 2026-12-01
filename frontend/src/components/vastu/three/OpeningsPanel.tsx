'use client';

import type { ReactNode } from 'react';
import { ActionIcon, Badge, Button, CloseButton, Group, NumberInput, Paper, ScrollArea, Select, Slider, Stack, Text } from '@mantine/core';
import { IconDoor, IconPlus, IconRestore, IconTrash, IconWindow } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { FT, OPENING_TYPES, fmtFtIn, type OpeningSpec, type OpeningType, type RoomSide, type RoomSideOpenings } from '../lib';

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const ARROW: Record<RoomSide, string> = { top: '↑', right: '→', bottom: '↓', left: '←' };
const SIDE_DEG: Record<RoomSide, number> = { top: 0, right: 90, bottom: 180, left: 270 };
const TYPES: OpeningType[] = ['window', 'ventilator', 'door', 'glass', 'arch', 'main'];

/** Compass direction a wall faces (outwards), from the plan's turn (plan up = `upDeg` from true north). */
export function sideDirection(side: RoomSide, upDeg: number): (typeof DIRS)[number] {
  const deg = (((SIDE_DEG[side] + upDeg) % 360) + 360) % 360;
  return DIRS[Math.round(deg / 45) % 8];
}

type Props = {
  roomName: string;
  sides: RoomSideOpenings[];
  /** Bearing of the plan's up direction, degrees clockwise from true north. */
  upDeg: number;
  header?: ReactNode;
  /** New openings for a side; null = back to the automatic ones. */
  onChange: (side: RoomSide, openings: OpeningSpec[] | null) => void;
  onClose: () => void;
};

/**
 * Doors and windows of the picked room, wall by wall (named by the direction it faces): change the type (window,
 * ventilator, door, glass door, open arch, main door), width and place along the wall, add or remove, or go back to
 * the automatic ones. Vastu hint per wall: big openings to the north / east, small ones to the south / west.
 */
export function OpeningsPanel({ roomName, sides, upDeg, header, onChange, onClose }: Props) {
  const { t } = useT();
  const typeData = TYPES.map(v => ({ value: v, label: t(`webVastu.ed.open_${v}`) }));
  return (
    <Paper className="vastu-3d-picker" shadow="lg" radius="md" p="sm">
      <Stack gap={8} h="100%">
        <Group justify="space-between" wrap="nowrap">
          <div>
            <Text size="xs" c="dimmed">{t('webVastu.ed.openTitle')}</Text>
            <Text fw={700}>{roomName}</Text>
          </div>
          <CloseButton onClick={onClose} />
        </Group>
        {header}
        <ScrollArea style={{ flex: 1 }} offsetScrollbars>
          <Stack gap="sm">
            {sides.map(sd => {
              const dir = sideDirection(sd.side, upDeg), good = dir === 'N' || dir === 'NE' || dir === 'E';
              const set = (list: OpeningSpec[]) => onChange(sd.side, list);
              const edit = (i: number, o: Partial<OpeningSpec>) => set(sd.openings.map((x, k) => (k === i ? { ...x, ...o } : x)));
              const add = (type: OpeningType) => {
                // Into the widest free gap along the wall.
                const used = sd.openings.map(o => [o.at - o.w / sd.L / 2, o.at + o.w / sd.L / 2]).sort((a, b) => a[0] - b[0]);
                let best = { at: 0.5, gap: -1 }, from = 0;
                for (const [a, b] of [...used, [1, 1]]) { if (a - from > best.gap) best = { at: (from + a) / 2, gap: a - from }; from = Math.max(from, b); }
                const w = Math.min(OPENING_TYPES[type].w, Math.max(0.3, best.gap * sd.L - 0.2));
                set([...sd.openings, { type, at: best.at, w }]);
              };
              return (
                <Stack key={sd.side} gap={6} className="vastu-open-side">
                  <Group justify="space-between" wrap="nowrap" gap={4}>
                    <Text size="sm" fw={600}>{ARROW[sd.side]} {t('webVastu.ed.openWall', { dir, len: fmtFtIn(sd.L / FT) })}</Text>
                    {sd.picked
                      ? <Button size="compact-xs" variant="subtle" leftSection={<IconRestore size={12} />} onClick={() => onChange(sd.side, null)}>{t('webVastu.ed.openAuto')}</Button>
                      : <Badge size="xs" variant="light" color="gray">{t('webVastu.ed.openAutoBadge')}</Badge>}
                  </Group>
                  {sd.outer && <Text size="xs" c={good ? 'teal' : 'orange'}>{t(good ? 'webVastu.ed.openGood' : 'webVastu.ed.openSmall')}</Text>}
                  {sd.openings.length === 0 && <Text size="xs" c="dimmed">{t('webVastu.ed.openNone')}</Text>}
                  {sd.openings.map((o, i) => (
                    <Stack key={i} gap={4}>
                      <Group gap={6} wrap="nowrap">
                        <Select size="xs" style={{ flex: 1 }} data={typeData} value={o.type} allowDeselect={false}
                          onChange={v => v && edit(i, { type: v as OpeningType, w: OPENING_TYPES[v as OpeningType].w })} />
                        <NumberInput size="xs" w={80} suffix=" ft" step={0.5} min={1} max={Math.floor((sd.L / FT) * 2) / 2} decimalScale={1}
                          value={Math.round((o.w / FT) * 10) / 10} onChange={v => typeof v === 'number' && v > 0 && edit(i, { w: v * FT })} />
                        <ActionIcon size="sm" variant="subtle" color="red" aria-label={t('webVastu.ed.openRemove')} onClick={() => set(sd.openings.filter((_, k) => k !== i))}>
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Group>
                      <Slider size="xs" min={0} max={100} value={Math.round(o.at * 100)} label={v => `${v}%`} onChange={v => edit(i, { at: v / 100 })} />
                    </Stack>
                  ))}
                  <Group gap={6}>
                    <Button size="compact-xs" variant="default" leftSection={<IconWindow size={12} />} onClick={() => add('window')}>{t('webVastu.ed.openAddWindow')}</Button>
                    <Button size="compact-xs" variant="default" leftSection={<IconDoor size={12} />} onClick={() => add('door')}>{t('webVastu.ed.openAddDoor')}</Button>
                    <ActionIcon size="sm" variant="default" aria-label={t('webVastu.ed.openAddGlass')} onClick={() => add('glass')}><IconPlus size={12} /></ActionIcon>
                  </Group>
                </Stack>
              );
            })}
          </Stack>
        </ScrollArea>
        <Text size="xs" c="dimmed">{t('webVastu.ed.openHelp')}</Text>
      </Stack>
    </Paper>
  );
}
