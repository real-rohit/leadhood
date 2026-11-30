'use client';

import { Menu, Text } from '@mantine/core';

export type MenuAt = { x: number; y: number };
export type DesktopMenuItem = {
  key: string;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** A short line under a disabled item (why it is off). */
  note?: string;
};

/** A right-click menu at a point (dock and Launchpad icons). */
export function DesktopMenu({ at, items, onClose }: { at: MenuAt | null; items: DesktopMenuItem[]; onClose: () => void }) {
  return (
    <Menu opened={Boolean(at)} onChange={(o) => !o && onClose()} position="top" withinPortal shadow="lg" radius="md">
      <Menu.Target>
        <span aria-hidden style={{ position: 'fixed', left: at?.x ?? -10, top: at?.y ?? -10, width: 1, height: 1, pointerEvents: 'none' }} />
      </Menu.Target>
      <Menu.Dropdown>
        {items.map((it) => (
          <Menu.Item
            key={it.key}
            disabled={it.disabled}
            color={it.danger ? 'danger' : undefined}
            onClick={() => {
              it.onClick?.();
              onClose();
            }}
          >
            {it.label}
            {it.note ? (
              <Text size="xs" c="dimmed">
                {it.note}
              </Text>
            ) : null}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
