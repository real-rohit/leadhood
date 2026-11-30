'use client';

import React, { useState } from 'react';
import { Alert, Center, Loader, Stack, Tabs } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TaskEngineAdmin, type TaskEngineSettings } from '@/services/task-engine.service';
import { ChainEditor } from '@/components/task-engine/settings/ChainEditor';
import { AlertsSettings } from '@/components/task-engine/settings/AlertsSettings';
import { CalendarSettings } from '@/components/task-engine/settings/CalendarSettings';
import { GoLivePanel } from '@/components/task-engine/settings/GoLivePanel';
import { LiveFlowPanel } from '@/components/task-engine/settings/LiveFlowPanel';
import { RulesSettings } from '@/components/task-engine/settings/RulesSettings';
import { GroupsSettings } from '@/components/task-engine/settings/GroupsSettings';
import { SetupHistory } from '@/components/task-engine/settings/SetupHistory';
import { MissingInfoSettings } from '@/components/task-engine/settings/MissingInfoSettings';
import { QuestionsSettings } from '@/components/task-engine/settings/QuestionsSettings';
import { PermissionsSettings } from '@/components/task-engine/settings/PermissionsSettings';
import {
  ScopeBanner,
  ScopePicker,
  cascadePart,
  scopeTarget,
  type ScopeKey,
} from '@/components/task-engine/settings/SettingsScope';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useTe } from '@/i18n/task-engine';

export type SettingsTab =
  | 'chain' | 'groups' | 'rules' | 'alerts' | 'calendar' | 'golive' | 'live'
  | 'missing' | 'questions' | 'history' | 'permissions';

/**
 * Task Engine settings: everything the owner can change without a developer —
 * steps, forms, people, days, routes, alerts, holidays — plus go-live.
 * `only` picks the tabs a page shows (Workflows: chain + go-live; Ops settings: the rest).
 */
