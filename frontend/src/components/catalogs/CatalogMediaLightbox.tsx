'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Box,
  Group,
  Modal,
  ScrollArea,
  Text,
  UnstyledButton,
} from '@mantine/core';
import {
  IconChevronLeft,
  IconChevronRight,
  IconMaximize,
  IconMinimize,
  IconPlayerPlay,
  IconX,
} from '@tabler/icons-react';
import { Z } from '@/theme/layers';
import type { ProductMediaItem } from '@/utils/product-media';

const MIN_SCALE = 1;
const MAX_SCALE = 4.5;
const TAP = 48;

function CatalogPinchImage({
  src,
  alt,
  onSwipe,
}: {
  src: string;
  alt: string;
  onSwipe?: (dir: -1 | 1) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const scaleRef = useRef(1);
  const xRef = useRef(0);
  const yRef = useRef(0);
  const pinchStart = useRef<{ dist: number; scale: number } | null>(null);
  const panStart = useRef<{ x: number; y: number; tx: number; ty: number } | null>(
    null,
  );
  const swipeRef = useRef(onSwipe);
  useEffect(() => {
    swipeRef.current = onSwipe;
  }, [onSwipe]);
  const swipeStartX = useRef<number | null>(null);
  const didPinch = useRef(false);

  const apply = () => {
    const el = layerRef.current;
    if (!el) return;
    el.style.transform = `translate3d(${xRef.current}px, ${yRef.current}px, 0) scale(${scaleRef.current})`;
  };

  const reset = () => {
    scaleRef.current = 1;
    xRef.current = 0;
    yRef.current = 0;
    apply();
  };

  useEffect(() => {
    reset();
  }, [src]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        didPinch.current = true;
        pinchStart.current = {
          dist: Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          ),
          scale: scaleRef.current,
        };
        panStart.current = null;
        swipeStartX.current = null;
        return;
      }
      if (e.touches.length === 1) {
        if (scaleRef.current > 1.05) {
          panStart.current = {
            x: e.touches[0].clientX,
            y: e.touches[0].clientY,
            tx: xRef.current,
            ty: yRef.current,
          };
        } else {
          swipeStartX.current = e.touches[0].clientX;
        }
      }
    };

    const onMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStart.current) {
        e.preventDefault();
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY,
        );
        const next = Math.min(
          MAX_SCALE,
          Math.max(
            MIN_SCALE,
            pinchStart.current.scale * (dist / Math.max(pinchStart.current.dist, 1)),
          ),
        );
        scaleRef.current = next;
        if (next <= 1.02) {
          xRef.current = 0;
          yRef.current = 0;
        }
        apply();
        return;
      }
      if (e.touches.length === 1 && panStart.current && scaleRef.current > 1.05) {
        e.preventDefault();
        xRef.current =
          panStart.current.tx + (e.touches[0].clientX - panStart.current.x);
        yRef.current =
          panStart.current.ty + (e.touches[0].clientY - panStart.current.y);
        apply();
      }
    };

    const onEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) return;
      const startX = swipeStartX.current;
      pinchStart.current = null;
      panStart.current = null;
      swipeStartX.current = null;
      if (scaleRef.current < 1.05) reset();
      if (didPinch.current) {
        didPinch.current = false;
        return;
      }
      if (startX != null && scaleRef.current <= 1.05 && e.changedTouches[0]) {
        const dx = e.changedTouches[0].clientX - startX;
        if (dx > 72) swipeRef.current?.(-1);
        if (dx < -72) swipeRef.current?.(1);
      }
    };

    box.addEventListener('touchstart', onStart, { passive: true });
    box.addEventListener('touchmove', onMove, { passive: false });
    box.addEventListener('touchend', onEnd);
    box.addEventListener('touchcancel', onEnd);
    return () => {
      box.removeEventListener('touchstart', onStart);
      box.removeEventListener('touchmove', onMove);
      box.removeEventListener('touchend', onEnd);
      box.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  return (
    <Box
      ref={boxRef}
      style={{
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        touchAction: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        ref={layerRef}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transformOrigin: 'center center',
          willChange: 'transform',
        }}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          style={{
            maxWidth: '100%',
            maxHeight: '100%',
            objectFit: 'contain',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            display: 'block',
          }}
        />
      </div>
    </Box>
  );
}

