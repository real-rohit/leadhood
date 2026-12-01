'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, FileButton, Group, Progress, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconUpload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { StudioProjectDetail } from '@/services/video-studio.service';
import {
  isKeepEditProject,
  translatedFrom,
  videoStudioTranslateService,
} from '@/services/video-studio-translate.service';
import { useVideoFileUpload } from './useVideoFileUpload';

const USABLE = ['uploaded', 'transcribing', 'ready'];

/**
 * In a project that keeps the person's own edit: a note that nothing is cut and, until the video
 * is in, the upload. Renders nothing for other projects.
 */
export function KeepEditStart({ detail, onChanged }: { detail: StudioProjectDetail; onChanged: () => void }) {
  const { t } = useT();
  const { project, takes } = detail;
  const { upload, progress, busy } = useVideoFileUpload(() => onChanged());
  const [starting, setStarting] = useState(false);
  if (!isKeepEditProject(project)) return null;

  const from = translatedFrom(project);
  const hasVideo = takes.some((tk) => USABLE.includes(tk.status));
  const idle = !['processing', 'rendering'].includes(project.status);
  const needsStart = hasVideo && idle && !project.timeline;

  const start = async () => {
    setStarting(true);
    try {
      await videoStudioTranslateService.importVideo({ projectId: project.id });
      onChanged();
    } catch (e) {
      notifications.show({ color: 'danger', message: (e as Error).message });
    } finally {
      setStarting(false);
    }
  };

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="xs">
        <Group gap="xs" wrap="wrap">
          <Badge variant="light">{t('webStudioTranslate.keep.badge')}</Badge>
          {from && <Badge variant="outline" color="neutral">{t('webStudioTranslate.translate.from', { language: from.language })}</Badge>}
          {from?.fromProjectId && (
            <Button component={Link} href={`/dashboard/social/studio/${from.fromProjectId}`} size="compact-xs" variant="subtle">
              {t('webStudioTranslate.translate.openOriginal')}
            </Button>
          )}
        </Group>
        {!hasVideo ? (
          <>
            <Title order={5}>{t('webStudioTranslate.keep.title')}</Title>
            <Text size="sm" c="dimmed">{t('webStudioTranslate.keep.body')}</Text>
            <Group>
              <FileButton onChange={(f) => upload(project.id, f)} accept="video/mp4,video/quicktime,video/webm">
                {(props) => (
                  <Button {...props} leftSection={<IconUpload size={16} />} loading={busy} disabled={!idle}>
                    {t('webStudioTranslate.edit.upload')}
                  </Button>
                )}
              </FileButton>
            </Group>
            <Text size="xs" c="dimmed">{t('webStudioTranslate.edit.limits')}</Text>
            {progress !== null && (
              <Stack gap={4} maw={420}>
                <Progress value={Math.round(progress * 100)} size="sm" animated />
                <Text size="xs" c="dimmed">{t('webStudioTranslate.edit.uploading', { pct: Math.round(progress * 100) })}</Text>
              </Stack>
            )}
          </>
        ) : needsStart ? (
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="sm">{t('webStudioTranslate.keep.uploaded')}</Text>
            <Button onClick={start} loading={starting}>{t('webStudioTranslate.keep.start')}</Button>
          </Group>
        ) : (
          <Text size="sm" c="dimmed">{t('webStudioTranslate.keep.body')}</Text>
        )}
      </Stack>
    </Card>
  );
}
