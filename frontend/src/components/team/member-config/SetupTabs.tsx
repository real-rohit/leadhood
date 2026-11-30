'use client';

import { Box, Tabs, Tooltip } from '@mantine/core';
import { useState } from 'react';
import { useT, type AppKey } from '@/i18n/app';
import { SECTION_OF_KEY, type FormSection } from './MemberConfigForm';
import type { ConfigKey } from './types';

export type SetupTab = 'profile' | FormSection;

const TAB_LABEL: Record<SetupTab, AppKey> = {
  profile: 'webSettings.setup.tab.profile',
  pages: 'webSettings.setup.tab.pages',
  tasks: 'webSettings.setup.tab.tasks',
  cards: 'webSettings.setup.tab.cards',
  app: 'webSettings.setup.tab.app',
  uploads: 'webSettings.setup.tab.uploads',
};

/** The open tab, kept in ?tab= so a reload or a shared link opens the same one. */
export function useSetupTab(tabs: SetupTab[]): [SetupTab, (t: SetupTab) => void] {
  const [tab, setTab] = useState<SetupTab>(() => {
    if (typeof window === 'undefined') return tabs[0];
    const asked = new URLSearchParams(window.location.search).get('tab') as SetupTab | null;
    return asked && tabs.includes(asked) ? asked : tabs[0];
  });
  const change = (next: SetupTab) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  };
  return [tabs.includes(tab) ? tab : tabs[0], change];
}

/**
 * The member / template setup tabs. A dot marks tabs with unsaved changes.
 * `profileLabel` names the first tab (Profile for a member, Details for a template).
 */
export function SetupTabs({
  tabs,
  value,
  onChange,
  dirtyKeys = [],
  profileLabel = 'webSettings.setup.tab.profile',
}: {
  tabs: SetupTab[];
  value: SetupTab;
  onChange: (tab: SetupTab) => void;
  dirtyKeys?: ConfigKey[];
  profileLabel?: AppKey;
}) {
  const { t } = useT();
  const dirty = new Set(dirtyKeys.map((k) => SECTION_OF_KEY[k]));
  return (
    <Box mb="lg" style={{ overflowX: 'auto' }}>
      <Tabs value={value} onChange={(v) => v && onChange(v as SetupTab)} variant="pills" radius="xl">
        <Tabs.List style={{ flexWrap: 'nowrap' }}>
          {tabs.map((tab) => (
            <Tabs.Tab
              key={tab}
              value={tab}
              rightSection={
                tab !== 'profile' && dirty.has(tab) ? (
                  <Tooltip label={t('webSettings.setup.unsavedHere')} withArrow>
                    <Box
                      w={7}
                      h={7}
                      style={{ borderRadius: '50%', background: 'var(--mantine-color-caution-6)' }}
                    />
                  </Tooltip>
                ) : undefined
              }
            >
              {t(tab === 'profile' ? profileLabel : TAB_LABEL[tab])}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
    </Box>
  );
}