export function CatalogMediaLightbox({
  opened,
  onClose,
  title,
  items,
  initialIndex = 0,
  onMediaView,
}: {
  opened: boolean;
  onClose: () => void;
  title: string;
  items: ProductMediaItem[];
  initialIndex?: number;
  /** Called when the viewer swipes to another photo or plays a video. */
  onMediaView?: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const current = items[index];

  useEffect(() => {
    if (!opened) return;
    setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)));
  }, [opened, initialIndex, items.length]);

  // A swipe to another item while open counts as a media view. Closing resets the index so
  // opening the next product does not look like a swipe.
  const wasOpened = useRef(false);
  const prevIndex = useRef(0);
  useEffect(() => {
    if (opened && wasOpened.current && prevIndex.current !== index) onMediaView?.();
    wasOpened.current = opened;
    prevIndex.current = index;
    if (!opened) setIndex(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, opened]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.currentTime = 0;
    }
  }, [index]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const go = useCallback(
    (next: number) => {
      if (items.length === 0) return;
      setIndex((next + items.length) % items.length);
    },
    [items.length],
  );

  useEffect(() => {
    if (!opened) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(index + 1);
      if (e.key === 'ArrowLeft') go(index - 1);
      if (e.key === 'Escape' && !document.fullscreenElement) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened, index, go, onClose]);

  const toggleFullscreen = async () => {
    const video = videoRef.current as HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
    };
    if (
      current?.type === 'video' &&
      video?.webkitEnterFullscreen &&
      !document.fullscreenEnabled
    ) {
      video.webkitEnterFullscreen();
      return;
    }
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const target = stageRef.current;
      if (target?.requestFullscreen) await target.requestFullscreen();
    } catch {
      /* iOS / older browsers ignore element fullscreen */
    }
  };

  if (!current) return null;

  const iconBtn = {
    width: TAP,
    height: TAP,
    minWidth: TAP,
    minHeight: TAP,
  } as const;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen
      padding={0}
      withCloseButton={false}
      // Opens over the product picker (another modal): one step above the modal layer.
      zIndex={Z.modal + 10}
      styles={{
        content: { background: 'var(--color-overlay-media)' },
        body: { height: '100dvh', display: 'flex', flexDirection: 'column' },
      }}
    >
      <Group
        justify="space-between"
        wrap="nowrap"
        gap="sm"
        px="md"
        py="sm"
        style={{
          background: 'color-mix(in srgb, var(--color-overlay-media) 82%, transparent)',
          paddingTop: 'max(12px, env(safe-area-inset-top))',
        }}
      >
        <Box style={{ minWidth: 0, flex: 1 }}>
          <Text
            c="white"
            fw={700}
            lineClamp={2}
            style={{ fontSize: 18, lineHeight: 1.3 }}
          >
            {title}
          </Text>
          <Text c="var(--color-overlay-on-media)" opacity={0.8} style={{ fontSize: 16, marginTop: 4 }}>
            {index + 1} / {items.length}
            {current.type === 'video' ? ' · Video' : ' · Pinch to zoom'}
          </Text>
        </Box>
        <Group gap={8} wrap="nowrap">
          <ActionIcon
            variant="filled"
            color="ink"
            radius="xl"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            style={iconBtn}
          >
            {isFullscreen ? <IconMinimize size={26} /> : <IconMaximize size={26} />}
          </ActionIcon>
          <ActionIcon
            variant="filled"
            color="neutral"
            radius="xl"
            onClick={onClose}
            aria-label="Close"
            style={iconBtn}
          >
            <IconX size={28} />
          </ActionIcon>
        </Group>
      </Group>

      <Box
        ref={stageRef}
        style={{
          flex: 1,
          minHeight: 0,
          position: 'relative',
          background: 'var(--color-overlay-media)',
        }}
      >
        {items.length > 1 && (
          <>
            <ActionIcon
              variant="filled"
              color="ink"
              radius="xl"
              onClick={() => go(index - 1)}
              aria-label="Previous"
              style={{
                ...iconBtn,
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                zIndex: 2,
              }}
            >
              <IconChevronLeft size={28} />
            </ActionIcon>
            <ActionIcon
              variant="filled"
              color="ink"
              radius="xl"
              onClick={() => go(index + 1)}
              aria-label="Next"
              style={{
                ...iconBtn,
                position: 'absolute',
                right: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                zIndex: 2,
              }}
            >
              <IconChevronRight size={28} />
            </ActionIcon>
          </>
        )}

        {current.type === 'video' ? (
          <video
            key={current.url}
            ref={videoRef}
            src={current.url}
            onPlay={onMediaView}
            controls
            playsInline
            preload="metadata"
            style={{
              width: '100%',
              height: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
              background: 'var(--color-overlay-media)',
            }}
          />
        ) : (
          <CatalogPinchImage
            src={current.url}
            alt={title}
            onSwipe={(dir) =>
              setIndex((i) => (i + dir + items.length) % items.length)
            }
          />
        )}
      </Box>

      {items.length > 1 && (
        <ScrollArea
          type="scroll"
          offsetScrollbars
          px="md"
          py="sm"
          style={{
            background: 'color-mix(in srgb, var(--color-overlay-media) 90%, transparent)',
            paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
          }}
        >
          <Group gap={10} wrap="nowrap">
            {items.map((item, i) => (
              <UnstyledButton
                key={`${item.url}-${i}`}
                onClick={() => setIndex(i)}
                style={{
                  flex: '0 0 auto',
                  width: 84,
                  height: 84,
                  borderRadius: 10,
                  overflow: 'hidden',
                  border:
                    i === index ? '3px solid var(--color-overlay-on-media)' : '3px solid transparent',
                  position: 'relative',
                }}
              >
                {item.type === 'video' ? (
                  <>
                    <video
                      src={item.url}
                      muted
                      preload="metadata"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                    <IconPlayerPlay
                      size={22}
                      color="var(--color-overlay-on-media)"
                      style={{
                        position: 'absolute',
                        left: '50%',
                        top: '50%',
                        transform: 'translate(-50%, -50%)',
                      }}
                    />
                  </>
                ) : (
                  <img
                    src={item.url}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                )}
              </UnstyledButton>
            ))}
          </Group>
        </ScrollArea>
      )}
    </Modal>
  );
}
