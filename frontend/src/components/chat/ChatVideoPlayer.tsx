'use client';

import { Box, Loader, Text } from '@mantine/core';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { useT } from '@/i18n/app';

export function ChatVideoPlayer({
  url,
  storageKey,
  onLoaded,
}: {
  url?: string | null;
  storageKey?: string | null;
  onLoaded?: () => void;
}) {
  const { t } = useT();
  const { url: resolved, loading, failed } = useResolvedMediaUrl(
    url,
    storageKey,
  );

  if (loading) {
    return (
      <Box
        py={24}
        style={{
          display: 'flex',
          justifyContent: 'center',
          background: 'var(--color-overlay-media)',
          borderRadius: 6,
        }}
      >
        <Loader size="sm" color="neutral" />
      </Box>
    );
  }

  if (failed || !resolved) {
    return (
      <Box px={8} py={10}>
        <Text size="sm" fs="italic" c="dimmed">
          {t('webWork.chat.videoUnavailable')}
        </Text>
      </Box>
    );
  }

  return (
    <video
      src={resolved}
      controls
      playsInline
      preload="metadata"
      onLoadedData={onLoaded}
      style={{
        width: '100%',
        maxHeight: 280,
        borderRadius: 6,
        display: 'block',
        background: 'var(--color-overlay-media)',
      }}
    />
  );
}
