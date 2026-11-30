'use client';

import { ActionIcon, Badge, Box, Group, NumberInput, Stack, Switch, Text, Tooltip } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconGripVertical, IconLock, IconPencil, IconTrash } from '@tabler/icons-react';
import { useState } from 'react';
import { useT, type AppKey } from '@/i18n/app';
import type { BriefSection } from '@/services/assistant.service';
import { CUSTOM_PREFIX, moveRow, sectionName } from './briefDraft';

/**
 * The brief's sections in screen order: drag a row (or use the arrows) to reorder, switch a row
 * off to leave it out. A locked row (an owner section on a member's own screen, or one the owner
 * switched off) cannot be moved or switched. `sizes` adds the "rows shown" box on list sections;
 * `onEditCustom` / `onRemoveCustom` add the owner-section buttons.
 */
export function BriefSectionList({
  sections,
  onChange,
  disabled,
  sizes,
  onEditCustom,
  onRemoveCustom,
}: {
  sections: BriefSection[];
  onChange: (next: BriefSection[]) => void;
  disabled?: boolean;
  sizes?: boolean;
  onEditCustom?: (id: string) => void;
  onRemoveCustom?: (id: string) => void;
}) {
  const { t } = useT();
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const patch = (i: number, change: Partial<BriefSection>) => onChange(sections.map((s, j) => (j === i ? { ...s, ...change } : s)));
  // A locked row keeps its slot: a move steps over it.
  const step = (i: number, dir: -1 | 1) => {
    let to = i + dir;
    while (to >= 0 && to < sections.length && sections[to].locked) to += dir;
    return to >= 0 && to < sections.length ? to : -1;
  };
  const swap = (i: number, to: number) => {
    if (to < 0) return;
    const next = [...sections];
    [next[i], next[to]] = [next[to], next[i]];
    onChange(next);
  };
  const anyLocked = sections.some((s) => s.locked);

  return (
    <Stack gap={4} component="ol" m={0} p={0} style={{ listStyle: 'none' }}>
      {sections.map((s, i) => {
        const name = sectionName(t, s);
        const movable = !disabled && !s.locked;
        const customSectionId = s.custom ? s.id.slice(CUSTOM_PREFIX.length) : null;
        return (
          <Box
            component="li"
            key={s.id}
            // Free drag only when nothing is locked; with locked rows the arrows keep them in place.
            draggable={movable && !anyLocked}
            onDragStart={(e) => {
              setDragging(i);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              setOver(i);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging !== null) onChange(moveRow(sections, dragging, i));
              setDragging(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            px="xs"
            py={6}
            style={{
              borderRadius: 'var(--mantine-radius-sm)',
              border: '1px solid var(--mantine-color-default-border)',
              borderColor: over === i && dragging !== null && dragging !== i ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)',
              opacity: dragging === i ? 0.5 : 1,
            }}
          >
            <Group gap="xs" wrap="nowrap" align="center">
              {movable && !anyLocked ? (
                <Box aria-hidden title={t('webBrief.move.drag', { name })} style={{ cursor: 'grab', display: 'flex' }} c="dimmed">
                  <IconGripVertical size={16} />
                </Box>
              ) : s.locked ? (
                <Tooltip label={t('webBrief.locked')} withArrow>
                  <Box c="dimmed" style={{ display: 'flex' }}>
                    <IconLock size={16} aria-label={t('webBrief.locked')} />
                  </Box>
                </Tooltip>
              ) : (
                <Box w={16} />
              )}
              <Box style={{ flex: 1, minWidth: 0 }}>
                <Group gap={6} wrap="wrap">
                  <Text size="sm" fw={500} c={s.on ? undefined : 'dimmed'} style={{ overflowWrap: 'anywhere' }}>
                    {name}
                  </Text>
                  {s.custom && s.kind ? (
                    <Badge size="xs" variant="light">
                      {t(`webBrief.kindShort.${s.kind}` as AppKey)}
                    </Badge>
                  ) : null}
                  {s.leaderOnly ? (
                    <Tooltip label={t('webBrief.leaderOnlyHelp')} withArrow multiline w={240}>
                      <Badge size="xs" variant="light" color="neutral">
                        {t('webBrief.leaderOnly')}
                      </Badge>
                    </Tooltip>
                  ) : null}
                </Group>
              </Box>
              {sizes && s.list ? (
                <NumberInput
                  w={84}
                  size="xs"
                  min={1}
                  max={30}
                  allowDecimal={false}
                  disabled={disabled || !s.on}
                  placeholder={t('webBrief.rows.auto')}
                  aria-label={t('webBrief.rows.aria', { name })}
                  value={s.size ?? ''}
                  onChange={(v) => patch(i, { size: typeof v === 'number' && Number.isFinite(v) ? v : undefined })}
                />
              ) : null}
              {customSectionId && onEditCustom && !disabled ? (
                <ActionIcon variant="subtle" size="sm" aria-label={t('webBrief.custom.edit', { name })} onClick={() => onEditCustom(customSectionId)}>
                  <IconPencil size={15} />
                </ActionIcon>
              ) : null}
              {customSectionId && onRemoveCustom && !disabled ? (
                <ActionIcon variant="subtle" size="sm" color="danger" aria-label={t('webBrief.custom.remove', { name })} onClick={() => onRemoveCustom(customSectionId)}>
                  <IconTrash size={15} />
                </ActionIcon>
              ) : null}
              <ActionIcon variant="subtle" size="sm" disabled={!movable || step(i, -1) < 0} aria-label={t('webBrief.move.up', { name })} onClick={() => swap(i, step(i, -1))}>
                <IconArrowUp size={15} />
              </ActionIcon>
              <ActionIcon variant="subtle" size="sm" disabled={!movable || step(i, 1) < 0} aria-label={t('webBrief.move.down', { name })} onClick={() => swap(i, step(i, 1))}>
                <IconArrowDown size={15} />
              </ActionIcon>
              <Switch size="sm" checked={s.on} disabled={!movable} aria-label={t('webBrief.toggle.aria', { name })} onChange={(e) => patch(i, { on: e.currentTarget.checked })} />
            </Group>
          </Box>
        );
      })}
    </Stack>
  );
}
