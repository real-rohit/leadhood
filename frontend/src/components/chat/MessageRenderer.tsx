'use client';

import React, { useState } from 'react';
import { Text, Box, Button, Group } from '@mantine/core';
import { IconDownload, IconMaximize, IconShare } from '@tabler/icons-react';
import { MediaLightbox, type LightboxItem } from '@/components/media/MediaLightbox';
import { StoredMedia } from '@/components/media/StoredMedia';
import { renderChatText } from '@/utils/chat-text-format';
import { isProductVideoUrl } from '@/utils/product-media';
import { fetchMediaBlob } from '@/hooks/useResolvedMediaUrl';
import { ChatVideoPlayer } from '@/components/chat/ChatVideoPlayer';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';

interface MessageRendererProps {
  content: string;
  isCustomer?: boolean;
}

export function MessageRenderer({ content, isCustomer }: MessageRendererProps) {
  const { t } = useT();
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  let parsed: any = null;
  let isJson = false;

  try {
    parsed = JSON.parse(content);
    // Ensure it is an object and not null or array, and contains a 'message', 'images', or 'documents' field
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && ('message' in parsed || 'images' in parsed || 'documents' in parsed)) {
      isJson = true;
    }
  } catch (e) {
    // Not valid JSON
  }

  // Fallback for regular text messages
  if (!isJson) {
    return (
      <Text size="sm" style={{ whiteSpace: 'pre-wrap', color: 'inherit' }}>
        {renderChatText(content)}
      </Text>
    );
  }

  // Render parsed JSON message
  return (
    <Box style={{ color: 'inherit' }}>
      {parsed.message && (
        <Text size="sm" style={{ whiteSpace: 'pre-wrap', marginBottom: parsed.images?.length > 0 ? '8px' : 0, color: 'inherit' }}>
          {renderChatText(parsed.message)}
        </Text>
      )}
      
      {parsed.images && Array.isArray(parsed.images) && parsed.images.length > 0 && (() => {
        // Photos / videos of this message with a browser URL, for the full-screen viewer.
        const viewerItems: Array<LightboxItem & { idx: number }> = parsed.images
          .map((img: any, idx: number) => {
            const raw = typeof img === 'string' ? img : img?.url;
            const url = typeof raw === 'string' ? raw : '';
            const key = typeof img === 'object' ? img?.key || img?.storageKey || null : null;
            if (!url && !key) return null;
            const video = isProductVideoUrl(url) || isProductVideoUrl(key);
            return {
              idx,
              url,
              type: video ? 'video' : 'image',
              storageKey: key,
              caption: typeof img === 'object' ? img?.caption || null : null,
              fileName: (typeof img === 'object' && img?.caption) || (video ? `video-${idx + 1}.mp4` : `image-${idx + 1}.jpg`),
            };
          })
          .filter(Boolean);
        const openViewer = (idx: number) => {
          const i = viewerItems.findIndex((v) => v.idx === idx);
          if (i >= 0) setViewerIndex(i);
        };
        return (
        <Box style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <MediaLightbox
            items={viewerItems}
            index={viewerIndex ?? 0}
            opened={viewerIndex !== null}
            onClose={() => setViewerIndex(null)}
            onIndexChange={setViewerIndex}
          />
          {parsed.images.map((img: any, idx: number) => {
            const src = typeof img === 'string' ? img : img?.url;
            const storageKey =
              typeof img === 'object'
                ? img?.key || img?.storageKey || undefined
                : undefined;
            if ((!src || typeof src !== 'string') && !storageKey) return null;
            const caption = typeof img === 'object' && img.caption ? img.caption : '';
            const isVideo = isProductVideoUrl(src) || isProductVideoUrl(storageKey);
            return (
              <Box key={idx} style={{ maxWidth: '300px', width: '100%' }}>
                {isVideo ? (
                  <Box style={{ position: 'relative' }}>
                    <ChatVideoPlayer url={src} storageKey={storageKey} />
                    {(src || storageKey) && (
                      <Box
                        onClick={() => openViewer(idx)}
                        title={t('webWork.chat.fullScreen')}
                        style={{ position: 'absolute', top: 6, right: 6, background: 'color-mix(in srgb, var(--color-overlay-media) 55%, transparent)', borderRadius: 6, padding: 3, lineHeight: 0, cursor: 'pointer' }}
                      >
                        <IconMaximize size={16} color="var(--color-overlay-on-media)" />
                      </Box>
                    )}
                  </Box>
                ) : (
                  <Box onClick={() => openViewer(idx)} style={{ cursor: 'zoom-in' }}>
                    {/* AI product photos often carry only a storage key — load them through the media API. */}
                    <StoredMedia
                      kind="image"
                      url={typeof src === 'string' ? src : null}
                      storageKey={storageKey}
                      alt={caption || t('webWork.chat.image')}
                      style={{ width: '100%', borderRadius: 8, objectFit: 'cover', display: 'block' }}
                    />
                  </Box>
                )}
                {caption && (
                  <Text size="xs" c="dimmed" mt={4} ta="center" fs="italic">
                    {caption}
                  </Text>
                )}
                <InlineMediaExport
                  url={src || storageKey || ''}
                  fileName={
                    caption ||
                    (isVideo ? `video-${idx + 1}.mp4` : `image-${idx + 1}.jpg`)
                  }
                />
              </Box>
            );
          })}
        </Box>
        );
      })()}

      {parsed.documents && Array.isArray(parsed.documents) && parsed.documents.length > 0 && (
        <Box style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: parsed.images?.length > 0 ? '8px' : 0 }}>
          {parsed.documents.map((doc: any, idx: number) => {
            const src = typeof doc === 'string' ? doc : doc?.url;
            const storageKey =
              typeof doc === 'object'
                ? doc?.key || doc?.storageKey || undefined
                : undefined;
            const fileName =
              typeof doc === 'object' ? doc.fileName || t('webWork.chat.document') : t('webWork.chat.document');
            const isVideo =
              isProductVideoUrl(src) ||
              isProductVideoUrl(storageKey) ||
              isProductVideoUrl(fileName);
            if (isVideo) {
              return (
                <Box key={idx} style={{ maxWidth: '300px', width: '100%' }}>
                  <ChatVideoPlayer url={src} storageKey={storageKey} />
                  <InlineMediaExport
                    url={src || storageKey || ''}
                    fileName={fileName || `video-${idx + 1}.mp4`}
                  />
                </Box>
              );
            }
            return (
            <Box key={idx} style={{ 
              maxWidth: '300px', 
              width: '100%', 
              padding: '12px', 
              border: '1px solid var(--color-border-default)',
              borderRadius: '8px', 
              backgroundColor: 'var(--color-bg-subtle)'
            }}>
              <Group justify="space-between" align="center" wrap="nowrap">
                <Text size="sm" fw={500} truncate style={{ flex: 1 }}>{fileName}</Text>
              </Group>
              {src && (
                <InlineMediaExport url={src} fileName={fileName} />
              )}
              {doc.caption && (
                <Text size="xs" opacity={0.6} mt={8} ta="left">
                  {doc.caption}
                </Text>
              )}
            </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}

function InlineMediaExport({ url, fileName }: { url: string; fileName: string }) {
  const { t } = useT();
  const [loading, setLoading] = useState<'download' | 'share' | null>(null);

  const run = async (mode: 'download' | 'share') => {
    setLoading(mode);
    try {
      const blob = await fetchMediaBlob(url);
      const file = new File([blob], fileName, {
        type: blob.type || 'application/octet-stream',
      });
      if (mode === 'share') {
        const nav = navigator as Navigator & {
          canShare?: (data: ShareData) => boolean;
        };
        if (nav.share && (!nav.canShare || nav.canShare({ files: [file] }))) {
          await nav.share({ files: [file], title: fileName });
          return;
        }
      }
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      notifications.show({
        color: 'danger',
        title: mode === 'share' ? t('webWork.chat.shareFailed') : t('webWork.chat.downloadFailed'),
        message: t('webWork.chat.exportFailed'),
      });
    } finally {
      setLoading(null);
    }
  };

  return (
    <Group gap={6} mt={6}>
      <Button
        size="xs"
        variant="light"
        leftSection={<IconDownload size={14} />}
        loading={loading === 'download'}
        onClick={() => void run('download')}
      >
        {t('webWork.chat.download')}
      </Button>
      <Button
        size="xs"
        variant="light"
        color="primary"
        leftSection={<IconShare size={14} />}
        loading={loading === 'share'}
        onClick={() => void run('share')}
      >
        {t('app.share')}
      </Button>
    </Group>
  );
}
