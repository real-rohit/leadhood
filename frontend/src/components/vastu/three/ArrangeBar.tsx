'use client';

import type { ReactNode } from 'react';
import { ActionIcon, Popover, ScrollArea, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconArrowBarDown, IconArrowBarUp, IconCheck, IconCopy, IconDiamond, IconPalette, IconReplace, IconRotate, IconRotateClockwise, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { CatalogItem, FurnitureCheck } from '../lib';
import { TINTS } from '../lib/studio';
import { CATEGORY_ICON } from './LibraryPanel';

// The small floating bar over the selected piece: turn, raise / lower, copy, colour, replace, remove.

type Props = {
  name: string;
  check: FurnitureCheck;
  tint: number | null;
  /** Height above the floor (wall / hanging / table-top pieces), else null. */
  lift: number | null;
  options: CatalogItem[];
  onTurn: (by: number) => void;
  onLift: (by: number) => void;
  onCopy: () => void;
  onTint: (c: number | null) => void;
  onReplace: (c: CatalogItem) => void;
  onDelete: () => void;
  onDone: () => void;
  /** Kitchen counter / hob: open the counter stone. */
  onCounter?: () => void;
};

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export function ArrangeBar({ name, check, tint, lift, options, onTurn, onLift, onCopy, onTint, onReplace, onDelete, onDone, onCounter }: Props) {
  const { t } = useT();
  const verdict = check.fx === 'good' ? t('webVastu.ed.furnGood') : check.fx === 'ok' ? t('webVastu.ed.furnOk') : t('webVastu.ed.furnBad');
  const tip = (label: string, icon: ReactNode, onClick: () => void, color?: string) => (
    <Tooltip label={label} withinPortal={false}>
      <ActionIcon variant="subtle" color={color} radius="xl" onClick={onClick} aria-label={label}>{icon}</ActionIcon>
    </Tooltip>
  );
  // Clicks on the bar must not reach the 3D scene under it.
  return (
    <div className="vastu-arrange" role="toolbar" aria-label={name} onPointerDown={e => e.stopPropagation()}>
      <Tooltip label={`${verdict} · ${check.why}`} multiline w={240} withinPortal={false}>
        <span className="vastu-arrange-dot" data-fx={check.fx} aria-label={verdict} />
      </Tooltip>
      <span className="vastu-arrange-name">{name}</span>
      <span className="vastu-arrange-sep" />
      {tip(t('webVastu.lib.turnLeft'), <IconRotate size={17} />, () => onTurn(-15))}
      {tip(t('webVastu.lib.turnRight'), <IconRotateClockwise size={17} />, () => onTurn(15))}
      <Tooltip label={t('webVastu.lib.turn90')} withinPortal={false}>
        <ActionIcon variant="subtle" radius="xl" onClick={() => onTurn(90)} aria-label={t('webVastu.lib.turn90')}><Text size="xs" fw={700}>90°</Text></ActionIcon>
      </Tooltip>
      {lift != null && (
        <>
          {tip(t('webVastu.lib.lower'), <IconArrowBarDown size={17} />, () => onLift(-0.1))}
          <Text size="xs" c="dimmed" miw={34} ta="center">{t('webVastu.lib.liftCm', { n: Math.round(lift * 100) })}</Text>
          {tip(t('webVastu.lib.raise'), <IconArrowBarUp size={17} />, () => onLift(0.1))}
        </>
      )}
      <span className="vastu-arrange-sep" />
      {tip(t('webVastu.lib.copy'), <IconCopy size={17} />, onCopy)}
      <Popover position="top" shadow="md" withinPortal={false} trapFocus>
        <Popover.Target>
          <Tooltip label={t('webVastu.lib.colour')} withinPortal={false}>
            <ActionIcon variant="subtle" radius="xl" aria-label={t('webVastu.lib.colour')}><IconPalette size={17} /></ActionIcon>
          </Tooltip>
        </Popover.Target>
        <Popover.Dropdown>
          <Text size="xs" fw={600} mb={6}>{t('webVastu.lib.colour')}</Text>
          <div className="vastu-swatches">
            {TINTS.map(s => (
              <Tooltip key={s.id} label={t(`webVastu.lib.tint_${s.id}` as never)} withinPortal={false}>
                <UnstyledButton className={`vastu-swatch-btn${s.color == null ? ' natural' : ''}`} data-on={tint === s.color || undefined}
                  style={s.color != null ? { background: hex(s.color) } : undefined} aria-label={t(`webVastu.lib.tint_${s.id}` as never)} onClick={() => onTint(s.color)} />
              </Tooltip>
            ))}
          </div>
        </Popover.Dropdown>
      </Popover>
      {options.length > 0 && (
        <Popover position="top" shadow="md" width={240} withinPortal={false} trapFocus>
          <Popover.Target>
            <Tooltip label={t('webVastu.lib.replace')} withinPortal={false}>
              <ActionIcon variant="subtle" radius="xl" aria-label={t('webVastu.lib.replace')}><IconReplace size={17} /></ActionIcon>
            </Tooltip>
          </Popover.Target>
          <Popover.Dropdown p={6}>
            <Text size="xs" fw={600} px={6} pb={4}>{t('webVastu.lib.replace')}</Text>
            <ScrollArea.Autosize mah={220}>
              <Stack gap={2}>
                {options.map(c => {
                  const I = CATEGORY_ICON[c.category];
                  return (
                    <UnstyledButton key={c.id} className="vastu-lib-tab" onClick={() => onReplace(c)}>
                      <I size={16} stroke={1.6} /><span>{c.name}</span>
                    </UnstyledButton>
                  );
                })}
              </Stack>
            </ScrollArea.Autosize>
          </Popover.Dropdown>
        </Popover>
      )}
      {onCounter && tip(t('webVastu.lib.counter'), <IconDiamond size={17} />, onCounter)}
      {tip(t('webVastu.lib.delete'), <IconTrash size={17} />, onDelete, 'red')}
      <span className="vastu-arrange-sep" />
      {tip(t('webVastu.lib.done'), <IconCheck size={17} />, onDone)}
    </div>
  );
}
