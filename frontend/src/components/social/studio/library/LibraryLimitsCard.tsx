'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Group, NumberInput, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import {
  STUDIO_LIBRARY_KEYS,
  STUDIO_LIBRARY_MIN,
  STUDIO_REFERENCES_KEY,
  STUDIO_SKILLS_KEY,
  studioLibraryService,
  type StudioLibrarySettings,
} from '@/services/video-studio-library.service';

/**
 * Studio → Settings → Library limits: how many skills / references the org keeps and how big
 * they may be. Each control shows the plan's ceiling; a saved value can only be lower.
 */
export function LibraryLimitsCard({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: STUDIO_SKILLS_KEY,
    queryFn: () => studioLibraryService.listSkills(),
    retry: false,
  });
  const limits = data?.limits;
  const [form, setForm] = useState<StudioLibrarySettings | null>(null);
  useEffect(() => {
    if (limits) setForm(Object.fromEntries(STUDIO_LIBRARY_KEYS.map((k) => [k, limits[k]])) as unknown as StudioLibrarySettings);
  }, [limits]);

  const save = useMutation({
    mutationFn: () => studioLibraryService.updateLibraryLimits(form!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: STUDIO_SKILLS_KEY });
      void qc.invalidateQueries({ queryKey: STUDIO_REFERENCES_KEY });
      notifications.show({ color: 'success', message: t('webStudioSkills.limits.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const dirty = !!limits && !!form && STUDIO_LIBRARY_KEYS.some((k) => form[k] !== limits[k]);

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <div>
          <Title order={5}>{t('webStudioSkills.limits.title')}</Title>
          <Text size="sm" c="dimmed">{t('webStudioSkills.limits.subtitle')}</Text>
        </div>
        {isError ? (
          <Alert color="danger">{(error as Error)?.message}</Alert>
        ) : isLoading || !limits || !form ? (
          <Skeleton h={120} />
        ) : (
          <>
            <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
              {STUDIO_LIBRARY_KEYS.map((k) => (
                <NumberInput
                  key={k}
                  label={t(`webStudioSkills.limits.${k}`)}
                  description={t('webStudioSkills.limits.planCap', { n: limits.planCaps[k] })}
                  min={STUDIO_LIBRARY_MIN[k]}
                  max={limits.planCaps[k]}
                  clampBehavior="strict"
                  allowDecimal={false}
                  disabled={!canEdit || save.isPending}
                  value={form[k]}
                  onChange={(v) => setForm((f) => (f ? { ...f, [k]: Number(v) || STUDIO_LIBRARY_MIN[k] } : f))}
                />
              ))}
            </SimpleGrid>
            <Group justify="space-between" wrap="wrap" gap="sm">
              <Text size="xs" c="dimmed">
                {canEdit ? t('webStudioSkills.limits.plan', { plan: limits.plan }) : t('webStudioSkills.limits.ownerOnly')}
              </Text>
              {canEdit && (
                <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty}>
                  {t('webStudioSkills.limits.save')}
                </Button>
              )}
            </Group>
          </>
        )}
      </Stack>
    </Card>
  );
}
