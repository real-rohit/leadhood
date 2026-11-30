'use client';

/**
 * Super Admin → Platform Control: tenants with health and usage, the platform template library
 * (one mechanism for every configurable area), push flows with a preview, the Leadhood access log and
 * the platform agent. Used by /dashboard/platform (classic + Desktop mode window) and /admin/platform.
 * URL: ?tab=overview|tenants|templates|audit|agent. Alt + 1…5 switch tabs.
 */
import { useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Group, Stack, Tabs, Text, Title } from '@mantine/core';
import { Badge } from './Tag';
import { useHotkeys } from '@mantine/hooks';
import { IconLock, IconShieldCheck } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { OverviewTab } from './OverviewTab';
import { TenantsTab } from './TenantsTab';
import { TemplatesTab } from './TemplatesTab';
import { AuditTab } from './AuditTab';
import { AgentTab } from './AgentTab';
import { Shortcut, StateBlock } from './states';
import classes from './platform.module.css';

export const PLATFORM_TABS = ['overview', 'tenants', 'templates', 'audit', 'agent'] as const;
export type PlatformTab = (typeof PLATFORM_TABS)[number];

const TAB_LABEL: Record<PlatformTab, AppKey> = {
  overview: 'webPlatform.tab.overview',
  tenants: 'webPlatform.tab.tenants',
  templates: 'webPlatform.tab.templates',
  audit: 'webPlatform.tab.audit',
  agent: 'webPlatform.tab.agent',
};

export function PlatformControlCenter() {
  const { t } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const profile = useAuthStore((s) => s.userProfile);
  const raw = params.get('tab');
  const tab: PlatformTab = (PLATFORM_TABS as readonly string[]).includes(raw ?? '') ? (raw as PlatformTab) : 'overview';
  const setTab = useCallback(
    (next: string | null) => {
      const q = new URLSearchParams(params.toString());
      q.set('tab', next || 'overview');
      router.replace(`${pathname}?${q.toString()}`);
    },
    [params, pathname, router],
  );
  useHotkeys(PLATFORM_TABS.map((id, i) => [`alt+${i + 1}`, () => setTab(id)] as [string, () => void]));

  if (!profile?.isSuperAdmin) {
    return (
      <StateBlock
        testId="platform-locked"
        tone="primary"
        icon={<IconLock size={22} />}
        title={t('webPlatform.title')}
        text={t('webPlatform.onlySuperAdmin')}
      />
    );
  }

  return (
    <Stack gap="lg" data-testid="platform-control">
      <Stack gap={4}>
        <Group gap="xs" wrap="wrap">
          <Title order={2}>{t('webPlatform.title')}</Title>
          <Badge variant="light" color="primary" leftSection={<IconShieldCheck size={12} />}>
            {t('webPlatform.superAdmin')}
          </Badge>
        </Group>
        <Text size="sm" c="dimmed" maw={760}>
          {t('webPlatform.subtitle')}
        </Text>
      </Stack>
      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List style={{ flexWrap: 'wrap' }}>
          {PLATFORM_TABS.map((id, i) => (
            <Tabs.Tab key={id} value={id} rightSection={<span className={classes.tabkey}><Shortcut keys={['Alt', String(i + 1)]} /></span>}>
              {t(TAB_LABEL[id])}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value="overview" pt="lg">
          <OverviewTab onTab={setTab} />
        </Tabs.Panel>
        <Tabs.Panel value="tenants" pt="lg">
          <TenantsTab />
        </Tabs.Panel>
        <Tabs.Panel value="templates" pt="lg">
          <TemplatesTab />
        </Tabs.Panel>
        <Tabs.Panel value="audit" pt="lg">
          <AuditTab />
        </Tabs.Panel>
        <Tabs.Panel value="agent" pt="lg">
          <AgentTab />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