export function TaskEngineSettingsView({ only, extra }: { only: SettingsTab[]; extra?: { value: string; label: string; panel: React.ReactNode }[] }) {
  const { t } = useTe();
  // Each tab follows the owner's permission for its area (Settings → Permissions).
  const { can } = useMyAccess();
  const canChains = can('chains');
  const canSettings = can('settings');
  const canEdit = canChains || can('groups') || canSettings;
  const queryClient = useQueryClient();
  const { data: settings, isLoading } = useQuery({
    queryKey: ['task-engine-settings'],
    queryFn: () => TaskEngineAdmin.settings(),
  });
  const onSaved = (s: TaskEngineSettings) => queryClient.setQueryData(['task-engine-settings'], s);
  // G4 ladder: Rules / Alerts / Calendar for the org, one group or one chain.
  const [scope, setScope] = useState<ScopeKey>('org');
  const target = scopeTarget(scope);
  const scopeQuery = useQuery({
    queryKey: ['task-engine-settings-scope', scope],
    queryFn: () => TaskEngineAdmin.settingsScope(target!),
    enabled: !!target,
  });
  const scoped = target ? scopeQuery.data : undefined;
  const scopedSave = target
    ? async (patch: Partial<TaskEngineSettings>, clear: string[] = []) => {
        const v = await TaskEngineAdmin.saveOverride(target, cascadePart(patch), clear);
        queryClient.setQueryData(['task-engine-settings-scope', scope], v);
        return v.settings;
      }
    : undefined;
  const shown = target ? scoped?.settings : settings;
  const shownLoading = target ? scopeQuery.isLoading : isLoading;
  const scopeBar = (
    <Stack gap="sm" mb="md">
      <ScopePicker value={scope} onChange={setScope} />
      {scoped && (
        <ScopeBanner
          view={scoped}
          canEdit={canSettings}
          onChanged={(v) => queryClient.setQueryData(['task-engine-settings-scope', scope], v)}
        />
      )}
    </Stack>
  );
  const scopedSaved = (s: TaskEngineSettings) => {
    if (!target) onSaved(s);
  };
  // The chain open in Chain and Go-live (null = the first one).
  // ?chain= (e.g. from Plan → Daily limits) opens that chain.
  const [chainId, setChainId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('chain'),
  );

  const show = (tab: SettingsTab) => only.includes(tab);
  return (
    <Stack gap="lg">
      {!canEdit && (
        <Alert color="info">{t('settings.viewOnly')}</Alert>
      )}
      <Tabs defaultValue={only[0]} keepMounted={false}>
        <Tabs.List>
          {show('chain') && <Tabs.Tab value="chain">{t('settings.tabChain')}</Tabs.Tab>}
          {show('groups') && <Tabs.Tab value="groups">{t('settings.tabGroups')}</Tabs.Tab>}
          {show('rules') && <Tabs.Tab value="rules">{t('settings.tabRules')}</Tabs.Tab>}
          {show('alerts') && <Tabs.Tab value="alerts">{t('settings.tabAlerts')}</Tabs.Tab>}
          {show('calendar') && <Tabs.Tab value="calendar">{t('settings.tabCalendar')}</Tabs.Tab>}
          {show('golive') && <Tabs.Tab value="golive">{t('settings.tabGoLive')}</Tabs.Tab>}
          {show('live') && <Tabs.Tab value="live">{t('live.tab')}</Tabs.Tab>}
          {show('missing') && <Tabs.Tab value="missing">{t('mi.tab')}</Tabs.Tab>}
          {show('questions') && <Tabs.Tab value="questions">{t('q.set.tab')}</Tabs.Tab>}
          {show('history') && <Tabs.Tab value="history">{t('setupHist.title')}</Tabs.Tab>}
          {show('permissions') && <Tabs.Tab value="permissions">{t('perm.tab')}</Tabs.Tab>}
          {extra?.map((x) => (
            <Tabs.Tab key={x.value} value={x.value}>{x.label}</Tabs.Tab>
          ))}
        </Tabs.List>
        {show('chain') && (
        <Tabs.Panel value="chain" pt="md">
          <ChainEditor canEdit={canChains} canFix={can('health')} chainId={chainId} onChainChange={setChainId} />
        </Tabs.Panel>
        )}
        {show('groups') && (
        <Tabs.Panel value="groups" pt="md">
          <GroupsSettings canEdit={can('groups')} />
        </Tabs.Panel>
        )}
        {show('rules') && (
        <Tabs.Panel value="rules" pt="md">
          {scopeBar}
          {shownLoading || !shown ? (
            <Center h={120}>
              <Loader />
            </Center>
          ) : (
            <RulesSettings
              key={scope}
              settings={shown}
              onSaved={scopedSaved}
              canEdit={canSettings}
              saveTo={scopedSave}
            />
          )}
        </Tabs.Panel>
        )}
        {show('alerts') && (
        <Tabs.Panel value="alerts" pt="md">
          {scopeBar}
          {shownLoading || !shown ? (
            <Center h={120}>
              <Loader />
            </Center>
          ) : (
            <AlertsSettings
              key={scope}
              settings={shown}
              scopeView={scoped}
              onSaved={scopedSaved}
              canEdit={canSettings}
              saveTo={scopedSave}
            />
          )}
        </Tabs.Panel>
        )}
        {show('calendar') && (
        <Tabs.Panel value="calendar" pt="md">
          {scopeBar}
          {shownLoading || !shown ? (
            <Center h={120}>
              <Loader />
            </Center>
          ) : (
            <CalendarSettings
              key={scope}
              settings={shown}
              onSaved={scopedSaved}
              canEdit={canSettings}
              saveTo={scopedSave}
            />
          )}
        </Tabs.Panel>
        )}
        {show('golive') && (
        <Tabs.Panel value="golive" pt="md">
          <GoLivePanel canEdit={canChains} chainId={chainId} onChainChange={setChainId} />
        </Tabs.Panel>
        )}

        {show('live') && (
        <Tabs.Panel value="live" pt="md">
          <LiveFlowPanel chainId={chainId} onChainChange={setChainId} />
        </Tabs.Panel>
        )}
        {show('missing') && (
        <Tabs.Panel value="missing" pt="md">
          <MissingInfoSettings />
        </Tabs.Panel>
        )}
        {show('questions') && (
        <Tabs.Panel value="questions" pt="md">
          {scopeBar}
          {shownLoading || !shown ? (
            <Center h={120}>
              <Loader />
            </Center>
          ) : (
            <QuestionsSettings
              key={scope}
              settings={shown}
              onSaved={scopedSaved}
              canEdit={canSettings}
              saveTo={scopedSave}
            />
          )}
        </Tabs.Panel>
        )}
        {show('history') && (
        <Tabs.Panel value="history" pt="md">
          <SetupHistory />
        </Tabs.Panel>
        )}
        {show('permissions') && (
        <Tabs.Panel value="permissions" pt="md">
          {isLoading || !settings ? (
            <Center h={120}>
              <Loader />
            </Center>
          ) : (
            <PermissionsSettings settings={settings} onSaved={onSaved} />
          )}
        </Tabs.Panel>
        )}
        {extra?.map((x) => (
          <Tabs.Panel key={x.value} value={x.value} pt="md">{x.panel}</Tabs.Panel>
        ))}
      </Tabs>
    </Stack>
  );
}
