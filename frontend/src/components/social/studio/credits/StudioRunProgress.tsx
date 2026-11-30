'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Modal, Progress, Stack, Text } from '@mantine/core';
import { StudioActivityFeed } from './StudioActivityFeed';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { getSocket } from '@/utils/socket';
import {
  STUDIO_SOCKET_EVENT,
  videoStudioService,
  type StudioProject,
  type StudioProjectUpdatedEvent,
  type StudioQueueState,
  type StudioStep,
} from '@/services/video-studio.service';

interface Live {
  status: string;
  progress: number;
  stage: string | null;
  queue: StudioQueueState | null;
}

/** Render phase shown next to the %, from the progress when the event did not name it. */
export function renderStageOf(progress: number): 'preparing' | 'rendering' | 'saving' {
  return progress < 3 ? 'preparing' : progress < 90 ? 'rendering' : 'saving';
}

/**
 * Live state of a busy video (FR-02 / FR-27): "In line: #N" (distinct from failed) with a cancel
 * that gives the credits back, or the real % and stage of the AI edit / render
 * ("Making your video: N%"). Follows the studio socket event; nothing when the video is not busy.
 */
export function StudioRunProgress({ project }: { project: Pick<StudioProject, 'id' | 'status' | 'progress' | 'step' | 'queue'> }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [live, setLive] = useState<Live>({
    status: project.status,
    progress: project.progress ?? 0,
    stage: project.status === 'processing' ? (project.step ?? null) : null,
    queue: project.queue ?? null,
  });
  useEffect(() => {
    setLive({
      status: project.status,
      progress: project.progress ?? 0,
      stage: project.status === 'processing' ? (project.step ?? null) : null,
      queue: project.queue ?? null,
    });
  }, [project.id, project.status, project.progress, project.step, project.queue]);
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onUpdated = (e: StudioProjectUpdatedEvent) => {
      if (!e || e.projectId !== project.id) return;
      setLive((cur) => ({
        status: e.status ?? cur.status,
        progress: typeof e.progress === 'number' ? e.progress : cur.progress,
        stage: e.stage ?? cur.stage,
        // An event that says nothing about the line keeps what we know; progress means it runs.
        queue: 'queue' in e ? (e.queue ?? null) : e.progress > 0 && cur.queue?.state === 'queued' ? { ...cur.queue, state: 'running', position: null } : cur.queue,
      }));
    };
    socket.on(STUDIO_SOCKET_EVENT, onUpdated);
    return () => {
      socket.off(STUDIO_SOCKET_EVENT, onUpdated);
    };
  }, [project.id]);

  const [liveOpen, setLiveOpen] = useState(false);
  const cancel = useMutation({
    mutationFn: () => videoStudioService.cancelQueued(project.id),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioCredits.queue.cancelled') });
      void qc.invalidateQueries({ queryKey: ['video-studio', 'project', project.id] });
      void qc.invalidateQueries({ queryKey: ['video-studio', 'credits', project.id] });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const busy = live.status === 'processing' || live.status === 'rendering';
  // The live page stays open after the run ends, so the person sees the whole summary.
  if (!busy) {
    return liveOpen ? (
      <Modal opened onClose={() => setLiveOpen(false)} title={t('mobileStudio.live.title')} size="lg">
        <StudioActivityFeed projectId={project.id} />
      </Modal>
    ) : null;
  }

  if (live.queue?.state === 'queued') {
    return (
      <Stack gap={4} align="center" data-testid="studio-run-queued">
        <Badge size="sm" variant="light" color="info">
          {live.queue.position ? t('webStudioCredits.queue.position', { n: live.queue.position }) : t('webStudioCredits.queue.waiting')}
        </Badge>
        <Text size="xs" c="gray.4" ta="center">{t('webStudioCredits.queue.note')}</Text>
        <Button size="compact-xs" variant="default" loading={cancel.isPending} onClick={() => cancel.mutate()} data-testid="studio-run-cancel">
          {t('webStudioCredits.queue.cancel')}
        </Button>
      </Stack>
    );
  }

  const pct = Math.max(0, Math.min(100, Math.round(live.progress || 0)));
  const rendering = live.status === 'rendering';
  const stage = rendering ? (live.stage && ['preparing', 'rendering', 'saving'].includes(live.stage) ? live.stage : renderStageOf(pct)) : live.stage;
  return (
    <Stack gap={4} w="100%" maw={220} data-testid="studio-run-progress">
      <Text size="xs" fw={700} c="white" ta="center">
        {rendering ? t('webStudioCredits.progress.render', { n: pct }) : t('webStudioCredits.progress.edit', { n: pct })}
      </Text>
      <Progress value={pct} size="sm" radius="xl" animated />
      {stage && (
        <Text size="xs" c="gray.4" ta="center">
          {rendering ? t(`webStudioCredits.stage.${stage as "preparing" | "rendering" | "saving"}`) : t(`webStudio.pipeline.${stage as StudioStep}`)}
        </Text>
      )}
      {/* Ankit 2026-11-20: every step live, with the pictures / clips used, the % and the time. */}
      <Button size="compact-xs" variant="default" onClick={() => setLiveOpen(true)} data-testid="studio-run-live">
        {t('mobileStudio.live.open')}
      </Button>
      <Modal opened={liveOpen} onClose={() => setLiveOpen(false)} title={t('mobileStudio.live.title')} size="lg">
        {liveOpen && <StudioActivityFeed projectId={project.id} />}
      </Modal>
    </Stack>
  );
}
