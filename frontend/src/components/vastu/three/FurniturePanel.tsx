'use client';

import { useState } from 'react';
import { ActionIcon, Badge, Button, CloseButton, FileButton, Group, Paper, ScrollArea, SegmentedControl, SimpleGrid, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconArrowsMove, IconCamera, IconRotate, IconRotateClockwise, IconTrash, IconWand } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { FURNITURE, type CustomModel, type FurnitureCheck, type FurnitureItem, type FurnitureKind } from '../lib';

const FX = { good: 'teal', ok: 'yellow', bad: 'red' } as const;
const ICON: Record<FurnitureKind, string> = {
  bed: '🛏️', wardrobe: '🚪', safe: '🔐', mirror: '🪞', sofa: '🛋️', tv: '📺', dining: '🍽️', plant: '🪴', counter: '🧱',
  stove: '🔥', fridge: '🧊', mandir: '🛕', desk: '📚', washer: '🧺', shoerack: '👟', wc: '🚽', basin: '🚰', shower: '🚿',
};
const GROUPS = ['bedroom', 'living', 'kitchen', 'pooja', 'bath', 'other'] as const;

type Props = {
  armed: FurnitureKind | null;
  onArm: (k: FurnitureKind | null) => void;
  selected: { item: FurnitureItem; check: FurnitureCheck } | null;
  moving: boolean;
  /** Turn the selected object by this many degrees (default 90). */
  onRotate: (by?: number) => void;
  onMove: () => void;
  onDelete: () => void;
  onFurnishAll: () => void;
  placed: { item: FurnitureItem; check: FurnitureCheck }[];
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Objects made from photos (to place again), the one being placed, and making a new one. */
  customs: { id: string; kind: FurnitureKind; model: CustomModel }[];
  armedCustom: string | null;
  onArmCustom: (id: string | null) => void;
  onPhoto: (f: File) => void;
  photoBusy: boolean;
  aiAvailable: boolean;
  /** Real textures: which made objects still have their photo in this session, which one is being textured. */
  hasPhoto: (id: string) => boolean;
  texturing: string | null;
  onTextures: (id: string, f?: File) => void;
  /** Open the counter-top stone picker. */
  onCounterStone: () => void;
};

