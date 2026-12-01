'use client';

import { useState } from 'react';
import { Button, Menu } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { APP_MESSAGES, useT, type AppKey } from '@/i18n/app';
import { PlaybookDrawer } from './PlaybookDrawer';

const title = (t: (k: AppKey) => string, key: string) => {
  const k = `webBrowserPlaybooks.pb.${key}.title`;
  return k in APP_MESSAGES ? t(k as AppKey) : key;
};

/**
 * "Do it with Leadhood Agent" on a settings page: opens the setup helper(s) for that page. One key = a
 * button; several = a menu. The same helpers are on MCP (start_browser_playbook) and on the app.
 */
export function DoItWithAgentButton({ playbooks, size = 'xs' }: { playbooks: string[]; size?: 'xs' | 'sm' }) {
  const { t } = useT();
  const [open, setOpen] = useState<string | null>(null);
  const drawer = <PlaybookDrawer playbookKey={open} opened={!!open} onClose={() => setOpen(null)} />;
  if (playbooks.length === 1) {
    return (
      <>
        <Button size={size} variant="light" leftSection={<IconSparkles size={14} />} onClick={() => setOpen(playbooks[0])}>
          {t('webBrowserPlaybooks.button')}
        </Button>
        {drawer}
      </>
    );
  }
  return (
    <>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <Button size={size} variant="light" leftSection={<IconSparkles size={14} />}>
            {t('webBrowserPlaybooks.button')}
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {playbooks.map((k) => (
            <Menu.Item key={k} onClick={() => setOpen(k)}>{title(t, k)}</Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
      {drawer}
    </>
  );
}
