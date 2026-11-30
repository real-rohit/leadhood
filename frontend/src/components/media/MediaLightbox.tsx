'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionIcon, Box, Group, Loader, Modal, Text, Tooltip } from '@mantine/core';
import {
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconX,
  IconZoomIn,
  IconZoomOut,
  IconZoomReset,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { fetchMediaBlob, useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { appText, useT, type AppT } from '@/i18n/app';

export type LightboxItem = {
  /** Media URL (private storage URLs are loaded through the media API via `storageKey`). */
  url: string;
  type: 'image' | 'video';
  /** Storage key, for authenticated download. */
  storageKey?: string | null;
  fileName?: string;
  caption?: string | null;
};

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;

/** Save a chat photo / video / file to the device (same path as the inbox Download button). */
export async function downloadMedia(url: string, fileName: string, storageKey?: string | null, t?: AppT) {
  try {
    const blob = await fetchMediaBlob(url, storageKey);
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  } catch {
    // Last resort: open it, the browser can save from there.
    window.open(url, '_blank', 'noopener');
    const msg = t ? t('webMore.media.openedInNewTab') : appText('english', 'webMore.media.openedInNewTab');
    notifications.show({ color: 'caution', message: msg });
  }
}

/**
 * Full-screen photo / video viewer for Inbox and WhatsApp Groups: zoom (buttons, mouse wheel,
 * double-click), drag to pan when zoomed, previous / next, download, Esc to close.
 */
export function MediaLightbox({
  items,
  index,
  opened,
  onClose,
  onIndexChange,
}: {
  items: LightboxItem[];
  index: number;
  opened: boolean;
  onClose: () => void;
  onIndexChange?: (i: number) => void;
}) {
  const { t } = useT();
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [downloading, setDownloading] = useState(false);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const item = items[index];
  const many = items.length > 1;
  // Media the page is already showing loads straight from its URL (it is in the browser cache).
  // Only when that fails, or the item is private storage, go through the authenticated media API.
  const [directFailed, setDirectFailed] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const tryDirect =
    !!item &&
    !directFailed &&
    (/^(blob:|data:)/.test(item.url) || (!item.storageKey && /^(https?:|\/)/.test(item.url)));
  const resolved = useResolvedMediaUrl(item?.url || null, item?.storageKey || null, null, {
    enabled: opened && !!item && !tryDirect,
  });
  const shownUrl = tryDirect ? item.url : resolved.url;
  // The resolver's first render reports neither loading nor failed, so anything short of a
  // reported failure is still loading.
  const failed = mediaFailed || (!tryDirect && resolved.failed);

  const reset = useCallback(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  useEffect(reset, [index, opened, reset]);
  useEffect(() => {
    setDirectFailed(false);
    setMediaFailed(false);
  }, [index, opened]);

  const go = useCallback(
    (d: number) => {
      if (!many || !onIndexChange) return;
      onIndexChange((index + d + items.length) % items.length);
    },
    [many, onIndexChange, index, items.length],
  );

  useEffect(() => {
    if (!opened) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(MAX_ZOOM, z + 0.5));
      if (e.key === '-') setZoom((z) => Math.max(MIN_ZOOM, z - 0.5));
      if (e.key === '0') reset();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened, go, reset]);

  if (!item) return null;
  const isImage = item.type === 'image';
  const fileName = item.fileName || (isImage ? 'photo.jpg' : 'video.mp4');

  const zoomBy = (d: number) =>
    setZoom((z) => {
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z + d));
      if (next === 1) setOffset({ x: 0, y: 0 });
      return next;
    });

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen
      withCloseButton={false}
      padding={0}
      transitionProps={{ duration: 120 }}
      styles={{ content: { background: 'color-mix(in srgb, var(--color-overlay-media) 96%, transparent)' }, body: { height: '100%' } }}
    >
      <Box style={{ position: 'relative', height: '100vh', width: '100vw', overflow: 'hidden', color: 'white' }}>
        {/* Top bar */}
        <Group
          justify="space-between"
          px="md"
          py="sm"
          style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3, background: 'linear-gradient(color-mix(in srgb, var(--color-overlay-media) 60%, transparent), transparent)' }}
        >
          <Text size="sm" c="neutral.3" truncate style={{ maxWidth: '50vw' }}>
            {many ? `${index + 1} / ${items.length} · ` : ''}
            {item.caption || fileName}
          </Text>
          <Group gap={6}>
            {isImage && (
              <>
                <Tooltip label={t('webMore.media.zoomOutKey')}>
                  <ActionIcon variant="subtle" color="neutral.0" onClick={() => zoomBy(-0.5)} disabled={zoom <= MIN_ZOOM} aria-label={t('webMore.media.zoomOut')}>
                    <IconZoomOut size={20} />
                  </ActionIcon>
                </Tooltip>
                <Text size="xs" c="neutral.4" w={38} ta="center">
                  {Math.round(zoom * 100)}%
                </Text>
                <Tooltip label={t('webMore.media.zoomInKey')}>
                  <ActionIcon variant="subtle" color="neutral.0" onClick={() => zoomBy(0.5)} disabled={zoom >= MAX_ZOOM} aria-label={t('webMore.media.zoomIn')}>
                    <IconZoomIn size={20} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={t('webMore.media.fitKey')}>
                  <ActionIcon variant="subtle" color="neutral.0" onClick={reset} aria-label={t('webMore.media.resetZoom')}>
                    <IconZoomReset size={20} />
                  </ActionIcon>
                </Tooltip>
              </>
            )}
            <Tooltip label={t('webMore.media.download')}>
              <ActionIcon
                variant="subtle"
                color="neutral.0"
                aria-label={t('webMore.media.download')}
                onClick={async () => {
                  setDownloading(true);
                  await downloadMedia(item.url, fileName, item.storageKey, t);
                  setDownloading(false);
                }}
              >
                {downloading ? <Loader size={16} color="white" /> : <IconDownload size={20} />}
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('webMore.media.closeKey')}>
              <ActionIcon variant="subtle" color="neutral.0" onClick={onClose} aria-label={t('app.close')}>
                <IconX size={22} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>

        {/* Media */}
        <Box
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: isImage ? (zoom > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in') : 'default',
          }}
          onWheel={(e) => {
            if (!isImage) return;
            zoomBy(e.deltaY < 0 ? 0.25 : -0.25);
          }}
          onDoubleClick={() => {
            if (!isImage) return;
            if (zoom > 1) reset();
            else setZoom(2.5);
          }}
          onMouseDown={(e) => {
            if (!isImage || zoom <= 1) return;
            drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
            setDragging(true);
          }}
          onMouseMove={(e) => {
            if (!drag.current) return;
            setOffset({ x: drag.current.ox + (e.clientX - drag.current.x), y: drag.current.oy + (e.clientY - drag.current.y) });
          }}
          onMouseUp={() => {
            drag.current = null;
            setDragging(false);
          }}
          onMouseLeave={() => {
            drag.current = null;
            setDragging(false);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && zoom === 1) onClose();
          }}
        >
          {failed ? (
            <Text c="neutral.4">{isImage ? t('webMore.media.photoLoadFailed') : t('webMore.media.videoLoadFailed')}</Text>
          ) : !shownUrl ? (
            <Loader color="white" />
          ) : isImage ? (
            <img
              key={shownUrl}
              src={shownUrl}
              onError={() => (tryDirect ? setDirectFailed(true) : setMediaFailed(true))}
              alt={item.caption || t('webMore.media.photo')}
              draggable={false}
              style={{
                maxWidth: '94vw',
                maxHeight: '86vh',
                objectFit: 'contain',
                transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
                transition: dragging ? 'none' : 'transform 120ms ease-out',
                userSelect: 'none',
              }}
            />
          ) : (
            <video
              key={shownUrl}
              src={shownUrl}
              onError={() => (tryDirect ? setDirectFailed(true) : setMediaFailed(true))}
              controls
              autoPlay
              playsInline
              style={{ maxWidth: '94vw', maxHeight: '86vh', background: 'var(--color-overlay-media)', borderRadius: 6 }}
            />
          )}
        </Box>

        {many && (
          <>
            <ActionIcon
              size={44}
              radius="xl"
              variant="filled"
              color="ink"
              onClick={() => go(-1)}
              aria-label={t('webMore.media.previous')}
              style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', zIndex: 3, opacity: 0.85 }}
            >
              <IconChevronLeft size={24} />
            </ActionIcon>
            <ActionIcon
              size={44}
              radius="xl"
              variant="filled"
              color="ink"
              onClick={() => go(1)}
              aria-label={t('app.next')}
              style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', zIndex: 3, opacity: 0.85 }}
            >
              <IconChevronRight size={24} />
            </ActionIcon>
          </>
        )}
        {item.caption && (
          <Text
            size="sm"
            ta="center"
            c="neutral.2"
            style={{ position: 'absolute', bottom: 16, left: '10%', right: '10%', zIndex: 3, whiteSpace: 'pre-wrap' }}
          >
            {item.caption}
          </Text>
        )}
      </Box>
    </Modal>
  );
}
