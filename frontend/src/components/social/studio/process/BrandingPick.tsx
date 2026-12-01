'use client';

/**
 * Branding on this video: the organization's logo (top corner) and the end card with its name.
 * Starts from the organization's Studio settings; switching one off here changes only this video,
 * e.g. a video about another brand made inside this organization (Problem & Solution 2026-11-24).
 */
import { useMutation } from '@tanstack/react-query';
import { SimpleGrid, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { videoStudioService } from '@/services/video-studio.service';
import type { StudioConfig, StudioProjectDetail, StudioProjectSettings } from '@/services/video-studio.service';

export function BrandingPick({
  detail,
  config,
  disabled,
  onSaved,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  disabled?: boolean;
  onSaved: () => void;
}) {
  const { t } = useT();
  const { project } = detail;
  const own = (project.settings ?? {}) as Partial<StudioProjectSettings>;
  const logoOn = typeof own.logo === 'boolean' ? own.logo : config.settings.logo !== false;
  const endCardOn = typeof own.endCard === 'boolean' ? own.endCard : config.settings.endCard !== false;

  const save = useMutation({
    mutationFn: (settings: StudioProjectSettings) => videoStudioService.updateProject(project.id, { settings }),
    onSuccess: () => onSaved(),
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });
  const busy = disabled || save.isPending;

  return (
    <Stack gap="xs" data-testid="studio-branding-pick">
      <Stack gap={2}>
        <Text fw={600}>{t('webStudioProcess.branding.title')}</Text>
        <Text size="sm" c="dimmed">{t('webStudioProcess.branding.help')}</Text>
      </Stack>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <Switch
          label={t('webStudioProcess.branding.logo')}
          description={t('webStudioProcess.branding.logoHelp')}
          checked={logoOn}
          disabled={busy}
          onChange={(e) => save.mutate({ logo: e.currentTarget.checked })}
          data-testid="studio-branding-logo"
        />
        <Switch
          label={t('webStudioProcess.branding.endCard')}
          description={t('webStudioProcess.branding.endCardHelp')}
          checked={endCardOn}
          disabled={busy}
          onChange={(e) => save.mutate({ endCard: e.currentTarget.checked })}
          data-testid="studio-branding-endcard"
        />
      </SimpleGrid>
    </Stack>
  );
}
