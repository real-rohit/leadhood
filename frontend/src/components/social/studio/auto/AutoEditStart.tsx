'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Box, Button, Center, FileButton, Group, Loader, Paper, Progress, SimpleGrid, Stack, Text, TextInput, ThemeIcon, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconArrowRight, IconBolt, IconCheck, IconUpload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { STUDIO_MAX_TAKE_BYTES, videoStudioService, type StudioAspect } from '@/services/video-studio.service';
import { studioAutoEditService } from '@/services/video-studio-auto-edit.service';
import { StudioUploadError, uploadTake } from '@/utils/studio-upload';
import { PickCard } from '../wizard/WizardSteps';

const MAX_MB = Math.round(STUDIO_MAX_TAKE_BYTES / (1024 * 1024));
const LOOKS_VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i;

interface PickedVideo {
  file: File;
  seconds: number | null;
  width: number | null;
  height: number | null;
}

/** Length and size of a picked video, read in the browser (null when it cannot read them). */
function readVideo(file: File): Promise<PickedVideo> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    const done = (p: Partial<PickedVideo>) => {
      URL.revokeObjectURL(url);
      resolve({ file, seconds: null, width: null, height: null, ...p });
    };
    const timer = window.setTimeout(() => done({}), 5000);
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      window.clearTimeout(timer);
      done({ seconds: Number.isFinite(v.duration) ? Math.round(v.duration) : null, width: v.videoWidth || null, height: v.videoHeight || null });
    };
    v.onerror = () => {
      window.clearTimeout(timer);
      done({});
    };
    v.src = url;
  });
}

function aspectOf(p: PickedVideo): StudioAspect {
  if (!p.width || !p.height) return '9:16';
  return p.height > p.width * 1.15 ? '9:16' : p.width > p.height * 1.15 ? '16:9' : '1:1';
}

/**
 * "Auto edit with a skill", screen 1: one video, one skill (the last used one is picked), an
 * optional note, the active brand. "Check cost" makes the video, uploads it and opens the cost
 * screen; nothing paid happens here.
 */
