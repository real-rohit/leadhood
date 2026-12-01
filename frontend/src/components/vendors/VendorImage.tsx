'use client';

import { Box, Image, Loader, type ImageProps } from '@mantine/core';
import { IconPhotoOff } from '@tabler/icons-react';
import type { ComponentPropsWithoutRef } from 'react';
import { fetchMediaBlob, useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';

/** `?w=` on a vendor media link (the 320 px preview the server makes). */
function previewWidthOf(url: string | null | undefined): number | undefined {
  if (!url) return undefined;
  const m = /[?&]w=(\d+)/.exec(url);
  return m ? Number(m[1]) : undefined;
}

type Props = Omit<ImageProps, 'src'> &
  Omit<ComponentPropsWithoutRef<'img'>, keyof ImageProps | 'src'> & {
    src: string | null | undefined;
  };

/**
 * Vendor photo. Vendor media links point at the login-protected media proxy, so a plain <img src> gets
 * 401: load the bytes with the token (useResolvedMediaUrl) and show a blob link.
 */
export function VendorImage({ src, w, h, alt, ...rest }: Props) {
  const { url, loading, failed } = useResolvedMediaUrl(src, null, null, { previewWidth: previewWidthOf(src) });
  if (!url) {
    return (
      <Box
        w={w}
        h={h}
        style={{
          borderRadius: 6,
          background: 'var(--color-bg-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        {loading ? <Loader size="xs" /> : failed || !src ? <IconPhotoOff size={16} style={{ color: 'var(--color-text-secondary)' }} /> : null}
      </Box>
    );
  }
  return <Image src={url} w={w} h={h} alt={alt ?? ''} {...rest} />;
}

/** Open a vendor file (uploaded catalogue PDF, full photo) in a new tab: download it with the token first. */
export async function openVendorFile(url: string): Promise<void> {
  // Open the tab now (inside the click) so pop-up blockers allow it, then point it at the blob.
  const win = typeof window !== 'undefined' ? window.open('', '_blank') : null;
  try {
    const blob = await fetchMediaBlob(url);
    const objectUrl = URL.createObjectURL(blob);
    if (win) win.location.href = objectUrl;
    else window.open(objectUrl, '_blank');
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch (err) {
    win?.close();
    throw err;
  }
}

/** True when the link is our login-protected media proxy (needs openVendorFile); website links open directly. */
export function isProtectedMediaLink(url: string | null | undefined): boolean {
  return !!url && (url.includes('/api/storage/media') || url.includes('/storage/media/'));
}
