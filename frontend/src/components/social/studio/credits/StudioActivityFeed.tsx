'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Box, Group, Image, Loader, Modal, Progress, Stack, Text, ThemeIcon, UnstyledButton } from '@mantine/core';
import {
  IconAlertCircle,
  IconCircleCheck,
  IconClock,
  IconMovie,
  IconMusic,
  IconPhoto,
  IconPlayerPlayFilled,
  IconSparkles,
  IconTerminal2,
  IconWallpaper,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { videoStudioService, type StudioActivity, type StudioActivityItem } from '@/services/video-studio.service';

/** "12s", "3m 05s", "1h 02m". */
export function studioDuration(secs: number): string {
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  if (m < 60) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

const EDIT_STEPS = ['narrate', 'proxy', 'transcribe', 'pick', 'cut', 'grade', 'broll', 'generate', 'timeline', 'render'] as const;
const RENDER_PHASES = ['preparing', 'rendering', 'saving'] as const;

/**
 * Live "what the AI is doing" feed of a video (Ankit 2026-11-20): every step one under the other,
 * the pictures / clips / background it used as small previews, the time each took, and on top
 * the % and the time so far. Polls every 3 s while the video is being made.
 */
export function StudioActivityFeed({ projectId }: { projectId: string }) {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['video-studio', 'activity', projectId],
    queryFn: () => videoStudioService.getActivity(projectId),
    refetchInterval: (query) => {
      const s = query.state.data?.status;
      return s === 'processing' || s === 'rendering' || s === 'editing' ? 3_000 : false;
    },
  });
  // Times of running lines keep counting between two loads.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const [open, setOpen] = useState<StudioActivityItem | null>(null);

  const d: StudioActivity | undefined = q.data;
  if (!d) return <Group justify="center" p="lg"><Loader size="sm" /></Group>;
  const since = Math.max(0, Math.round((now - q.dataUpdatedAt) / 1000));
  const busy = d.status === 'processing' || d.status === 'rendering';

  const stepLabel = (key: string) =>
    (EDIT_STEPS as readonly string[]).includes(key)
      ? t(`webStudio.pipeline.${key as (typeof EDIT_STEPS)[number]}`)
      : (RENDER_PHASES as readonly string[]).includes(key)
        ? t(`webStudioCredits.stage.${key as (typeof RENDER_PHASES)[number]}`)
        : t('mobileStudio.making.editing');
  const title = (it: StudioActivityItem) => {
    switch (it.kind) {
      case 'step': return stepLabel(it.key);
      case 'background': return t('mobileStudio.live.background');
      case 'picture': return t('mobileStudio.live.picture');
      case 'clip': return t('mobileStudio.live.clip');
      case 'music': return t('mobileStudio.live.music');
      case 'failed': return t('mobileStudio.live.failed');
      default: return it.key === 'editing' ? t('mobileStudio.live.editReady') : t('mobileStudio.live.videoReady');
    }
  };
  const icon = (it: StudioActivityItem) => {
    if (it.state === 'running') return <Loader size={14} />;
    switch (it.kind) {
      case 'background': return <IconWallpaper size={16} />;
      case 'picture': return <IconPhoto size={16} />;
      case 'clip': return <IconMovie size={16} />;
      case 'music': return <IconMusic size={16} />;
      case 'failed': return <IconAlertCircle size={16} />;
      case 'done': return <IconCircleCheck size={16} />;
      default: return it.key === 'generate' || it.key === 'broll' ? <IconSparkles size={16} /> : <IconTerminal2 size={16} />;
    }
  };

  const pct = busy || d.status === 'failed' ? Math.max(0, Math.min(100, d.progress)) : 100;
  const elapsed = d.elapsedSec == null ? null : d.elapsedSec + (busy ? since : 0);
  const headline =
    d.status === 'failed' ? t('mobileStudio.live.failed')
      : d.status === 'rendering' ? t('mobileStudio.making.rendering')
        : busy ? t('mobileStudio.making.editing')
          : d.status === 'editing' ? t('mobileStudio.live.editReady') : t('mobileStudio.live.videoReady');

  return (
    <Stack gap="md" data-testid="studio-activity-feed">
      <Box p="md" style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 12 }}>
        <Group justify="space-between" align="center">
          <Text fw={800}>{headline}</Text>
          <Text fw={800} fz={26} c="primary">{pct}%</Text>
        </Group>
        {busy && d.stage && <Text size="sm" c="dimmed">{stepLabel(d.stage)}</Text>}
        <Progress value={pct} size="md" radius="xl" mt="sm" animated={busy} />
        {!!d.skills?.length && (
          <Group gap={6} mt="sm" wrap="nowrap" align="flex-start">
            <IconSparkles size={16} />
            <Text size="sm" fw={600}>{t('mobileStudio.live.skill', { name: d.skills.map((s) => s.name).join(', ') })}</Text>
          </Group>
        )}
        {elapsed != null && (
          <Group gap={6} mt="sm">
            <IconClock size={16} />
            <Text size="sm" fw={600} c="dimmed">
              {busy ? t('mobileStudio.live.soFar', { time: studioDuration(elapsed) }) : t('mobileStudio.live.took', { time: studioDuration(elapsed) })}
            </Text>
          </Group>
        )}
      </Box>
      {d.items.length === 0 ? (
        <Text c="dimmed" ta="center" py="lg">{t('mobileStudio.live.empty')}</Text>
      ) : (
        <Stack gap={0}>
          {d.items.map((it, i) => {
            const secs = it.durationSec == null ? null : it.durationSec + (it.state === 'running' ? since : 0);
            const color = it.state === 'failed' ? 'danger' : it.state === 'running' ? 'primary' : it.kind === 'done' ? 'success' : 'neutral';
            return (
              <Group key={it.id} align="stretch" gap="sm" wrap="nowrap">
                <Stack gap={0} align="center" w={32}>
                  <ThemeIcon variant="light" color={color} size={30} radius="md">{icon(it)}</ThemeIcon>
                  {i < d.items.length - 1 && <Box style={{ flex: 1, width: 2, background: 'var(--mantine-color-default-border)' }} />}
                </Stack>
                <Group justify="space-between" align="flex-start" wrap="nowrap" style={{ flex: 1 }} pb="md">
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text fw={700} c={it.state === 'failed' ? 'danger' : undefined}>{title(it)}</Text>
                    {it.note && <Text size="xs" c={it.state === 'failed' ? 'danger' : 'dimmed'} lineClamp={2}>{it.note}</Text>}
                    <Group gap={8}>
                      {secs != null && (
                        <Badge size="sm" variant="light" color="neutral" leftSection={<IconClock size={11} />}>{studioDuration(secs)}</Badge>
                      )}
                      {it.kind === 'step' && it.pct != null && <Text size="xs" c="dimmed">{it.pct}%</Text>}
                    </Group>
                  </Stack>
                  {it.thumbUrl && (
                    <UnstyledButton onClick={() => setOpen(it)} style={{ flexShrink: 0 }}>
                      {it.media === 'video' ? (
                        <Box w={110} h={64} bg="dark.7" style={{ borderRadius: 8, display: 'grid', placeItems: 'center' }}>
                          <IconPlayerPlayFilled color="white" size={26} />
                        </Box>
                      ) : (
                        <Image src={it.thumbUrl} w={110} h={64} radius="md" fit="cover" alt="" />
                      )}
                    </UnstyledButton>
                  )}
                </Group>
              </Group>
            );
          })}
        </Stack>
      )}
      <Modal opened={!!open} onClose={() => setOpen(null)} size="lg" centered withCloseButton>
        {open?.thumbUrl && (open.media === 'video'
          ? <video src={open.thumbUrl} controls autoPlay style={{ width: '100%', maxHeight: '70vh' }} />
          : <Image src={open.thumbUrl} alt="" fit="contain" mah="70vh" />)}
      </Modal>
    </Stack>
  );
}
