'use client';

import { useEffect, useRef } from 'react';
import { Badge, Button, Card, Group, Progress, Stack, Text } from '@mantine/core';
import { IconCheck, IconPlayerPause, IconPlayerPlay, IconRefresh, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { formatBytes, formatClock } from './logic';
import type { RecordedTake, UploadState } from './types';
import classes from './StudioRecorder.module.css';

export interface TakeCardProps {
  take: RecordedTake;
  upload?: UploadState;
  disabled?: boolean;
  onKeep: () => void;
  onRedo: () => void;
  onRemove: () => void;
  onResumeUpload: () => void;
  onPauseUpload: () => void;
}

/** One take: playback, then keep / redo while in review; upload progress once kept. */
export function TakeCard({ take, upload, disabled, onKeep, onRedo, onRemove, onResumeUpload, onPauseUpload }: TakeCardProps) {
  const { t } = useT();
  const percent = Math.round((upload?.progress ?? 0) * 100);
  const cardRef = useRef<HTMLDivElement>(null);
  // A new take to review: bring Keep / Redo into view (on phones the list is below the camera).
  useEffect(() => {
    if (take.state === 'review') cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [take.state, take.id]);
  return (
    <Card ref={cardRef} withBorder padding="sm" radius="md" data-testid={`take-${take.number}`} data-state={take.state} data-upload={upload?.status ?? 'idle'}>
      <Stack gap={8}>
        <Group justify="space-between" gap={6} wrap="nowrap">
          <Text fw={600} size="sm">
            {t('webVideoRecorder.take', { n: take.number })}
          </Text>
          <Group gap={6} wrap="nowrap">
            <Text size="xs" c="dimmed">
              {formatClock(take.durationMs)} · {formatBytes(take.blob.size)}
            </Text>
            {take.state === 'kept' ? (
              <Badge size="sm" color="success" variant="light" leftSection={<IconCheck size={12} />}>
                {t('webVideoRecorder.kept')}
              </Badge>
            ) : null}
          </Group>
        </Group>
        <video className={classes.takeVideo} src={take.url} controls playsInline preload="metadata" />
        <Text size="xs" c="dimmed">
          {t('webVideoRecorder.lineMarks', { n: take.marks.length })}
        </Text>

        {take.state === 'review' ? (
          <>
            <Text size="sm">{t('webVideoRecorder.review')}</Text>
            <Group grow gap={8}>
              <Button color="success" leftSection={<IconCheck size={16} />} onClick={onKeep} disabled={disabled}>
                {t('webVideoRecorder.keep')}
              </Button>
              <Button variant="default" leftSection={<IconRefresh size={16} />} onClick={onRedo} disabled={disabled}>
                {t('webVideoRecorder.redo')}
              </Button>
            </Group>
          </>
        ) : (
          <Stack gap={6}>
            <Progress
              value={percent}
              color={upload?.status === 'failed' ? 'danger' : upload?.status === 'done' ? 'success' : 'primary'}
              aria-label={t('webVideoRecorder.upload.uploading', { percent })}
            />
            <Group justify="space-between" gap={6} wrap="nowrap">
              <Text size="xs" c={upload?.status === 'failed' ? 'danger' : 'dimmed'} style={{ minWidth: 0 }} lineClamp={2}>
                {upload?.status === 'done'
                  ? t('webVideoRecorder.upload.done')
                  : upload?.status === 'failed'
                    ? t('webVideoRecorder.upload.failed', { percent, reason: upload.error ?? '' })
                    : upload?.status === 'paused'
                      ? t('webVideoRecorder.upload.paused', { percent })
                      : t('webVideoRecorder.upload.uploading', { percent })}
              </Text>
              <Group gap={4} wrap="nowrap">
                {upload?.status === 'failed' || upload?.status === 'paused' ? (
                  <Button size="compact-xs" variant="light" leftSection={<IconPlayerPlay size={12} />} onClick={onResumeUpload}>
                    {t('webVideoRecorder.upload.resume')}
                  </Button>
                ) : null}
                {upload?.status === 'uploading' ? (
                  <Button size="compact-xs" variant="subtle" leftSection={<IconPlayerPause size={12} />} onClick={onPauseUpload}>
                    {t('webVideoRecorder.upload.pause')}
                  </Button>
                ) : null}
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="danger"
                  onClick={onRemove}
                  disabled={disabled}
                  aria-label={t('webVideoRecorder.removeTake')}
                >
                  <IconTrash size={14} />
                </Button>
              </Group>
            </Group>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
