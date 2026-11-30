'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Button, Card, Group, Loader, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconPlus, IconVideo } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { videoStudioService } from '@/services/video-studio.service';

/** Same cache entry as the Studio pages (`STUDIO_CONFIG_KEY` in StudioShell). */
const STUDIO_CONFIG_QUERY_KEY = ['video-studio', 'config'] as const;

/** Where a new video starts: the Studio's step-by-step flow. */
export const STUDIO_NEW_VIDEO_HREF = '/dashboard/social/studio/new';

/**
 * The one way to make a video: the Video Studio. Recording yourself, a video you already have, an
 * AI avatar, product photos with an AI voice and a fully AI video are all ways inside the Studio,
 * so the older product-video and HeyGen-avatar cards are gone (owner's call, 2026-11-19).
 */
export function VideoKindChooser() {
  const { t } = useT();
  const { data: studioConfig, isLoading } = useQuery({
    queryKey: STUDIO_CONFIG_QUERY_KEY,
    queryFn: () => videoStudioService.config(),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const studioEnabled = studioConfig?.enabled === true;

  return (
    <Stack gap="sm">
      <Title order={4}>{t('webVideo.chooser.title')}</Title>
      <Card withBorder radius="md" p="lg">
        <Stack gap="sm">
          <Group gap="sm" wrap="nowrap">
            <ThemeIcon variant="light" color="primary" size="xl" radius="md">
              <IconVideo size={24} />
            </ThemeIcon>
            <Text fw={700} size="lg">{t('webVideo.studioOnly.title')}</Text>
          </Group>
          <Text size="sm" c="dimmed">{t('webVideo.studioOnly.desc')}</Text>
          {isLoading ? (
            <Loader size="xs" />
          ) : studioEnabled ? (
            <Group gap="sm" wrap="wrap">
              <Button component={Link} href={STUDIO_NEW_VIDEO_HREF} leftSection={<IconPlus size={16} />}>
                {t('webVideo.studioOnly.new')}
              </Button>
              <Button component={Link} href="/dashboard/social/studio" variant="light" leftSection={<IconVideo size={16} />}>
                {t('webVideo.studio.start')}
              </Button>
            </Group>
          ) : (
            <Text size="sm" c="warning">{t('webVideo.studioOnly.off')}</Text>
          )}
        </Stack>
      </Card>
      <Text size="xs" c="dimmed">
        {t('webVideo.chooser.libraryNote')}{' '}
        <Anchor component={Link} href="/dashboard/marketing-materials" size="xs">
          {t('webVideo.chooser.openMaterials')}
        </Anchor>
      </Text>
    </Stack>
  );
}
