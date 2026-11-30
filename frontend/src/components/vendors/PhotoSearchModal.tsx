'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ActionIcon, Alert, Anchor, Badge, Button, FileButton, Group, Image, Loader, Modal, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { IconMessage, IconPhotoSearch, IconUpload } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { VendorMediaApi, type VendorPhotoSearchResult } from '@/services/vendors.service';
import { compressPhotoForUpload } from '@/utils/product-media';
import { useT } from '@/i18n/app';
import { errText, formatRate, timeAgo } from './vendor-format';
import { VendorImage } from './VendorImage';

interface Props {
  opened: boolean;
  onClose: () => void;
  /** Start with a stored vendor photo ("find similar"). */
  mediaId?: string | null;
  /** Open a vendor (drawer on the list page); without it the vendor's full page opens. */
  onOpenVendor?: (vendorId: string) => void;
}

/** Upload or take a photo → vendors with the closest photos, best first. */
export function PhotoSearchModal({ opened, onClose, mediaId, onOpenVendor }: Props) {
  const { t } = useT();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const search = useMutation<VendorPhotoSearchResult, unknown, { file?: File; mediaId?: string }>({
    mutationFn: async ({ file, mediaId: ref }) => {
      if (ref) return VendorMediaApi.searchByRef({ mediaId: ref }, 20);
      if (!file) throw new Error(t('webMore.vendors.pickPhoto'));
      const small = await compressPhotoForUpload(file);
      return VendorMediaApi.searchByFile(small, small.type || 'image/jpeg', 20);
    },
  });
  const { mutate, reset } = search;

  useEffect(() => {
    if (opened && mediaId) mutate({ mediaId });
    if (!opened) {
      reset();
      setPreviewUrl((u) => {
        if (u) URL.revokeObjectURL(u);
        return null;
      });
    }
  }, [opened, mediaId, mutate, reset]);

  const pick = (file: File | null) => {
    if (!file) return;
    setPreviewUrl((u) => {
      if (u) URL.revokeObjectURL(u);
      return URL.createObjectURL(file);
    });
    mutate({ file });
  };

  const items = search.data?.items ?? [];
  return (
    <Modal opened={opened} onClose={onClose} title={t('webMore.vendors.photoSearch')} size="xl">
      <Stack gap="sm">
        <Group align="flex-start" gap="md" wrap="wrap">
          {previewUrl && <Image src={previewUrl} w={120} h={120} radius="md" fit="cover" alt="" />}
          <Stack gap={6} style={{ flex: 1, minWidth: 220 }}>
            <Text size="sm" c="dimmed">
              {t('webMore.vendors.photoSearchHelp')}
            </Text>
            <Group>
              <FileButton onChange={pick} accept="image/png,image/jpeg,image/webp,image/heic">
                {(props) => (
                  <Button {...props} leftSection={<IconUpload size={14} />} loading={search.isPending}>
                    {t('webMore.vendors.choosePhoto')}
                  </Button>
                )}
              </FileButton>
            </Group>
            {search.data?.queryCaption && (
              <Text size="sm">
                {t('webMore.vendors.looksLike', { caption: search.data.queryCaption })}
              </Text>
            )}
          </Stack>
        </Group>

        {search.isPending && (
          <Group justify="center" py="md">
            <Loader size="sm" />
          </Group>
        )}
        {search.isError && (
          <Alert color="danger" variant="light">
            {errText(search.error, t)}
          </Alert>
        )}
        {search.isSuccess && items.length === 0 && (
          <Text size="sm" c="dimmed">
            {t('webMore.vendors.photoSearchEmpty')}
          </Text>
        )}
        {items.map((hit) => (
          <Paper key={hit.vendorId} withBorder p="sm" radius="md">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
                <Group gap={6}>
                  {onOpenVendor ? (
                    <Anchor component="button" type="button" fw={600} size="sm" onClick={() => onOpenVendor(hit.vendorId)}>
                      {hit.name}
                    </Anchor>
                  ) : (
                    <Anchor component={Link} href={`/dashboard/vendors/${hit.vendorId}`} fw={600} size="sm">
                      {hit.name}
                    </Anchor>
                  )}
                  <Badge size="xs" variant="light" color="info">
                    {t('webMore.vendors.matchPct', { n: Math.round(hit.score * 100) })}
                  </Badge>
                  {hit.city && (
                    <Text size="xs" c="dimmed">
                      {hit.city}
                    </Text>
                  )}
                </Group>
                <Group gap={6}>
                  {hit.photos.slice(0, 4).map((p) => (
                    <Tooltip key={p.mediaId} label={`${p.name || t('webMore.vendors.photo')} · ${Math.round(p.score * 100)}%`}>
                      <VendorImage src={p.thumbUrl} w={64} h={64} radius="sm" fit="cover" alt={p.name || ''} />
                    </Tooltip>
                  ))}
                </Group>
                {hit.offerings.length > 0 && (
                  <Text size="xs">
                    {hit.offerings
                      .slice(0, 4)
                      .map((o) => [o.rawName, formatRate(o), o.quotedAt ? `(${timeAgo(o.quotedAt, t)})` : null].filter(Boolean).join(' '))
                      .join(' · ')}
                  </Text>
                )}
              </Stack>
              {hit.conversationId && (
                <Tooltip label={t('webMore.vendors.openChat')}>
                  <ActionIcon component={Link} href={`/dashboard/inbox?conversationId=${hit.conversationId}`} variant="light" aria-label={t('webMore.vendors.openChat')}>
                    <IconMessage size={16} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>
          </Paper>
        ))}
        {!search.data && !search.isPending && !mediaId && (
          <Group justify="center" py="lg" c="dimmed">
            <IconPhotoSearch size={40} />
          </Group>
        )}
      </Stack>
    </Modal>
  );
}
