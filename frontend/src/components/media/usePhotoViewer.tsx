'use client';

import React, { useCallback, useState } from 'react';
import { MediaLightbox, type LightboxItem } from './MediaLightbox';
import { isProductVideoUrl, resolvePublicMediaUrl } from '@/utils/product-media';

/** A photo/video URL (relative /api/media/file/... is fine) or a ready lightbox item. */
export type ViewerSource = string | LightboxItem;

const toItem = (src: ViewerSource): LightboxItem =>
  typeof src === 'string'
    ? {
        url: resolvePublicMediaUrl(src) || src,
        type: isProductVideoUrl(src) ? 'video' : 'image',
        fileName: src.split('/').pop()?.split('?')[0] || 'photo',
      }
    : src;

/**
 * Click a photo to see it big: zoom (wheel, buttons, double-click), pan, previous / next, download.
 * `open(list, index)` shows the list starting at index; render `viewer` once in the component.
 * Use `ZoomableImage` for the thumbnails: clickable once loaded, with a zoom icon on hover.
 */
export function usePhotoViewer() {
  const [state, setState] = useState<{ items: LightboxItem[]; index: number } | null>(null);
  const open = useCallback((sources: ViewerSource[], index = 0) => {
    const items = sources.filter(Boolean).map(toItem);
    if (items.length) setState({ items, index: Math.min(Math.max(0, index), items.length - 1) });
  }, []);
  const viewer = state ? (
    <MediaLightbox
      items={state.items}
      index={state.index}
      opened
      onClose={() => setState(null)}
      onIndexChange={(i) => setState((s) => (s ? { ...s, index: i } : s))}
    />
  ) : null;
  return { open, viewer };
}
