'use client';

import React from 'react';
import { Alert, Badge, Button, Group, Select, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import {
  CASCADE_SETTING_KEYS,
  TaskEngineAdmin,
  type SettingsScope,
  type TaskEngineSettings,
} from '@/services/task-engine.service';
import { useWorkGroups } from '../groups';
import { useTe, type TeKey } from '@/i18n/task-engine';

/** "org" | "g:<groupId>" | "c:<templateId>" */
export type ScopeKey = string;

export const scopeTarget = (key: ScopeKey): { groupId?: string; templateId?: string } | null =>
  key.startsWith('g:') ? { groupId: key.slice(2) } : key.startsWith('c:') ? { templateId: key.slice(2) } : null;

/** Only the keys a group or chain may override go to an override (G4). */
export function cascadePart(patch: Partial<TaskEngineSettings>): Partial<TaskEngineSettings> {
  return Object.fromEntries(
    Object.entries(patch).filter(([k]) => (CASCADE_SETTING_KEYS as readonly string[]).includes(k)),
  ) as Partial<TaskEngineSettings>;
}

/** Picker: the org, each group, each chain — whose settings the tabs below show. */
export function ScopePicker({ value, onChange }: { value: ScopeKey; onChange: (v: ScopeKey) => void }) {
  const { t } = useTe();
  const { data: groups } = useWorkGroups();
  const { data: chains } = useQuery({ queryKey: ['task-engine-templates'], queryFn: () => TaskEngineAdmin.templates() });
  if (!groups?.length && (chains?.length ?? 0) < 2) return null;
  return (
    <Select
      label={t('scope.label')}
      description={t('scope.hint')}
      w={340}
      allowDeselect={false}
      value={value}
      onChange={(v) => onChange(v ?? 'org')}
      data={[
        { group: t('scope.org'), items: [{ value: 'org', label: t('scope.wholeOrg') }] },
        ...(groups?.length
          ? [{ group: t('scope.groups'), items: groups.map((g) => ({ value: `g:${g.id}`, label: g.path })) }]
          : []),
        ...(chains?.length ? [{ group: t('scope.chains'), items: chains.map((c) => ({ value: `c:${c.id}`, label: c.name })) }] : []),
      ]}
    />
  );
}

/** What this group / chain overrides, where the rest comes from, and "back to inherited". */
export function ScopeBanner({
  view,
  canEdit,
  onChanged,
}: {
  view: SettingsScope;
  canEdit: boolean;
  onChanged: (v: SettingsScope) => void;
}) {
  const { t } = useTe();
  const own = Object.keys(view.overrides ?? {});
  const inherited = Object.entries(view.sources).filter(([k, src]) => !k.includes('.') && !own.includes(k) && src);
  const label = (k: string) => t(`scope.key.${k}` as TeKey);
  const clear = async (key: string) => {
    const target = view.target.kind === 'group' ? { groupId: view.target.id! } : { templateId: view.target.id! };
    try {
      onChanged(await TaskEngineAdmin.saveOverride(target, {}, [key]));
      notifications.show({ color: 'success', message: t('scope.cleared', { key: label(key) }) });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    }
  };
  return (
    <Alert color="info" variant="light" title={t('scope.title', { name: view.target.name ?? '' })}>
      <Stack gap={6}>
        <Text size="sm">{t('scope.onlyThese', { list: CASCADE_SETTING_KEYS.map(label).join(', ') })}</Text>
        {own.length ? (
          <Group gap={6}>
            <Text size="sm" fw={600}>
              {t('scope.ownHere')}
            </Text>
            {own.map((k) => (
              <Badge key={k} variant="light" rightSection={
                canEdit ? (
                  <Button size="compact-xs" variant="subtle" onClick={() => void clear(k)}>
                    {t('scope.backToInherited')}
                  </Button>
                ) : undefined
              }>
                {label(k)}
              </Badge>
            ))}
          </Group>
        ) : (
          <Text size="sm" c="dimmed">
            {t('scope.noneHere')}
          </Text>
        )}
        {inherited.length > 0 && (
          <Text size="sm" c="dimmed">
            {inherited.map(([k, src]) => t('scope.inheritedFrom', { key: label(k), name: src!.name })).join(' · ')}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}