export function AutoEditStart() {
  const { t } = useT();
  const router = useRouter();
  const options = useQuery({ queryKey: ['video-studio', 'auto-edit', 'options'], queryFn: () => studioAutoEditService.options(), retry: false });
  const [video, setVideo] = useState<PickedVideo | null>(null);
  const [skillId, setSkillId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [upload, setUpload] = useState<{ fraction: number; retrying: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const data = options.data;
  useEffect(() => {
    if (!skillId && data) setSkillId(data.lastSkillId ?? data.skills.find((s) => s.hasAutoEdit)?.id ?? data.skills[0]?.id ?? null);
  }, [data, skillId]);

  const pick = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('video/') && !LOOKS_VIDEO.test(file.name)) {
      notifications.show({ color: 'danger', message: t('webStudioSteps.record.notVideo') });
      return;
    }
    if (file.size > STUDIO_MAX_TAKE_BYTES) {
      notifications.show({ color: 'danger', message: t('webStudioSteps.record.tooLarge', { mb: MAX_MB }) });
      return;
    }
    setVideo(await readVideo(file));
  };

  const go = async () => {
    if (!video || !skillId) return;
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const started = await studioAutoEditService.start({ skillId, note: note.trim() || undefined, aspect: aspectOf(video) });
      setUpload({ fraction: 0, retrying: false });
      await uploadTake(started.projectId, video.file, video.file.type || 'video/mp4', {}, (p) => setUpload({ fraction: p.fraction, retrying: p.retrying }), { signal: controller.signal });
      setUpload(null);
      await videoStudioService.listen(started.projectId);
      router.push(`/dashboard/social/studio/auto/${started.projectId}`);
    } catch (e) {
      setUpload(null);
      setBusy(false);
      if (!controller.signal.aborted) {
        notifications.show({ color: 'danger', message: e instanceof StudioUploadError ? e.message : (e as Error)?.message || String(e) });
      }
    }
  };

  if (options.isLoading) {
    return (
      <Center mih={320}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (options.isError || !data) {
    return (
      <Box p="md">
        <Alert color="danger" title={t('webStudio.error.loadTitle')}>
          <Text size="sm" mb="xs">{(options.error as Error)?.message}</Text>
          <Button size="xs" variant="light" onClick={() => options.refetch()}>{t('webStudio.action.retry')}</Button>
        </Alert>
      </Box>
    );
  }

  return (
    <Box p={{ base: 'xs', sm: 'md' }} maw={1080}>
      <Stack gap="md">
        <Group gap="xs">
          <Button component={Link} href="/dashboard/social/studio" variant="subtle" color="neutral" size="xs" leftSection={<IconArrowLeft size={14} />}>
            {t('webStudio.shell.back')}
          </Button>
        </Group>
        <Box>
          <Group gap="xs">
            <IconBolt size={22} />
            <Title order={3}>{t('webStudioAutoEdit.title')}</Title>
          </Group>
          <Text size="sm" c="dimmed">{t('webStudioAutoEdit.intro')}</Text>
        </Box>
        {data.dryRun && <Alert color="info" p="xs">{t('webStudioAutoEdit.dryRun')}</Alert>}

        {/* 1. The video */}
        <Paper withBorder radius="md" p="md">
          <Stack gap="sm">
            <Text fw={700}>{t('webStudioAutoEdit.start.videoTitle')}</Text>
            <Box
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                void pick(e.dataTransfer.files?.[0]);
              }}
              p="lg"
              style={{
                borderRadius: 12,
                border: `2px dashed ${dragOver ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
                textAlign: 'center',
              }}
            >
              <Stack gap="xs" align="center">
                {video ? (
                  <>
                    <ThemeIcon radius="xl" color="success"><IconCheck size={16} /></ThemeIcon>
                    <Text size="sm" fw={600}>{video.file.name}</Text>
                    <Text size="xs" c="dimmed">
                      {t('webStudioAutoEdit.start.videoInfo', {
                        seconds: video.seconds ?? '?',
                        size: video.width && video.height ? `${video.width}×${video.height}` : '?',
                      })}
                    </Text>
                    {aspectOf(video) !== '9:16' && <Text size="xs" c="warning">{t('webStudioAutoEdit.start.notVertical')}</Text>}
                  </>
                ) : (
                  <>
                    <IconUpload size={28} />
                    <Text size="sm">{t('webStudioAutoEdit.start.drop')}</Text>
                    <Text size="xs" c="dimmed">{t('webStudioAutoEdit.start.dropHelp', { mb: MAX_MB })}</Text>
                  </>
                )}
                <FileButton onChange={(f) => void pick(f)} accept="video/mp4,video/quicktime,video/webm,video/*">
                  {(props) => (
                    <Button {...props} size="xs" variant="light" disabled={busy}>
                      {video ? t('webStudioAutoEdit.start.change') : t('webStudioAutoEdit.start.pick')}
                    </Button>
                  )}
                </FileButton>
              </Stack>
            </Box>
            {upload && (
              <Stack gap={4}>
                <Progress value={Math.round(upload.fraction * 100)} animated />
                <Text size="xs" c="dimmed">
                  {upload.retrying ? t('webStudioAutoEdit.start.retrying') : t('webStudioAutoEdit.start.uploading', { pct: Math.round(upload.fraction * 100) })}
                </Text>
              </Stack>
            )}
          </Stack>
        </Paper>

        {/* 2. The skill */}
        <Paper withBorder radius="md" p="md">
          <Stack gap="sm">
            <Box>
              <Text fw={700}>{t('webStudioAutoEdit.start.skillTitle')}</Text>
              <Text size="xs" c="dimmed">{t('webStudioAutoEdit.start.skillHelp')}</Text>
            </Box>
            <SimpleGrid cols={{ base: 1, xs: 2, lg: 3 }} spacing="sm">
              {data.skills.map((s) => (
                <PickCard key={s.id} on={skillId === s.id} onClick={() => !busy && setSkillId(s.id)} testId={`auto-edit-skill-${s.id}`}>
                  <Stack gap={4}>
                    <Group justify="space-between" wrap="nowrap" gap={4}>
                      <Text fw={700} size="sm" lineClamp={1}>{s.name}</Text>
                      {skillId === s.id && <ThemeIcon size={18} radius="xl"><IconCheck size={12} /></ThemeIcon>}
                    </Group>
                    <Text size="xs" lineClamp={2}>{s.description}</Text>
                    <Group gap={4}>
                      {s.id === data.lastSkillId && <Badge size="xs" variant="light" color="neutral">{t('webStudioAutoEdit.start.lastUsed')}</Badge>}
                      {s.autoEdit.background.replace && <Badge size="xs" variant="light" color="series4">{t('webStudioAutoEdit.start.newBackground')}</Badge>}
                      <Badge size="xs" variant="light" color="neutral">{t(`webStudioAutoEdit.level.${s.autoEdit.editLevel}`)}</Badge>
                    </Group>
                  </Stack>
                </PickCard>
              ))}
            </SimpleGrid>
          </Stack>
        </Paper>

        {/* 3. The note and the brand */}
        <Paper withBorder radius="md" p="md">
          <Stack gap="sm">
            <TextInput
              label={t('webStudioAutoEdit.start.note')}
              placeholder={t('webStudioAutoEdit.start.notePlaceholder')}
              maxLength={300}
              value={note}
              disabled={busy}
              onChange={(e) => setNote(e.currentTarget.value)}
            />
            {data.brand && <Text size="sm">{t('webStudioAutoEdit.start.brand', { name: data.brand.name })}</Text>}
          </Stack>
        </Paper>

        <Group justify="flex-end">
          <Button rightSection={<IconArrowRight size={16} />} disabled={!video || !skillId} loading={busy} onClick={() => void go()} data-testid="auto-edit-check-cost">
            {t('webStudioAutoEdit.start.checkCost')}
          </Button>
        </Group>
      </Stack>
    </Box>
  );
}
