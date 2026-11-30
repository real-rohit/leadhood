'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Box, Image, type ImageProps } from '@mantine/core';
import { IconPhotoOff, IconZoomIn } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

type Props = ImageProps &
  Omit<React.ComponentPropsWithoutRef<'img'>, keyof ImageProps | 'onClick'> & {
    /** Opens the viewer. Only fires once the photo has loaded. */
    onZoom?: () => void;
    /** Style for the wrapper (flex sizing, margins). */
    wrapperStyle?: React.CSSProperties;
  };

/**
 * A thumbnail that opens the photo viewer. It becomes clickable only after the photo has
 * loaded (a broken or placeholder image never opens an empty viewer), and shows a zoom
 * icon on hover. A photo that fails shows a quiet placeholder of the same size.
 */
export function ZoomableImage({ onZoom, wrapperStyle, src, onLoad, onError, style, fallbackSrc, ...rest }: Props) {
  const { t } = useT();
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [hover, setHover] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setState('loading');
    // A cached photo can finish before React attaches onLoad.
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) setState('loaded');
  }, [src]);

  const zoomable = state === 'loaded' && !!onZoom;
  const iconSize = typeof rest.h === 'number' && rest.h < 60 ? 16 : 22;
  const radius =
    rest.radius == null
      ? undefined
      : typeof rest.radius === 'number'
        ? rest.radius
        : `var(--mantine-radius-${rest.radius}, ${rest.radius})`;

  return (
    <Box
      pos="relative"
      display={rest.w != null ? 'inline-block' : 'block'}
      style={{ lineHeight: 0, maxWidth: '100%', borderRadius: radius, overflow: 'hidden', cursor: zoomable ? 'zoom-in' : undefined, ...wrapperStyle }}
      role={zoomable ? 'button' : undefined}
      tabIndex={zoomable ? 0 : undefined}
      aria-label={zoomable ? t('webMore.media.viewPhoto') : undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={(e) => {
        if (!zoomable) return;
        e.stopPropagation();
        onZoom?.();
      }}
      onKeyDown={(e) => {
        if (zoomable && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onZoom?.();
        }
      }}
    >
      {!src || (state === 'failed' && !fallbackSrc) ? (
        <Box
          w={rest.w ?? '100%'}
          h={rest.h ?? rest.mah ?? 120}
          title={t('webMore.media.photoNotAvailable')}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--color-bg-subtle)',
            border: '1px solid var(--color-border-default)',
            borderRadius: radius,
            color: 'var(--color-text-muted)',
          }}
        >
          <IconPhotoOff size={iconSize} stroke={1.5} />
        </Box>
      ) : (
      <Image
        ref={imgRef}
        src={src}
        style={style}
        onLoad={(e) => {
          // Mantine swaps in fallbackSrc after an error; that placeholder must not become zoomable.
          setState((s) => (s === 'failed' ? s : 'loaded'));
          onLoad?.(e);
        }}
        onError={(e) => {
          setState('failed');
          onError?.(e);
        }}
        fallbackSrc={fallbackSrc}
        {...rest}
      />
      )}
      {zoomable && (
        <Box
          aria-hidden
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 'inherit',
            background: 'color-mix(in srgb, var(--color-overlay-media) 35%, transparent)',
            color: 'var(--color-overlay-on-media)',
            opacity: hover ? 1 : 0,
            transition: 'opacity 120ms ease',
            pointerEvents: 'none',
          }}
        >
          <IconZoomIn size={iconSize} stroke={1.8} />
        </Box>
      )}
    </Box>
  );
}
