'use client';

import type { ReactNode } from 'react';
import { Menu } from '@mantine/core';
import { IconCheck, IconPencil, IconPlus } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { deskName, type MyDesk } from './api';

/**
 * The desk picker menu, shared by the desk page on the desktop (DeskDesktop's title pill) and the
 * Classic home (ClassicHome's "More desks"). Lists the member's desks with a tick on the open one,
 * plus "Edit desks" (or "Create a desk" when there are none) for those who may manage desks.
 * `children` is the button that opens it.
 */
export function DeskSwitcherMenu({
  desks,
  currentId,
  canManage,
  onPick,
  onEdit,
  children,
  extraTop,
}: {
  desks: MyDesk[];
  currentId: string | null;
  canManage: boolean;
  onPick: (deskId: string) => void;
  onEdit: () => void;
  children: ReactNode;
  /** Items above the desks (the Classic home puts "My widgets" here). */
  extraTop?: ReactNode;
}) {
  const { t } = useT();
  return (
    <Menu position="bottom-start" radius="md" shadow="md" withinPortal>
      <Menu.Target>{children}</Menu.Target>
      <Menu.Dropdown>
        {extraTop}
        <Menu.Label>{t('webDesktopDesks.switcher.label')}</Menu.Label>
        {desks.map((d) => (
          <Menu.Item key={d.id} onClick={() => onPick(d.id)} rightSection={d.id === currentId ? <IconCheck size={14} /> : null} data-testid={`desk-pick-${d.id}`}>
            {deskName(d, t)}
          </Menu.Item>
        ))}
        {canManage ? (
          <>
            <Menu.Divider />
            <Menu.Item leftSection={desks.length ? <IconPencil size={14} /> : <IconPlus size={14} />} onClick={onEdit} data-testid="desk-edit">
              {desks.length ? t('webDesktopDesks.switcher.edit') : t('webDesktopDesks.drawer.create')}
            </Menu.Item>
          </>
        ) : null}
      </Menu.Dropdown>
    </Menu>
  );
}
