'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { Badge, Button, Card, Group, Select, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TaskEngineAdmin, type SetupChange } from '@/services/task-engine.service';
import { GroupFilter } from '../groups';
import { useMyAccess } from './useTaskEngineRefs';
import { useTe, type TeKey } from '@/i18n/task-engine';

/** Setup history of the whole Task Engine (G6): by group, chain or kind; undo the latest of a thing. */
export function SetupHistory() {
  const { t, locale } = useTe();
  const qc = useQueryClient();
  const canUndo = useMyAccess().can('health');
  const [groupId, setGroupId] = useState<string | null>(null);
  const [scope, setScope] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const key = ['task-engine-setup-history', groupId, scope];
  const { data: rows, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => TaskEngineAdmin.setupHistory({ groupId: groupId ?? undefined, scope: scope ?? undefined }),
  });
  const undo = async (r: SetupChange) => {
    if (!(await askConfirm(t('chainHist.undoConfirm')))) return;
    setBusy(r.id);
    try {
      await TaskEngineAdmin.undoSetupChange(r.id);
      notifications.show({ color: 'success', message: t('chainHist.undoDone') });
      void qc.invalidateQueries({ queryKey: ['task-engine-setup-history'] });
      void qc.invalidateQueries({ queryKey: ['task-engine-templates'] });
      void qc.invalidateQueries({ queryKey: ['task-engine-groups'] });
      void qc.invalidateQueries({ queryKey: ['task-engine-settings'] });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setBusy(null);
    }
  };
  const who = (r: SetupChange) =>
    r.via === 'system' ? t('chainHist.system') : `${r.actorName ? t('chainHist.by', { name: r.actorName }) : ''}${r.via === 'mcp' ? ` · ${t('chainHist.viaMcp')}` : ''}`;
  const detail = (r: SetupChange) => {
    const keys = Object.keys(r.after ?? {}).filter((k) => !['templateIds', 'groupIds', 'checklistIds'].includes(k));
    return keys.length ? t('chainHist.fields', { list: keys.join(', ') }) : '';
  };
  return (
    <Stack gap="md">
      <Group align="flex-end">
        <GroupFilter value={groupId} onChange={setGroupId} />
        <Select
          w={200}
          clearable
          placeholder={t('setupHist.allKinds')}
          value={scope}
          onChange={setScope}
          data={(['chain', 'group', 'settings', 'checklist', 'bulk'] as const).map((s) => ({
            value: s,
            label: t(`setupHist.scope.${s}` as TeKey),
          }))}
        />
      </Group>
      {isLoading ? null : !rows?.length ? (
        <Text c="dimmed">{t('chainHist.empty')}</Text>
      ) : (
        <Stack gap={6}>
          {rows.map((r) => (
            <Card key={r.id} withBorder p="xs" radius="sm">
              <Group justify="space-between" wrap="nowrap" gap="xs">
                <Stack gap={0} style={{ minWidth: 0 }}>
                  <Group gap={6}>
                    <Badge size="xs" variant="light">
                      {t(`setupHist.scope.${r.scope}` as TeKey)}
                    </Badge>
                    <Text size="sm">
                      {t(`setupHist.a.${r.action}` as TeKey)}
                      {r.targetName || r.stepKey ? ` — ${r.targetName ?? r.stepKey}` : ''}
                      {r.undoneAt ? ` (${t('chainHist.undone')})` : ''}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed" truncate>
                    {new Date(r.createdAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} {who(r)}
                    {detail(r) ? ` · ${detail(r)}` : ''}
                  </Text>
                </Stack>
                {canUndo && r.canUndo && (
                  <Button size="xs" variant="default" loading={busy === r.id} onClick={() => void undo(r)}>
                    {t('chainHist.undo')}
                  </Button>
                )}
              </Group>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
