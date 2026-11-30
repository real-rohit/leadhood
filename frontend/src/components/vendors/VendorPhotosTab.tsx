'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  FileButton,
  Group,
  Loader,
  Menu,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconDots, IconPencil, IconPhotoSearch, IconRefresh, IconSearch, IconTrash, IconUpload } from '@tabler/icons-react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { VendorMediaApi, type VendorDetail, type VendorMediaView } from '@/services/vendors.service';
import { compressPhotoForUpload } from '@/utils/product-media';
import { useT } from '@/i18n/app';
import { errText } from './vendor-format';
import { VendorImage, openVendorFile } from './VendorImage';

const PAGE = 40;

export function VendorPhotosTab({ vendor, onSearchSimilar }: { vendor: VendorDetail; onSearchSimilar?: (mediaId: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [debouncedQ] = useDebouncedValue(q, 400);
  const [offeringFilter, setOfferingFilter] = useState<string | null>(null);
  const [editing, setEditing] = useState<VendorMediaView | null>(null);
  const [deleting, setDeleting] = useState<VendorMediaView | null>(null);
  const [preview, setPreview] = useState<VendorMediaView | null>(null);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);

  const media = useInfiniteQuery({
    queryKey: ['vendor', vendor.id, 'media', debouncedQ, offeringFilter],
    queryFn: ({ pageParam }) =>
      VendorMediaApi.list(vendor.id, { q: debouncedQ.trim() || undefined, offeringId: offeringFilter || undefined, cursor: pageParam ?? undefined, limit: PAGE }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = useMemo(() => media.data?.pages.flatMap((p) => p.items) ?? [], [media.data]);
  const total = media.data?.pages[0]?.total ?? null;

  const moreRef = useRef<HTMLDivElement | null>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = media;
  useEffect(() => {
    const el = moreRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage();
      },
      { rootMargin: '600px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['vendor', vendor.id] });
    qc.invalidateQueries({ queryKey: ['vendors'] });
  };
  const onErr = (err: unknown) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) });

  const upload = async (files: File[]) => {
    if (!files.length) return;
    setUploading({ done: 0, total: files.length });
    let added = 0;
    let dupes = 0;
    for (const original of files) {
      try {
        const file = await compressPhotoForUpload(original);
        const r = await VendorMediaApi.upload(vendor.id, file, { fileName: file.name, mimeType: file.type || 'image/jpeg' });
        if (r.duplicate) dupes++;
        else added++;
      } catch (err) {
        onErr(err);
      }
      setUploading((u) => (u ? { ...u, done: u.done + 1 } : u));
    }
    setUploading(null);
    notifications.show({
      color: 'success',
      title: t('app.saved'),
      message: dupes ? t('webMore.vendors.photosAddedDupes', { n: added, d: dupes }) : t('webMore.vendors.photosAdded', { n: added }),
    });
    refresh();
  };

  const remove = useMutation({
    mutationFn: (id: string) => VendorMediaApi.remove(id),
    onSuccess: () => {
      setDeleting(null);
      refresh();
    },
    onError: onErr,
  });
  const reEmbed = useMutation({
    mutationFn: (id: string) => VendorMediaApi.reEmbed(id),
    onSuccess: (r) =>
      notifications.show({ color: r.queued ? 'success' : 'caution', title: r.queued ? t('webMore.vendors.reEmbedQueued') : t('webMore.vendors.reprofileOff'), message: '' }),
    onError: onErr,
  });

  const offeringOptions = vendor.offerings
    .filter((o) => o.status !== 'rejected')
    .map((o) => ({ value: o.id, label: o.rawName }));

  return (
    <Stack gap="sm">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <Group gap="sm" align="flex-end">
          <TextInput
            size="xs"
            leftSection={<IconSearch size={12} />}
            placeholder={t('webMore.vendors.searchPhotosPh')}
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            w={220}
          />
          {offeringOptions.length > 0 && (
            <Select
              size="xs"
              placeholder={t('webMore.vendors.allProducts')}
              clearable
              data={offeringOptions}
              value={offeringFilter}
              onChange={setOfferingFilter}
              w={200}
            />
          )}
          {total != null && (
            <Text size="xs" c="dimmed">
              {t('webMore.vendors.photosN', { n: total })}
            </Text>
          )}
        </Group>
        <FileButton onChange={(f) => void upload(f)} accept="image/png,image/jpeg,image/webp,image/heic" multiple>
          {(props) => (
            <Button {...props} size="xs" leftSection={<IconUpload size={14} />} loading={!!uploading}>
              {uploading ? t('webMore.vendors.uploadingN', { done: uploading.done, total: uploading.total }) : t('webMore.vendors.addPhotos')}
            </Button>
          )}
        </FileButton>
      </Group>

      {media.isLoading ? (
        <Group justify="center" py="lg">
          <Loader size="sm" />
        </Group>
      ) : items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webMore.vendors.noPhotosYet')}
        </Text>
      ) : (
        <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }} spacing="sm">
          {items.map((m) => {
            const linked = m.offeringId ? vendor.offerings.find((o) => o.id === m.offeringId) : null;
            return (
              <Card key={m.id} withBorder padding={6} radius="md">
                <Card.Section>
                  <VendorImage
                    src={m.thumbUrl || m.url}
                    h={140}
                    fit="cover"
                    alt={m.name || ''}
                    style={{ cursor: 'zoom-in' }}
                    onClick={() => setPreview(m)}
                  />
                </Card.Section>
                <Group justify="space-between" wrap="nowrap" mt={6} gap={4}>
                  <Stack gap={0} style={{ minWidth: 0 }}>
                    <Text size="xs" fw={600} lineClamp={1}>
                      {m.name || t('webMore.vendors.unnamedPhoto')}
                    </Text>
                    {linked && (
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {t('webMore.vendors.linkedTo', { name: linked.rawName })}
                      </Text>
                    )}
                  </Stack>
                  <Menu position="bottom-end" withinPortal>
                    <Menu.Target>
                      <ActionIcon size="sm" variant="subtle" color="neutral" aria-label={t('webMore.vendors.photoActions')}>
                        <IconDots size={14} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setEditing(m)}>
                        {t('webMore.vendors.editPhoto')}
                      </Menu.Item>
                      {onSearchSimilar && (
                        <Menu.Item leftSection={<IconPhotoSearch size={14} />} onClick={() => onSearchSimilar(m.id)}>
                          {t('webMore.vendors.findSimilar')}
                        </Menu.Item>
                      )}
                      {!m.embedded && (
                        <Menu.Item leftSection={<IconRefresh size={14} />} onClick={() => reEmbed.mutate(m.id)}>
                          {t('webMore.vendors.readAgain')}
                        </Menu.Item>
                      )}
                      <Menu.Divider />
                      <Menu.Item color="danger" leftSection={<IconTrash size={14} />} onClick={() => setDeleting(m)}>
                        {t('app.delete')}
                      </Menu.Item>
                    </Menu.Dropdown>
                  </Menu>
                </Group>
                <Group gap={4} mt={4}>
                  {m.labelStatus === 'edited' ? (
                    <Badge size="xs" variant="light" color="success">
                      {t('webMore.vendors.editedByTeam')}
                    </Badge>
                  ) : m.name ? (
                    <Badge size="xs" variant="light" color="info">
                      {t('webMore.vendors.aiName')}
                    </Badge>
                  ) : null}
                  {!m.embedded && (
                    <Badge size="xs" variant="outline" color={m.embedError ? 'danger' : 'neutral'}>
                      {m.embedError ? t('webMore.vendors.readFailed') : t('webMore.vendors.reading')}
                    </Badge>
                  )}
                  {m.pageNumber != null && (
                    <Badge size="xs" variant="outline" color="neutral">
                      {t('webMore.vendors.pageN', { n: m.pageNumber })}
                    </Badge>
                  )}
                </Group>
              </Card>
            );
          })}
        </SimpleGrid>
      )}
      <div ref={moreRef} />
      {isFetchingNextPage && (
        <Group justify="center">
          <Loader size="xs" />
        </Group>
      )}

      <PhotoEditModal media={editing} offeringOptions={offeringOptions} onClose={() => setEditing(null)} onSaved={refresh} />
      <Modal opened={!!deleting} onClose={() => setDeleting(null)} title={t('webMore.vendors.deletePhotoQ')} size="sm">
        <Stack gap="sm">
          <Text size="sm">{t('webMore.vendors.deletePhotoWarn')}</Text>
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setDeleting(null)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" size="xs" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>
              {t('app.delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={!!preview} onClose={() => setPreview(null)} size="xl" title={preview?.name || t('webMore.vendors.photo')}>
        {preview && (
          <Stack gap="xs">
            <VendorImage src={preview.url || preview.thumbUrl} fit="contain" mah="70vh" alt={preview.name || ''} />
            {(preview.caption || preview.aiCaption) && <Text size="sm">{preview.caption || preview.aiCaption}</Text>}
            {preview.aiTags.length > 0 && (
              <Group gap={4}>
                {preview.aiTags.map((tag) => (
                  <Badge key={tag} size="xs" variant="outline" color="neutral" style={{ textTransform: 'none' }}>
                    {tag}
                  </Badge>
                ))}
              </Group>
            )}
            {preview.url && (
              <Anchor
                size="xs"
                component="button"
                type="button"
                onClick={() => {
                  if (preview.url) openVendorFile(preview.url).catch((err) => notifications.show({ color: 'danger', title: t('webMore.vendors.openFailed'), message: errText(err, t) }));
                }}
              >
                {t('webMore.vendors.openFull')}
              </Anchor>
            )}
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}

function PhotoEditModal({
  media,
  offeringOptions,
  onClose,
  onSaved,
}: {
  media: VendorMediaView | null;
  offeringOptions: Array<{ value: string; label: string }>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [caption, setCaption] = useState('');
  const [offeringId, setOfferingId] = useState<string | null>(null);
  useEffect(() => {
    if (!media) return;
    setName(media.name ?? '');
    setCaption(media.caption ?? media.aiCaption ?? '');
    setOfferingId(media.offeringId);
  }, [media]);
  const save = useMutation({
    mutationFn: () => {
      if (!media) throw new Error('no photo');
      const input: { productName?: string | null; caption?: string | null; offeringId?: string | null } = {};
      if (name !== (media.name ?? '')) input.productName = name.trim() || null;
      if (caption !== (media.caption ?? media.aiCaption ?? '')) input.caption = caption.trim() || null;
      if (offeringId !== media.offeringId) input.offeringId = offeringId;
      return VendorMediaApi.update(media.id, input);
    },
    onSuccess: () => {
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webMore.vendors.photoSaved') });
      onSaved();
      onClose();
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) }),
  });
  return (
    <Modal opened={!!media} onClose={onClose} title={t('webMore.vendors.editPhoto')}>
      {media && (
        <Stack gap="xs">
          <VendorImage src={media.thumbUrl || media.url} h={180} fit="contain" alt={media.name || ''} />
          <TextInput
            label={t('webMore.vendors.productName')}
            description={media.aiProductName ? t('webMore.vendors.aiSuggested', { name: media.aiProductName }) : undefined}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <Textarea label={t('webMore.vendors.caption')} autosize minRows={2} value={caption} onChange={(e) => setCaption(e.currentTarget.value)} />
          <Select
            label={t('webMore.vendors.linkToProduct')}
            placeholder={t('webMore.vendors.notLinked')}
            clearable
            data={offeringOptions}
            value={offeringId}
            onChange={setOfferingId}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t('app.cancel')}
            </Button>
            <Button loading={save.isPending} onClick={() => save.mutate()}>
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
