'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Stack, Tabs, Text, Title } from '@mantine/core';
import { IconWand } from '@tabler/icons-react';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { TeamService } from '@/services/team.service';
import { BROWSER_HANDS_KEYS, BrowserHandsService } from '@/services/browser-hands.service';
import { DevicesTab } from '@/components/browser-hands/DevicesTab';
import { ActivityTab } from '@/components/browser-hands/ActivityTab';
import { LookupTab } from '@/components/browser-hands/LookupTab';
import { SettingsTab } from '@/components/browser-hands/SettingsTab';
import { SetupHelpersTab } from '@/components/browser-playbooks/SetupHelpersTab';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

/**
 * Browser hands (WS8): the Leadhood Capture side panel lets the AI read and act in a person's own
 * Chrome while they watch, one approved step at a time, and run phone lookups for data sets.
 * Devices, Activity and Phone lookup show the member's own rows (owner / admin see everyone's);
 * Settings is owner / admin only. Everything is off until Super Admin → Modules and the switch here.
 * Setup helpers (onboarding playbooks, Phase 3) work without the browser bridge and come first.
 */
export default function BrowserHandsPage() {
  const { t } = useT();
  const { userRole, isSuperAdmin } = usePermissions();
  const myUserId = useAuthStore((s) => s.userProfile?.id ?? null);
  const isAdmin = isSuperAdmin || userRole === 'owner' || userRole === 'admin';
  const [tab, setTab] = useState<string | null>('setup');
  useMcpHintsTab(tab);

  const statusQ = useQuery({
    queryKey: BROWSER_HANDS_KEYS.status,
    queryFn: BrowserHandsService.status,
    retry: false,
    staleTime: 60_000,
  });
  const teamQ = useQuery({ queryKey: ['team'], queryFn: TeamService.listUsers, enabled: isAdmin, staleTime: 5 * 60_000 });
  const members = teamQ.data?.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role }));
  const status = statusQ.data;
  const usable = !!status?.usable;

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>{t('webBrowserHands.title')}</Title>
        <Text c="dimmed" size="sm">
          {t('webBrowserHands.subtitle')}
        </Text>
      </div>

      {tab === 'setup' ? null : statusQ.isError ? (
        <Alert color="danger" variant="light">
          {(statusQ.error as Error).message}
        </Alert>
      ) : status && (!status.v2On || !status.moduleOn) ? (
        <Alert color="warning" variant="light" title={t('webBrowserHands.off.title')}>
          {t('webBrowserHands.off.module')}
        </Alert>
      ) : status && !status.enabled ? (
        <Alert color="warning" variant="light" title={t('webBrowserHands.off.title')}>
          {isAdmin ? t('webBrowserHands.off.enabledAdmin') : t('webBrowserHands.off.enabledMember')}
        </Alert>
      ) : status && !status.usable ? (
        <Alert color="warning" variant="light">
          {t('webBrowserHands.off.notUsable')}
        </Alert>
      ) : null}

      {tab !== 'setup' && (
        <Alert color="primary" variant="light" title={t('webBrowserHands.safety.title')}>
          <Text size="sm">{t('webBrowserHands.safety.body')}</Text>
        </Alert>
      )}

      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="setup" leftSection={<IconWand size={16} />}>
            {t('webBrowserPlaybooks.tab.setup')}
          </Tabs.Tab>
          <Tabs.Tab value="devices">{t('webBrowserHands.tab.devices')}</Tabs.Tab>
          <Tabs.Tab value="activity">{t('webBrowserHands.tab.activity')}</Tabs.Tab>
          <Tabs.Tab value="lookup">{t('webBrowserHands.tab.lookup')}</Tabs.Tab>
          {isAdmin && <Tabs.Tab value="settings">{t('webBrowserHands.tab.settings')}</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value="setup">
          <SetupHelpersTab />
        </Tabs.Panel>
        <Tabs.Panel value="devices">
          <DevicesTab isAdmin={isAdmin} members={members} myUserId={myUserId} />
        </Tabs.Panel>
        <Tabs.Panel value="activity">
          <ActivityTab isAdmin={isAdmin} members={members} myUserId={myUserId} usable={usable} />
        </Tabs.Panel>
        <Tabs.Panel value="lookup">
          <LookupTab isAdmin={isAdmin} members={members} myUserId={myUserId} usable={usable} />
        </Tabs.Panel>
        {isAdmin && (
          <Tabs.Panel value="settings">
            <SettingsTab status={status} />
          </Tabs.Panel>
        )}
      </Tabs>
    </Stack>
  );
}
