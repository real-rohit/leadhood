'use client';

import React, { useState } from 'react';
import { Alert, Badge, Box, Button, Divider, Group, Loader, SimpleGrid, Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconInfoCircle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { AI_TUNEUP_QUERY_KEY, AiTuneupService, type TuneupWeekNo } from '@/services/ai-tuneup.service';
import { TuneupHeader } from '@/components/ai-tuneup/TuneupHeader';
import { HealthStrip } from '@/components/ai-tuneup/HealthStrip';
import { CopyPromptCard } from '@/components/ai-tuneup/CopyPromptCard';
import { TuneupTaskCard } from '@/components/ai-tuneup/TuneupTaskCard';
import { TuneupSettingsDrawer } from '@/components/ai-tuneup/TuneupSettingsDrawer';
import { TuneupHistory } from '@/components/ai-tuneup/TuneupHistory';
import { taskText, weekLabel } from '@/components/ai-tuneup/tuneup-text';

/**
 * Automation → AI Tune-up. One `GET /ai/tuneup` per open (cheap counts + the nightly snapshot; no
 * model calls). `?week=N` previews another week's catalogue without persisting anything.
 */
export default function AiTuneupPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [previewWeek, setPreviewWeek] = useState<TuneupWeekNo | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const current = useQuery({
    queryKey: [...AI_TUNEUP_QUERY_KEY, 'current', previewWeek],
    queryFn: () => AiTuneupService.current(previewWeek ? { week: previewWeek } : {}),
    staleTime: 60_000,
  });

  const refresh = async () => {
    setRefreshing(true);
    try {
      const fresh = await AiTuneupService.current({ refresh: true });
      queryClient.setQueryData([...AI_TUNEUP_QUERY_KEY, 'current', null], fresh);
    } catch {
      await queryClient.invalidateQueries({ queryKey: AI_TUNEUP_QUERY_KEY });
    } finally {
      setRefreshing(false);
    }
  };

  if (current.isLoading) {
    return (
      <Box p="md">
        <Group gap="sm">
          <Loader size="sm" />
          <Text c="dimmed">{t('webTuneup.page.loading')}</Text>
        </Group>
      </Box>
    );
  }

  if (current.isError || !current.data) {
    return (
      <Box p="md">
        <Alert color="danger" variant="light" title={t('webTuneup.page.loadError')}>
          <Stack gap="xs">
            <Text size="sm">{current.error ? readableApiErrorMessage(current.error) : ''}</Text>
            <Button size="xs" variant="light" w="fit-content" onClick={() => current.refetch()}>
              {t('webTuneup.page.retry')}
            </Button>
          </Stack>
        </Alert>
      </Box>
    );
  }

  const data = current.data;
  const isPreview = previewWeek !== null;
  const alwaysOn = data.tasks.filter((x) => x.kind === 'always_on').sort((a, b) => a.position - b.position);
  const rotating = data.tasks.filter((x) => x.kind !== 'always_on').sort((a, b) => a.position - b.position);
  const carryOver = data.carryOver ?? [];

  return (
    <Box p="md">
      <Stack gap="lg">
        <TuneupHeader
          data={data}
          previewWeek={previewWeek}
          onPreviewWeek={setPreviewWeek}
          onRefresh={refresh}
          refreshing={refreshing}
          onOpenSettings={data.canAct ? () => setSettingsOpen(true) : undefined}
          onToggleHistory={() => setHistoryOpen((v) => !v)}
          historyOpen={historyOpen}
        />

        {!data.canAct && (
          <Alert color="info" variant="light" icon={<IconInfoCircle size={16} />} py="xs">
            <Text size="sm">{t('webTuneup.page.readOnly')}</Text>
          </Alert>
        )}

        {!isPreview && <HealthStrip health={data.health} />}

        {!isPreview && <CopyPromptCard prompt={data.prompt} mcpConnected={data.mcpConnected} />}

        {historyOpen && !isPreview && <TuneupHistory />}

        <div>
          <Divider label={t('webTuneup.page.alwaysOn')} labelPosition="left" mb="sm" />
          <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }} spacing="md">
            {alwaysOn.map((task) => (
              <TuneupTaskCard key={task.id || task.key} task={task} canAct={data.canAct} preview={isPreview} />
            ))}
          </SimpleGrid>
        </div>

        <div>
          <Divider
            label={t('webTuneup.page.thisWeek', { label: weekLabel(t, data.weekNo, data.weekLabel) })}
            labelPosition="left"
            mb="sm"
          />
          <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }} spacing="md">
            {rotating.map((task) => (
              <TuneupTaskCard key={task.id || task.key} task={task} canAct={data.canAct} preview={isPreview} />
            ))}
          </SimpleGrid>
        </div>

        {carryOver.length > 0 && !isPreview && (
          <div>
            <Divider label={t('webTuneup.task.carryOver')} labelPosition="left" mb="sm" />
            {/* Compact rows: these belong to an earlier week's run, so no Done / Skip here (those act on this week's task of the same key). */}
            <Stack gap={4}>
              <Text size="xs" c="dimmed">
                {t('webTuneup.task.carryOverHelp')}
              </Text>
              {carryOver.map((row) => (
                <Group key={`co-${row.weekStart}-${row.key}`} gap="xs" wrap="nowrap">
                  <Badge variant="light" color="warning" size="sm">
                    {t(`webTuneup.task.status.${row.status}` as 'webTuneup.task.status.pending')}
                  </Badge>
                  <Text size="sm">
                    {t('webTuneup.task.carryOverLine', {
                      title: taskText(t, row.key, 'title', row.key),
                      week: row.weekStart,
                      status: t(`webTuneup.task.status.${row.status}` as 'webTuneup.task.status.pending'),
                    })}
                  </Text>
                </Group>
              ))}
            </Stack>
          </div>
        )}
      </Stack>

      {data.canAct && <TuneupSettingsDrawer opened={settingsOpen} onClose={() => setSettingsOpen(false)} />}
    </Box>
  );
}
