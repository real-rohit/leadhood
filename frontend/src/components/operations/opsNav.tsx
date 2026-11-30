'use client';

import React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Tabs, Title } from '@mantine/core';
import api from '@/utils/api';

/** Operations menu entries the owner may rename (Ops settings → Names). */
export const OPS_NAV_IDS = [
  'section',
  'sec-work',
  'sec-watch',
  'sec-setup',
  'ops-planning',
  'ops-kaam-do',
  'ops-follow-up',
  'ops-forms',
  'ops-ek-nazar',
  'ops-stock',
  'ops-records',
  'ops-workflows',
  'ops-masters',
  'ops-buttons',
  'ops-people',
  'ops-settings',
] as const;
export type OpsNavId = (typeof OPS_NAV_IDS)[number];

/** The owner's names for the Operations menu (org setting `opsNavLabels`); fallback = default. */
export function useOpsNavLabels() {
  const { data } = useQuery({
    queryKey: ['organization-settings'],
    queryFn: () => api.get<Record<string, unknown>>('/organizations/settings'),
    staleTime: 5 * 60_000,
  });
  const saved = ((data as any)?.opsNavLabels ?? {}) as Partial<Record<OpsNavId, string>>;
  return {
    saved,
    label: (id: OpsNavId, fallback: string) => saved[id]?.trim() || fallback,
  };
}

/** True inside a hub page's tab (Workflows, People, Plan): the page there skips its own title. */
export const OpsEmbedded = React.createContext(false);

/** A page's title, hidden when the page is a tab of a hub page (the tab already names it). */
export function OpsPageTitle({ children }: { children: React.ReactNode }) {
  return React.useContext(OpsEmbedded) ? null : <Title order={2}>{children}</Title>;
}

/** Tabs kept in ?tab= so a reload or a shared link opens the same tab. */
export function UrlTabs({
  tabs,
}: {
  tabs: { value: string; label: string; panel: React.ReactNode }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const asked = params.get('tab');
  const current = tabs.some((x) => x.value === asked) ? asked! : tabs[0]?.value;
  return (
    <Tabs
      value={current}
      keepMounted={false}
      onChange={(v) => v && router.replace(`${pathname}?tab=${v}`, { scroll: false })}
    >
      <Tabs.List>
        {tabs.map((x) => (
          <Tabs.Tab key={x.value} value={x.value}>
            {x.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {tabs.map((x) => (
        <Tabs.Panel key={x.value} value={x.value} pt="md">
          <OpsEmbedded.Provider value>{x.panel}</OpsEmbedded.Provider>
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}
