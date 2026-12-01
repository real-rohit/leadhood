'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Tabs } from '@mantine/core';
import { MEMORY_KEYS, MemoryService } from '@/services/memory.service';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { MemoryTab } from './MemoryTab';
import { SchedulesTab } from './SchedulesTab';
import { HistoryTab } from './HistoryTab';
import { HealthTab } from './HealthTab';
import { MemoryV2Tab } from './MemoryV2Tab';

export type BrainTab = 'memory' | 'facts' | 'schedules' | 'history' | 'health';
const BASE_TABS: BrainTab[] = ['memory', 'schedules', 'history', 'health'];
/** `facts` (memory v2) shows only while the agentMemoryV2 module is on. */
const V2_TABS: BrainTab[] = ['memory', 'facts', 'schedules', 'history', 'health'];
const storageKey = (userId: string) => `vq.brain.tab.${userId}`;

/** Mantine Tabs (role="tablist"); the chosen tab is remembered per member in localStorage. */
export function BrainTabs({ userId, self, memberName, initial }: { userId: string; self: boolean; memberName: string; initial?: BrainTab | null }) {
  const { t } = useT();
  const memQ = useQuery({ queryKey: MEMORY_KEYS.settings, queryFn: () => MemoryService.settings(), retry: false, staleTime: 60_000 });
  const TABS = memQ.data?.enabled ? V2_TABS : BASE_TABS;
  const [tab, setTab] = useState<BrainTab>(initial && V2_TABS.includes(initial) ? initial : 'memory');
  const shown: BrainTab = TABS.includes(tab) ? tab : 'memory';
  useMcpHintsTab(shown);
  useEffect(() => {
    if (initial && TABS.includes(initial)) return;
    try {
      const saved = window.localStorage.getItem(storageKey(userId)) as BrainTab | null;
      if (saved && TABS.includes(saved)) setTab(saved);
    } catch {
      /* per-viewer convenience only */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TABS grows once memory v2 is known
  }, [userId, initial, memQ.data?.enabled]);
  const change = (v: string | null) => {
    if (!v || !TABS.includes(v as BrainTab)) return;
    setTab(v as BrainTab);
    try {
      window.localStorage.setItem(storageKey(userId), v);
    } catch {
      /* ignore */
    }
  };
  return (
    <Tabs value={shown} onChange={change} keepMounted={false}>
      <Tabs.List aria-label={t('webAgent.brain.title')}>
        {TABS.map((k) => (
          <Tabs.Tab key={k} value={k}>
            {t(`webAgent.brain.tabs.${k}` as 'webAgent.brain.tabs.memory')}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      <Tabs.Panel value="memory" pt="md">
        <MemoryTab userId={userId} self={self} memberName={memberName} />
      </Tabs.Panel>
      {TABS.includes('facts') && (
        <Tabs.Panel value="facts" pt="md">
          <MemoryV2Tab userId={userId} self={self} />
        </Tabs.Panel>
      )}
      <Tabs.Panel value="schedules" pt="md">
        <SchedulesTab userId={userId} />
      </Tabs.Panel>
      <Tabs.Panel value="history" pt="md">
        <HistoryTab userId={userId} />
      </Tabs.Panel>
      <Tabs.Panel value="health" pt="md">
        <HealthTab userId={userId} />
      </Tabs.Panel>
    </Tabs>
  );
}
