'use client';

import type { CSSProperties } from 'react';
import { Box, Loader, Text } from '@mantine/core';
import { IconPhotoOff } from '@tabler/icons-react';
import { CHAT_PHOTO_PREVIEW_WIDTH, useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { useT } from '@/i18n/app';

/**
 * Photo / video / voice note from our storage. Chat media lives in a private bucket, so the browser
 * cannot open its raw URL — this loads it through the signed-in media API (same as inbox bubbles).
 */
export function StoredMedia({
  kind,
  url,
  storageKey,
  alt,
  style,
}: {
  kind: 'image' | 'video' | 'audio';
  url?: string | null;
  storageKey?: string | null;
  alt?: string;
  style?: CSSProperties;
}) {
  const { t } = useT();
  const media = useResolvedMediaUrl(url, storageKey, null, {
    previewWidth: kind === 'image' ? CHAT_PHOTO_PREVIEW_WIDTH : undefined,
  });

  if (media.loading || (!media.url && !media.failed && (url || storageKey))) {
    return (
      <Box style={{ ...placeholder, ...(kind === 'audio' ? { height: 40 } : {}), ...style }}>
        <Loader size="xs" color="neutral" />
      </Box>
    );
  }
  if (!media.url) {
    return (
      <Box style={{ ...placeholder, ...(kind === 'audio' ? { height: 40 } : {}), ...style }}>
        <IconPhotoOff size={18} />
        <Text size="xs">
          {kind === 'audio'
            ? t('webMore.media.voiceLoadFailed')
            : kind === 'video'
              ? t('webMore.media.videoLoadFailed')
              : t('webMore.media.photoLoadFailed')}
        </Text>
      </Box>
    );
  }
  if (kind === 'audio') return <audio controls src={media.url} style={style} />;
  if (kind === 'video') {
    return <video src={media.url} preload="metadata" muted playsInline style={style} />;
  }
  return <img src={media.url} alt={alt || t('webMore.media.photo')} style={style} />;
}

const placeholder: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  minHeight: 120,
  width: '100%',
  borderRadius: 8,
  background: 'var(--color-bg-subtle)',
  color: 'var(--color-text-secondary)',
};
