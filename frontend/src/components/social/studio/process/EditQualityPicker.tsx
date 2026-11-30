'use client';

import { useEffect, useRef } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Group, SimpleGrid, Stack, Text, ThemeIcon } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  videoStudioService,
  type StudioEditQuality,
  type StudioProjectDetail,
} from '@/services/video-studio.service';
import { PickCard } from '../wizard/WizardSteps';

/** The quality saved on the project (settings.editQuality), or null. */
export function projectEditQuality(settings: unknown): StudioEditQuality | null {
  const v = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).editQuality : null;
  return v === 'high' || v === 'medium' || v === 'fast' ? v : null;
}

const COST_COLOR: Record<StudioEditQuality, string> = { high: 'warning', medium: 'series4', fast: 'success' };

/**
 * "How should the AI edit your video?": High quality / Medium quality / Fast & low cost. The person
 * never sees a model name; Leadhood (Super Admin) sets which AI models each quality uses. A video
 * with no pick yet gets the default saved, so the cost estimate shows the quality it will run at.
 */
export function EditQualityPicker({
  detail,
  disabled,
  onSaved,
}: {
  detail: StudioProjectDetail;
  disabled?: boolean;
  /** Reload the project and its cost estimate. */
  onSaved: () => void;
}) {
  const { t } = useT();
  const { project } = detail;
  const saved = projectEditQuality(project.settings);
  const list = useQuery({
    queryKey: ['video-studio', 'edit-qualities'],
    queryFn: () => videoStudioService.editQualities(),
    staleTime: 60_000,
    retry: false,
  });
  const qualities = list.data?.qualities ?? [];
  const onIds = qualities.map((q) => q.id);
  const current: StudioEditQuality | null =
    saved && onIds.includes(saved) ? saved : (list.data?.defaultQuality ?? null);

  const save = useMutation({
    mutationFn: (quality: StudioEditQuality) => videoStudioService.setEditQuality(project.id, quality),
    onSuccess: () => onSaved(),
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });

  // No pick yet (or a pick that was switched off): save the default once.
  const autoSaved = useRef(false);
  useEffect(() => {
    if (autoSaved.current || disabled || !current || saved === current || !onIds.length) return;
    autoSaved.current = true;
    save.mutate(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, saved, disabled, onIds.length]);

  if (!qualities.length) return null;

  return (
    <Stack gap="xs">
      <Stack gap={2}>
        <Text fw={600}>{t('webStudioProcess.quality.title')}</Text>
        <Text size="sm" c="dimmed">
          {t('webStudioProcess.quality.help')}
        </Text>
      </Stack>
      <SimpleGrid cols={{ base: 1, sm: Math.min(3, qualities.length) }} spacing="sm">
        {qualities.map((q) => {
          const on = current === q.id;
          return (
            <PickCard
              key={q.id}
              on={on}
              disabled={disabled || save.isPending}
              onClick={() => !on && save.mutate(q.id)}
              testId={`studio-quality-${q.id}`}
            >
              <Stack gap={4}>
                <Group justify="space-between" wrap="nowrap" gap={4}>
                  <Text fw={700} size="sm">
                    {t(`webStudioProcess.quality.${q.id}`)}
                  </Text>
                  {on && (
                    <ThemeIcon size={18} radius="xl">
                      <IconCheck size={12} />
                    </ThemeIcon>
                  )}
                </Group>
                <Text size="xs">{t(`webStudioProcess.quality.${q.id}.line`)}</Text>
                <Group gap={4}>
                  <Badge size="xs" variant="light" color={COST_COLOR[q.id]}>
                    {t(`webStudioProcess.quality.${q.id}.cost`)}
                  </Badge>
                  {!q.aiVideo && (
                    <Badge size="xs" variant="light" color="neutral">
                      {t('webStudioProcess.quality.noAiVideo')}
                    </Badge>
                  )}
                </Group>
              </Stack>
            </PickCard>
          );
        })}
      </SimpleGrid>
    </Stack>
  );
}
