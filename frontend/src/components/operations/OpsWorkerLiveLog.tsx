'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Card, Center, Group, Loader, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import {
  OpsFormsService,
  type OpsForm,
  type OpsWorkerLogItem,
} from '@/services/operations.service';
import {
  formatAmPmDateTime,
  type OpsFieldDefinition,
} from '@/components/operations/ops-field-types';
import type { User } from '@/services/team.service';
import { useT, type AppT } from '@/i18n/app';

function labelFor(fields: OpsFieldDefinition[] | undefined, key: string): string {
  for (const f of fields ?? []) {
    if (f.key === key) return f.label || key;
    if (f.fields?.length) {
      const nested = labelFor(f.fields, key);
      if (nested !== key) return nested;
    }
  }
  return key;
}

function shortValue(value: unknown, t: AppT): string | null {
  if (value == null || value === '') return null;
  if (typeof value === 'boolean') return value ? t('app.yes') : t('app.no');
  if (Array.isArray(value)) {
    const text = value
      .map((item) =>
        item && typeof item === 'object' && 'fileName' in item
          ? String((item as { fileName?: string }).fileName)
          : String(item),
      )
      .filter(Boolean)
      .slice(0, 2)
      .join(', ');
    return text || null;
  }
  if (typeof value === 'object') return null;
  const text = String(value).trim();
  if (!text || text.length > 48) return null;
  return text;
}

function lineFor(row: OpsWorkerLogItem, t: AppT) {
  const name = row.submitterName?.trim() || t('app.unknown');
  const bits: string[] = [];
  for (const [key, value] of Object.entries(row.payload ?? {})) {
    const shown = shortValue(value, t);
    if (!shown) continue;
    bits.push(`${labelFor(row.formSnapshot, key)} ${shown}`);
    if (bits.length >= 2) break;
  }
  const detail = bits.length ? ` — ${bits.join(', ')}` : '';
  return t('webWork.opsUi.logLine', { name, form: row.formName, detail });
}

function formAssignedTo(form: OpsForm, user: User) {
  if (form.deletedAt || form.status === 'archived') return false;
  const audience = form.audience;
  if (!audience || audience.mode === 'all') return true;
  if (audience.mode === 'roles') {
    return (audience.roles ?? []).includes(user.role as 'agent' | 'manager');
  }
  return (audience.userIds ?? []).includes(user.id);
}

export function OpsWorkerLiveLog({
  forms,
  users,
}: {
  forms: OpsForm[];
  users: User[];
}) {
  const { t } = useT();
  const [userId, setUserId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['ops-worker-log'],
    queryFn: () => OpsFormsService.listWorkerLog(),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const entries = useMemo(() => data?.entries ?? [], [data]);
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  useEffect(() => {
    const ids = entries.map((s) => s.id);
    if (!seen.current) {
      seen.current = new Set(ids);
      return;
    }
    const arrived = ids.filter((id) => !seen.current!.has(id));
    seen.current = new Set(ids);
    if (!arrived.length) return;
    setFresh(new Set(arrived));
    const timer = window.setTimeout(() => setFresh(new Set()), 8000);
    return () => window.clearTimeout(timer);
  }, [entries]);

  const lastByUserForm = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of data?.lastFilled ?? []) {
      if (!row.userId) continue;
      map.set(`${row.userId}:${row.formId}`, row.at);
    }
    return map;
  }, [data?.lastFilled]);

  const selected = users.find((u) => u.id === userId) ?? null;
  const assigned = selected
    ? forms.filter((form) => formAssignedTo(form, selected))
    : [];

  const rows = userId ? entries.filter((row) => row.submittedBy === userId) : entries;
  const people = new Set(entries.map((r) => r.submitterName?.trim() || 'Unknown')).size;

  const userOptions = [...users]
    .sort((a, b) => (a.name || a.email || '').localeCompare(b.name || b.email || ''))
    .map((u) => ({ value: u.id, label: u.name || u.email || u.id }));

  return (
    <Stack gap="sm" p="md">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <div>
          <Text fw={600}>{t('webWork.opsUi.weekWork')}</Text>
          <Text size="xs" c="dimmed">
            {entries.length
              ? t('webWork.opsUi.weekSummaryPeople', { n: entries.length, people })
              : t('webWork.opsUi.weekSummary', { n: entries.length })}
          </Text>
        </div>
        <Group gap="sm">
          <Select
            placeholder={t('webWork.opsUi.allUsers')}
            clearable
            searchable
            data={userOptions}
            value={userId}
            onChange={setUserId}
            w={240}
          />
          <Badge size="sm" variant="light" color="primary">
            {t('webWork.opsUi.every15s')}
          </Badge>
        </Group>
      </Group>

      {selected && (
        <Card withBorder p="sm">
          <Text size="sm" fw={600} mb="xs">
            {t('webWork.opsUi.formsAssignedTo', { name: selected.name || selected.email })}
          </Text>
          {assigned.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('webWork.opsUi.noFormsAssigned')}
            </Text>
          ) : (
            <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }}>
              {assigned.map((form) => {
                const at = lastByUserForm.get(`${selected.id}:${form.id}`);
                return (
                  <div key={form.id}>
                    <Text size="sm" fw={500}>
                      {form.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {at ? t('webWork.opsUi.lastFilled', { when: formatAmPmDateTime(at) }) : t('webWork.opsUi.notFilledYet')}
                    </Text>
                  </div>
                );
              })}
            </SimpleGrid>
          )}
        </Card>
      )}

      {isLoading ? (
        <Center py="xl">
          <Loader size="sm" />
        </Center>
      ) : rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {userId ? t('webWork.opsUi.userNoFormsWeek') : t('webWork.opsUi.noSubmissionsWeek')}
        </Text>
      ) : (
        <Stack gap={6}>
          {rows.map((row) => (
            <Group
              key={row.id}
              gap="xs"
              wrap="nowrap"
              align="flex-start"
              p={6}
              style={{
                borderRadius: 8,
                background: fresh.has(row.id) ? 'var(--mantine-color-primary-light)' : undefined,
              }}
            >
              <Text size="sm" style={{ flex: 1 }}>
                {lineFor(row, t)}
              </Text>
              <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                {formatAmPmDateTime(row.createdAt)}
              </Text>
            </Group>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
