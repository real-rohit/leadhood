'use client';

import { Box, Center, Group, Loader, Stack, Text } from '@mantine/core';
import { IconPhoto } from '@tabler/icons-react';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import type { LightboxItem } from '@/components/media/MediaLightbox';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { useT } from '@/i18n/app';

export type MatchProduct = { id: string; name: string; image: string | null };

const shortName = (name: string) => name.split(' (')[0];

function Placeholder({ size }: { size: number }) {
  return (
    <Center w={size} h={size} style={{ borderRadius: 8, background: 'var(--color-bg-subtle)' }}>
      <IconPhoto size={Math.round(size / 3)} stroke={1.2} color="var(--color-text-secondary)" />
    </Center>
  );
}

/**
 * The customer's photo (private storage, loaded through the media resolver) next to the products
 * the AI showed, so a person can compare them at a glance. Every photo opens big with zoom and
 * previous / next across all of them.
 */
export function MatchPhotos({
  customer,
  shown,
  size = 168,
}: {
  /** Customer photo: storage key and / or original link. Null = only the products. */
  customer: { storageKey?: string | null; src?: string | null } | null;
  shown: MatchProduct[];
  size?: number;
}) {
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const { open, viewer } = usePhotoViewer();
  const resolved = useResolvedMediaUrl(customer?.src ?? null, customer?.storageKey ?? null);
  const productSize = Math.round(size * 0.62);

  const items: LightboxItem[] = [];
  if (customer && resolved.url) {
    items.push({ url: resolved.url, type: 'image', storageKey: customer.storageKey ?? null, caption: t('galleryCheck.customerPhoto') });
  }
  const productItems = shown.map((p, i) => {
    const url = p.image ? resolvePublicMediaUrl(p.image) || p.image : null;
    if (url) items.push({ url, type: 'image', caption: `${i + 1}. ${shortName(p.name)}` });
    return { ...p, url };
  });
  const zoom = (url: string) => {
    const at = items.findIndex((x) => x.url === url);
    open(items, Math.max(0, at));
  };

  return (
    <Group gap="md" align="flex-start" wrap="wrap">
      {viewer}
      {customer && (
        <Stack gap={4} align="center">
          {resolved.loading ? (
            <Center w={size} h={size}>
              <Loader size="sm" color="primary" />
            </Center>
          ) : resolved.url && !resolved.failed ? (
            <ZoomableImage
              src={resolved.url}
              alt={t('galleryCheck.customerPhoto')}
              w={size}
              h={size}
              fit="cover"
              radius={8}
              onZoom={() => zoom(resolved.url!)}
            />
          ) : (
            <Placeholder size={size} />
          )}
          <Text size="xs" fw={600}>
            {t('galleryCheck.customerPhoto')}
          </Text>
        </Stack>
      )}
      {productItems.length > 0 && (
        <Stack gap={4}>
          <Text size="xs" c="dimmed">
            {t('galleryCheck.aiShowed')}
          </Text>
          <Group gap="sm" align="flex-start" wrap="wrap">
            {productItems.map((p, i) => (
              <Stack key={p.id} gap={2} w={productSize}>
                {p.url ? (
                  <ZoomableImage
                    src={p.url}
                    alt={shortName(p.name)}
                    w={productSize}
                    h={productSize}
                    fit="cover"
                    radius={8}
                    onZoom={() => zoom(p.url!)}
                  />
                ) : (
                  <Placeholder size={productSize} />
                )}
                <Box>
                  <Text size="xs" lineClamp={2}>
                    {i + 1}. {shortName(p.name)}
                  </Text>
                </Box>
              </Stack>
            ))}
          </Group>
        </Stack>
      )}
    </Group>
  );
}
