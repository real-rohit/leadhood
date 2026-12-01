'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Center,
  FileButton,
  Group,
  Loader,
  Modal,
  Progress,
  ScrollArea,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconLibraryPhoto, IconUpload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { type StudioImportResult, videoStudioTranslateService } from '@/services/video-studio-translate.service';
import { useVideoFileUpload } from './useVideoFileUpload';

/**
 * Studio home: "Edit a video I already have". Upload a finished video, or pick one from the
 * library; either way a new project keeps the person's edit and the AI only adds captions.
 */
export function EditMyVideoCard({ onOpen }: { onOpen: (projectId: string) => void }) {
  const { t } = useT();
  const [pickOpen, setPickOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [usingId, setUsingId] = useState<string | null>(null);
  const done = (r: StudioImportResult) => onOpen(r.project.id);
  const { upload, progress, busy } = useVideoFileUpload(done);

  const libraryQuery = useQuery({
    queryKey: ['video-studio', 'import-library'],
    queryFn: () => videoStudioTranslateService.library(),
    enabled: pickOpen,
  });

  const onFile = async (file: File | null) => {
    if (!file) return;
    setCreating(true);
    try {
      const created = await videoStudioTranslateService.importVideo({
        title: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || undefined,
      });
      setCreating(false);
      await upload(created.project.id, file);
    } catch (e) {
      notifications.show({ color: 'danger', message: (e as Error).message });
    } finally {
      setCreating(false);
    }
  };

  const pickLibraryVideo = async (id: string) => {
    setUsingId(id);
    try {
      done(await videoStudioTranslateService.importVideo({ libraryVideoId: id }));
    } catch (e) {
      notifications.show({ color: 'danger', message: (e as Error).message });
    } finally {
      setUsingId(null);
    }
  };

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="xs">
        <Title order={5}>{t('webStudioTranslate.edit.title')}</Title>
        <Text size="sm" c="dimmed">{t('webStudioTranslate.edit.body')}</Text>
        <Group gap="xs" wrap="wrap">
          <FileButton onChange={onFile} accept="video/mp4,video/quicktime,video/webm">
            {(props) => (
              <Button {...props} variant="light" leftSection={<IconUpload size={16} />} loading={creating} disabled={busy}>
                {t('webStudioTranslate.edit.upload')}
              </Button>
            )}
          </FileButton>
          <Button variant="default" leftSection={<IconLibraryPhoto size={16} />} disabled={busy} onClick={() => setPickOpen(true)}>
            {t('webStudioTranslate.edit.pick')}
          </Button>
        </Group>
        <Text size="xs" c="dimmed">{t('webStudioTranslate.edit.limits')}</Text>
        {progress !== null && (
          <Stack gap={4} maw={420}>
            <Progress value={Math.round(progress * 100)} size="sm" animated />
            <Text size="xs" c="dimmed">
              {progress >= 1 ? t('webStudioTranslate.edit.starting') : t('webStudioTranslate.edit.uploading', { pct: Math.round(progress * 100) })}
            </Text>
          </Stack>
        )}
      </Stack>

      <Modal opened={pickOpen} onClose={() => setPickOpen(false)} title={t('webStudioTranslate.edit.libraryTitle')} size="lg">
        {libraryQuery.isLoading ? (
          <Center mih={120}>
            <Loader size="sm" />
          </Center>
        ) : libraryQuery.isError ? (
          <Text size="sm" c="danger">{(libraryQuery.error as Error)?.message}</Text>
        ) : !libraryQuery.data?.videos.length ? (
          <Text size="sm" c="dimmed">{t('webStudioTranslate.edit.libraryEmpty')}</Text>
        ) : (
          <ScrollArea.Autosize mah="60vh">
            <Stack gap="xs">
              {libraryQuery.data.videos.map((v) => (
                <Group key={v.id} justify="space-between" wrap="nowrap" gap="sm">
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text size="sm" fw={500} lineClamp={1}>{v.title}</Text>
                    <Group gap={6}>
                      <Badge size="xs" variant="outline" color="neutral">{v.aspect}</Badge>
                      {v.durationSec ? (
                        <Text size="xs" c="dimmed">{t('webStudioTranslate.edit.seconds', { n: Math.round(v.durationSec) })}</Text>
                      ) : null}
                    </Group>
                  </Stack>
                  <Button
                    size="xs"
                    variant="light"
                    loading={usingId === v.id}
                    disabled={!!usingId && usingId !== v.id}
                    onClick={() => pickLibraryVideo(v.id)}
                  >
                    {t('webStudioTranslate.edit.use')}
                  </Button>
                </Group>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        )}
      </Modal>
    </Card>
  );
}