/** Furniture: pick an object then tap a floor; tap a placed object to turn, move or remove it. */
export function FurniturePanel({ armed, onArm, selected, moving, onRotate, onMove, onDelete, onFurnishAll, placed, onSelect, onClose, customs, armedCustom, onArmCustom, onPhoto, photoBusy, aiAvailable, hasPhoto, texturing, onTextures, onCounterStone }: Props) {
  const { t } = useT();
  const [group, setGroup] = useState<(typeof GROUPS)[number]>('bedroom');
  const kinds = (Object.keys(FURNITURE) as FurnitureKind[]).filter(k => FURNITURE[k].group === group);

  return (
    <Paper className="vastu-3d-picker" shadow="lg" radius="md" p="sm">
      <Stack gap={8} h="100%">
        <Group justify="space-between" wrap="nowrap">
          <Text fw={700}>{t('webVastu.ed.furnTitle')}</Text>
          <CloseButton onClick={onClose} />
        </Group>
        <Button size="xs" leftSection={<IconWand size={14} />} onClick={onFurnishAll}>{t('webVastu.ed.furnAll')}</Button>
        {aiAvailable && (
          <FileButton onChange={f => f && onPhoto(f)} accept="image/*">
            {props => <Button {...props} size="xs" variant="light" loading={photoBusy} leftSection={<IconCamera size={14} />}>{t('webVastu.ed.furnFromPhoto')}</Button>}
          </FileButton>
        )}
        {photoBusy && <Text size="xs" c="dimmed">{t('webVastu.ed.furnBuilding')}</Text>}
        <Text size="10px" c="dimmed">{t('webVastu.ed.furnKeys')}</Text>

        {selected ? (
          <Paper withBorder p="xs" radius="md">
            <Stack gap={6}>
              <Group justify="space-between" wrap="nowrap">
                <Text fw={600} size="sm">{selected.item.custom ? '📷' : ICON[selected.item.kind]} {selected.item.custom?.label ?? FURNITURE[selected.item.kind].label}</Text>
                <Badge size="sm" color={FX[selected.check.fx]}>{selected.check.fx === 'good' ? t('webVastu.ed.furnGood') : selected.check.fx === 'ok' ? t('webVastu.ed.furnOk') : t('webVastu.ed.furnBad')}</Badge>
              </Group>
              <Text size="xs" c="dimmed">{t('webVastu.ed.furnWhere', { zone: selected.check.zone ?? '—', faces: selected.check.faces })}</Text>
              <Text size="xs">{selected.check.why}</Text>
              <Group gap={6} grow>
                <Tooltip label={t('webVastu.ed.furnTurnLeft')}><ActionIcon variant="default" onClick={() => onRotate(-15)} aria-label={t('webVastu.ed.furnTurnLeft')}><IconRotate size={16} /></ActionIcon></Tooltip>
                <Tooltip label={t('webVastu.ed.furnTurnRight')}><ActionIcon variant="default" onClick={() => onRotate(15)} aria-label={t('webVastu.ed.furnTurnRight')}><IconRotateClockwise size={16} /></ActionIcon></Tooltip>
                <Tooltip label={t('webVastu.ed.furnRotate')}><ActionIcon variant="default" onClick={() => onRotate(90)} aria-label={t('webVastu.ed.furnRotate')}><Text size="xs" fw={700}>90°</Text></ActionIcon></Tooltip>
                <Tooltip label={t('webVastu.ed.furnMove')}><ActionIcon variant={moving ? 'filled' : 'default'} onClick={onMove} aria-label={t('webVastu.ed.furnMove')}><IconArrowsMove size={16} /></ActionIcon></Tooltip>
                <Tooltip label={t('webVastu.ed.remove')}><ActionIcon variant="default" color="red" onClick={onDelete} aria-label={t('webVastu.ed.remove')}><IconTrash size={16} /></ActionIcon></Tooltip>
              </Group>
              {moving && <Text size="xs" fw={600}>{t('webVastu.ed.furnMoveHint')}</Text>}
              {selected.item.kind === 'counter' && <Button size="xs" variant="light" onClick={onCounterStone}>{t('webVastu.ed.counterStone')}</Button>}
            </Stack>
          </Paper>
        ) : armedCustom ? (
          <Paper withBorder p="xs" radius="md">
            <Group justify="space-between" wrap="nowrap">
              <Text size="sm" fw={600}>{t('webVastu.ed.furnTapFloor', { what: customs.find(c => c.id === armedCustom)?.model.label ?? '' })}</Text>
              <Button size="compact-xs" variant="subtle" onClick={() => onArmCustom(null)}>{t('webVastu.ed.cancel')}</Button>
            </Group>
          </Paper>
        ) : armed ? (
          <Paper withBorder p="xs" radius="md">
            <Group justify="space-between" wrap="nowrap">
              <Text size="sm" fw={600}>{t('webVastu.ed.furnTapFloor', { what: FURNITURE[armed].label })}</Text>
              <Button size="compact-xs" variant="subtle" onClick={() => onArm(null)}>{t('webVastu.ed.cancel')}</Button>
            </Group>
          </Paper>
        ) : null}

        <SegmentedControl size="xs" fullWidth value={group} onChange={v => setGroup(v as typeof group)}
          data={GROUPS.map(g => ({ value: g, label: t(`webVastu.ed.furnGroup_${g}` as never) }))} />
        <ScrollArea style={{ flex: 1 }} offsetScrollbars>
          <SimpleGrid cols={3} spacing={6}>
            {kinds.map(k => (
              <UnstyledButton key={k} className={`vastu-stone${armed === k ? ' on' : ''}`} onClick={() => onArm(armed === k ? null : k)} aria-pressed={armed === k}>
                <Text ta="center" fz={28} lh={1.4}>{ICON[k]}</Text>
                <Text size="10px" ta="center" lineClamp={2}>{FURNITURE[k].label}</Text>
              </UnstyledButton>
            ))}
          </SimpleGrid>
          {customs.length > 0 && (
            <Stack gap={4} mt="sm">
              <Text size="xs" c="dimmed" fw={600} tt="uppercase">{t('webVastu.ed.furnMine')}</Text>
              <SimpleGrid cols={2} spacing={6}>
                {customs.map(c => (
                  <Stack key={c.id} gap={2}>
                  <UnstyledButton className={`vastu-stone${armedCustom === c.id ? ' on' : ''}`} onClick={() => onArmCustom(armedCustom === c.id ? null : c.id)}>
                    <Text size="xs" fw={600} lineClamp={2}>📷 {c.model.label}</Text>
                    <Text size="10px" c="dimmed">{Math.round(c.model.size.w * 100)} × {Math.round(c.model.size.d * 100)} × {Math.round(c.model.size.h * 100)} cm · {c.model.parts.length} parts</Text>
                  </UnstyledButton>
                  {c.model.textures?.length ? (
                    <Badge size="xs" variant="light" color="teal">{t('webVastu.ed.texDone', { n: c.model.textures.length })}</Badge>
                  ) : aiAvailable && (hasPhoto(c.id) ? (
                    <Button size="compact-xs" variant="light" loading={texturing === c.id} onClick={() => onTextures(c.id)}>{t('webVastu.ed.texMake')}</Button>
                  ) : (
                    <FileButton onChange={f => f && onTextures(c.id, f)} accept="image/*">
                      {props => <Button {...props} size="compact-xs" variant="light" loading={texturing === c.id}>{t('webVastu.ed.texMakePhoto')}</Button>}
                    </FileButton>
                  ))}
                  </Stack>
                ))}
              </SimpleGrid>
            </Stack>
          )}
          {placed.length > 0 && (
            <Stack gap={4} mt="sm">
              <Text size="xs" c="dimmed" fw={600} tt="uppercase">{t('webVastu.ed.furnPlaced', { n: placed.length })}</Text>
              {placed.map(({ item, check }) => (
                <UnstyledButton key={item.id} onClick={() => onSelect(item.id)}>
                  <Group justify="space-between" wrap="nowrap" gap={6}>
                    <Text size="xs" truncate>{item.custom ? '📷' : ICON[item.kind]} {item.custom?.label ?? FURNITURE[item.kind].label}{check.room ? ` · ${check.room.name}` : ''}</Text>
                    <Badge size="xs" variant="light" color={FX[check.fx]}>{check.zone ?? '—'} · {check.faces}</Badge>
                  </Group>
                </UnstyledButton>
              ))}
            </Stack>
          )}
        </ScrollArea>
      </Stack>
    </Paper>
  );
}
