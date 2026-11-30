'use client';

import React, { useState } from 'react';
import { Box, Button, Group, Loader, Text } from '@mantine/core';
import {
  IconDownload,
  IconPhone,
  IconPlayerPlay,
  IconTrash,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { fetchMediaBlob, useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { formatCallDuration } from '@/services/calls.service';
import { useT } from '@/i18n/app';

type CallRecordingPlayerProps = {
  mediaUrl?: string | null;
  storageKey?: string | null;
  fileName?: string | null;
  durationSeconds?: number | null;
  compact?: boolean;
  onDelete?: () => void;
  deleting?: boolean;
};

export function CallRecordingPlayer({
  mediaUrl,
  storageKey,
  fileName,
  durationSeconds,
  compact = false,
  onDelete,
  deleting = false,
}: CallRecordingPlayerProps) {
  // Compact lists (details modal) must not fetch every file on open —
  // each recording is a full authenticated blob download.
  const { t } = useT();
  const [loadRequested, setLoadRequested] = useState(!compact);
  const [reloadKey, setReloadKey] = useState(0);
  const { url, loading, failed } = useResolvedMediaUrl(
    mediaUrl,
    storageKey,
    undefined,
    { enabled: loadRequested, reloadKey },
  );
  const [downloading, setDownloading] = useState(false);
  const [audioDuration, setAudioDuration] = useState<number | null>(
    durationSeconds ?? null,
  );
  const downloadName = fileName?.trim() || 'call-recording.m4a';

  if (!mediaUrl && !storageKey) {
    return (
      <Text size="xs" c="dimmed">
        {t('webSales.calls.noRecordingFile')}
      </Text>
    );
  }

  if (!loadRequested) {
    return (
      <Group gap="xs" wrap="nowrap">
        <IconPhone size={12} color="var(--mantine-color-primary-6)" />
        <Text size="xs" c="dimmed" lineClamp={1} style={{ flex: 1 }}>
          {downloadName}
        </Text>
        {audioDuration != null ? (
          <Text size="xs" fw={600} c="primary">
            {formatCallDuration(audioDuration)}
          </Text>
        ) : null}
        <Button
          size="compact-xs"
          variant="light"
          color="primary"
          leftSection={<IconPlayerPlay size={12} />}
          onClick={() => setLoadRequested(true)}
        >
          {t('webSales.calls.play')}
        </Button>
      </Group>
    );
  }

  if (loading) {
    return (
      <Group gap="xs">
        <Loader size="xs" />
        <Text size="xs" c="dimmed">
          {t('webSales.calls.loadingRecording')}
        </Text>
      </Group>
    );
  }

  if (failed || !url) {
    return (
      <Group gap="xs">
        <Text size="xs" c="danger">
          {t('webSales.calls.recordingLoadFailed')}
        </Text>
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => {
            setLoadRequested(true);
            setReloadKey((n) => n + 1);
          }}
        >
          {t('app.retry')}
        </Button>
      </Group>
    );
  }

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const blob = await fetchMediaBlob(url, storageKey);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = downloadName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      notifications.show({
        color: 'danger',
        title: t('webSales.calls.downloadFailed'),
        message: t('webSales.calls.downloadFailedBody'),
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Box>
      <Group gap={6} mb={compact ? 0 : 6} wrap="nowrap">
        <IconPhone size={12} color="var(--mantine-color-primary-6)" />
        <Text size="xs" c="dimmed" lineClamp={1} style={{ flex: 1 }}>
          {downloadName}
        </Text>
        {audioDuration != null ? (
          <Text size="xs" fw={600} c="primary">
            {formatCallDuration(audioDuration)}
          </Text>
        ) : null}
      </Group>
      <audio
        controls
        src={url}
        preload="metadata"
        style={{ width: '100%', height: compact ? 28 : 36 }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setAudioDuration(Math.round(d));
          }
        }}
      />
      {!compact ? (
        <Box mt={8}>
          <Group gap="xs">
            <Button
              size="xs"
              variant="light"
              color="primary"
              leftSection={<IconDownload size={14} />}
              loading={downloading}
              onClick={handleDownload}
            >
              {t('webSales.calls.download')}
            </Button>
            {onDelete ? (
              <Button
                size="xs"
                variant="subtle"
                color="danger"
                leftSection={<IconTrash size={14} />}
                loading={deleting}
                onClick={onDelete}
              >
                {t('app.delete')}
              </Button>
            ) : null}
          </Group>
        </Box>
      ) : null}
    </Box>
  );
}

/** Detect call-recording media from message/activity metadata. */
export function getCallRecordingMeta(
  metadata: Record<string, unknown> | null | undefined,
  options?: { treatAsCallActivity?: boolean },
): {
  isCallRecording: boolean;
  mediaUrl: string | null;
  storageKey: string | null;
  fileName: string | null;
  mediaType: string | null;
  durationSeconds: number | null;
  transcript: string | null;
} {
  const meta = metadata && typeof metadata === 'object' ? metadata : {};
  const mediaUrl = typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
  const storageKey = typeof meta.storageKey === 'string' ? meta.storageKey : null;
  const fileName = typeof meta.fileName === 'string' ? meta.fileName : null;
  const mediaType = typeof meta.mediaType === 'string' ? meta.mediaType : null;
  const transcript =
    typeof meta.transcript === 'string' && meta.transcript.trim()
      ? meta.transcript.trim()
      : null;
  const flagged = meta.isCallRecording === true;
  const audioLike =
    mediaType === 'audio' || mediaType === 'voice' || mediaType === 'ptt';
  const isCallRecording =
    flagged ||
    (!!mediaUrl && audioLike) ||
    (!!options?.treatAsCallActivity && !!(mediaUrl || storageKey));

  let durationSeconds: number | null = null;
  if (typeof meta.durationSeconds === 'number' && Number.isFinite(meta.durationSeconds)) {
    durationSeconds = Math.round(meta.durationSeconds);
  } else if (
    typeof meta.durationSeconds === 'string' &&
    meta.durationSeconds.trim() &&
    !Number.isNaN(Number(meta.durationSeconds))
  ) {
    durationSeconds = Math.round(Number(meta.durationSeconds));
  }

  return {
    isCallRecording,
    mediaUrl,
    storageKey,
    fileName,
    mediaType,
    durationSeconds,
    transcript,
  };
}
