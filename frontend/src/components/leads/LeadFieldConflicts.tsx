'use client';

import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle } from '@tabler/icons-react';
import { LeadFieldValuesService, type LeadFieldConflict } from '@/services/lead-fields.service';
import { useT, type AppKey } from '@/i18n/app';

const SOURCE_LABEL: Record<string, AppKey> = {
  form: 'webSales.leadDetail.conflictSourceForm',
  person: 'webSales.leadDetail.conflictSourcePerson',
  chat: 'webSales.leadDetail.conflictSourceChat',
};

/**
 * "Form says X, chat says Y" (audit R7): a value from a form or a person that the AI was not allowed
 * to overwrite, next to what the chat said. One tap saves the right value (agent-confirmed).
 */
export function LeadFieldConflicts({ leadId, conflicts }: { leadId: string; conflicts: LeadFieldConflict[] }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const resolve = useMutation({
    mutationFn: (p: { key: string; pick: 'kept' | 'proposed' | 'dismiss' }) =>
      LeadFieldValuesService.resolveConflict(leadId, p.key, p.pick),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      notifications.show({ message: t('webSales.leadDetail.conflictSaved'), color: 'primary' });
    },
    onError: (err: unknown) =>
      notifications.show({
        message: err instanceof Error && err.message ? err.message : t('webSales.leadDetail.conflictFailed'),
        color: 'danger',
      }),
  });
  if (!conflicts.length) return null;
  const busy = (key: string) => resolve.isPending && resolve.variables?.key === key;
  return (
    <Alert color="warning" variant="light" icon={<IconAlertTriangle size={16} />} title={t('webSales.leadDetail.conflictTitle')}>
      <Stack gap="xs">
        <Text size="xs" c="dimmed">{t('webSales.leadDetail.conflictHint')}</Text>
        {conflicts.map((c) => (
          <Paper key={c.key} withBorder radius="sm" p="xs">
            <Text size="sm" fw={600} mb={4}>{c.label}</Text>
            <Stack gap={6}>
              {([['kept', c.kept], ['proposed', c.proposed]] as const).map(([pick, side]) => (
                <Group key={pick} justify="space-between" wrap="nowrap" gap="xs">
                  <Text size="sm" style={{ minWidth: 0 }}>
                    <Text span size="xs" c="dimmed">{t(SOURCE_LABEL[side.source] ?? SOURCE_LABEL.chat)} </Text>
                    <Text span fw={600}>{side.display}</Text>
                  </Text>
                  <Button
                    size="compact-xs"
                    variant={pick === 'kept' ? 'filled' : 'light'}
                    color="primary"
                    loading={busy(c.key) && resolve.variables?.pick === pick}
                    disabled={busy(c.key)}
                    onClick={() => resolve.mutate({ key: c.key, pick })}
                  >
                    {t('webSales.leadDetail.conflictUse')}
                  </Button>
                </Group>
              ))}
              <Group justify="flex-end">
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  disabled={busy(c.key)}
                  onClick={() => resolve.mutate({ key: c.key, pick: 'dismiss' })}
                >
                  {t('webSales.leadDetail.conflictDismiss')}
                </Button>
              </Group>
            </Stack>
          </Paper>
        ))}
      </Stack>
    </Alert>
  );
}
