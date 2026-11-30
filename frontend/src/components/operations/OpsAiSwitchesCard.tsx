'use client';

import { Paper, SegmentedControl, Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { OpsFormsService, type OpsAiSettings } from '@/services/operations.service';

/** Operations AI (owner / admin): how big the MCP tool list is for the owner's own AI. */
export function OpsAiSwitchesCard({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['ops-ai-settings'],
    queryFn: () => OpsFormsService.getAiSettings(),
    retry: false,
  });
  if (!data) return null;

  const save = async (patch: Partial<OpsAiSettings>) => {
    try {
      const next = await OpsFormsService.saveAiSettings(patch);
      qc.setQueryData(['ops-ai-settings'], next);
    } catch {
      notifications.show({ title: t('app.notSaved'), message: t('webWork.opsAi.saveFailed'), color: 'danger' });
    }
  };

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="sm">
        <div>
          <Text fw={600}>{t('webWork.opsAi.title')}</Text>
          <Text size="xs" c="dimmed">
            {t('webWork.opsAi.intro')}
          </Text>
        </div>
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t('webWork.opsAi.toolMode')}
          </Text>
          <SegmentedControl
            size="xs"
            value={data.mcpToolMode}
            onChange={(v) => save({ mcpToolMode: v as 'full' | 'compact' })}
            disabled={!canEdit}
            data={[
              { value: 'full', label: t('webWork.opsAi.toolModeFull') },
              { value: 'compact', label: t('webWork.opsAi.toolModeCompact') },
            ]}
            style={{ alignSelf: 'flex-start' }}
          />
          <Text size="xs" c="dimmed">
            {t('webWork.opsAi.toolModeHelp')}
          </Text>
        </Stack>
      </Stack>
    </Paper>
  );
}
