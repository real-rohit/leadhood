'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  FileInput,
  Group,
  Menu,
  Modal,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { IconDots, IconPencil, IconTrash, IconArrowsExchange, IconWand } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { usePermissions } from '@/hooks/usePermissions';
import {
  AiPhotoGenerateModal,
  AiPhotosOffNote,
  GenerationRunsPanel,
  useCanGeneratePhotos,
} from './AiPhotoStudio';
import { Permission } from '@/utils/permissions';
import Link from 'next/link';
import api from '@/utils/api';
import {
  PRIMARY_MEDIA_KIND,
  PRODUCT_MEDIA_ACCEPT,
  PRODUCT_MEDIA_SETTINGS_KEY,
  productMediaListKey,
  resolvePublicMediaUrl,
  productUploadProgressLabel,
  uploadProductFiles,
  type ProductMediaEntry,
  type ProductMediaKind,
  type ProductMediaSettings,
  type ProductUploadProgress,
} from '@/utils/product-media';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT } from '@/i18n/app';

const cardStyle = { background: 'var(--tooltip-bg)', border: '1px solid var(--card-border)' };

export function useProductMediaSettings() {
  return useQuery<ProductMediaSettings>({
    queryKey: PRODUCT_MEDIA_SETTINGS_KEY,
    queryFn: () => api.get<ProductMediaSettings>('/media/settings'),
    staleTime: 60_000,
  });
}

export function useProductMediaList(productId: string) {
  return useQuery<{ items: ProductMediaEntry[] }>({
    queryKey: productMediaListKey(productId),
    queryFn: () => api.get<{ items: ProductMediaEntry[] }>(`/media/product/${productId}`),
    enabled: !!productId,
  });
}

function useRefreshMedia(productId: string) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: productMediaListKey(productId) });
    queryClient.invalidateQueries({ queryKey: ['product', productId] });
    queryClient.invalidateQueries({ queryKey: ['products'] });
  };
}

/**
 * "Move to …" menu items for one stored photo. Moving into or out of the product photos changes the
 * cover / photo search, which the backend re-embeds on its own.
 */
export function MoveMediaMenuItems({
  productId,
  media,
  kinds,
}: {
  productId: string;
  media: { id: string | null; kind: string };
  kinds: ProductMediaKind[];
}) {
  const { t } = useT();
  const refresh = useRefreshMedia(productId);
  const move = useMutation({
    mutationFn: (kind: string) => api.patch(`/media/${media.id}`, { kind }),
    onSuccess: refresh,
    onError: (err: Error) => notifications.show({ title: t('webMore.productParts.couldNotMovePhoto'), message: err.message, color: 'red' }),
  });
  const targets = [
    { key: PRIMARY_MEDIA_KIND, label: t('webMore.productParts.productPhotos') },
    ...kinds.map((k) => ({ key: k.key, label: k.label })),
  ].filter((x) => x.key !== media.kind);
  if (!media.id || targets.length === 0) return null;
  return (
    <>
      <Menu.Label>{t('webMore.productParts.moveTo')}</Menu.Label>
      {targets.map((x) => (
        <Menu.Item key={x.key} leftSection={<IconArrowsExchange size={14} />} onClick={() => move.mutate(x.key)} disabled={move.isPending}>
          {x.label}
        </Menu.Item>
      ))}
    </>
  );
}

function EditPhotoModal({
  productId,
  media,
  kind,
  onClose,
}: {
  productId: string;
  media: ProductMediaEntry;
  kind: ProductMediaKind;
  onClose: () => void;
}) {
  const { t } = useT();
  const refresh = useRefreshMedia(productId);
  const [tags, setTags] = useState<string[]>(media.tags);
  const [caption, setCaption] = useState(media.caption || '');
  const save = useMutation({
    mutationFn: () => api.patch(`/media/${media.id}`, { tags, caption }),
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: (err: Error) => notifications.show({ title: t('webMore.productParts.couldNotSavePhoto'), message: err.message, color: 'red' }),
  });
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  return (
    <Modal opened onClose={onClose} title={t('webMore.productParts.editKindPhoto', { type: kind.label.toLowerCase() })} centered>
      {photoViewer}
      <Stack gap="sm">
        <ZoomableImage src={resolvePublicMediaUrl(media.url)} radius="md" mah={220} fit="contain" onZoom={() => openPhoto([media.url])} />
        <TagsInput
          label={t('webMore.productParts.scenes')}
          description={t('webMore.productParts.scenesHelp')}
          data={kind.scenes}
          value={tags}
          onChange={setTags}
          clearable
          comboboxProps={{ withinPortal: true }}
        />
        <TextInput label={t('webMore.productParts.caption')} placeholder={t('webMore.productParts.captionPh')} value={caption} onChange={(e) => setCaption(e.currentTarget.value)} maxLength={300} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>{t('app.save')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function KindSection({
  productId,
  kind,
  kinds,
  items,
  editable,
}: {
  productId: string;
  kind: ProductMediaKind;
  kinds: ProductMediaKind[];
  items: ProductMediaEntry[];
  editable: boolean;
}) {
  const { t } = useT();
  const refresh = useRefreshMedia(productId);
  const [scenes, setScenes] = useState<string[]>([]);
  const [progress, setProgress] = useState<ProductUploadProgress | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [editing, setEditing] = useState<ProductMediaEntry | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const upload = async (files: File[] | null) => {
    if (!files?.length) return;
    setErrors([]);
    try {
      const { failed } = await uploadProductFiles(productId, files, setProgress, {
        kind: kind.key,
        tags: scenes,
      });
      setErrors(failed);
    } finally {
      setProgress(null);
      refresh();
    }
  };

  const remove = async (m: ProductMediaEntry) => {
    if (!(await askConfirm(t('webMore.productParts.deletePhotoConfirm'), { danger: true }))) return;
    setBusyId(m.id);
    try {
      await api.post('/media/remove', { productId, url: m.url });
      refresh();
    } catch (err: any) {
      notifications.show({ title: t('webMore.productParts.couldNotDeletePhoto'), message: err?.message || String(err), color: 'red' });
    } finally {
      setBusyId(null);
    }
  };

  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  return (
    <Card padding="lg" radius="md" style={cardStyle}>
      {photoViewer}
      <Stack gap="md">
        <Group justify="space-between" align="flex-start">
          <div>
            <Group gap="xs">
              <Text fw={700}>{kind.label}</Text>
              <Badge size="sm" variant="light" color={items.length ? 'indigo' : 'gray'}>{items.length}</Badge>
              {!kind.aiCanSend && (
                <Tooltip label={t('webMore.productParts.turnedOffInAi')}>
                  <Badge size="sm" variant="light" color="gray">{t('webMore.productParts.aiDoesNotSend')}</Badge>
                </Tooltip>
              )}
            </Group>
            {kind.description && <Text size="xs" c="dimmed" mt={2}>{kind.description}</Text>}
          </div>
        </Group>

        {editable && (
          <Group align="flex-end" gap="sm" wrap="wrap">
            <TagsInput
              label={t('webMore.productParts.scene')}
              placeholder={
                kind.scenes.length
                  ? t('webMore.productParts.egList', { list: kind.scenes.slice(0, 2).join(', ') })
                  : t('app.optional')
              }
              data={kind.scenes}
              value={scenes}
              onChange={setScenes}
              clearable
              comboboxProps={{ withinPortal: true }}
              style={{ minWidth: 220, flex: 1 }}
            />
            <FileInput
              placeholder={t('webMore.productParts.uploadKind', { type: kind.label.toLowerCase() })}
              accept={PRODUCT_MEDIA_ACCEPT}
              multiple
              value={[]}
              onChange={upload}
              disabled={!!progress}
              style={{ width: 240 }}
            />
          </Group>
        )}

        {progress && (
          <Stack gap={4}>
            <Text size="xs">{productUploadProgressLabel(progress)}</Text>
            <Progress value={progress.percent} size="sm" color="indigo" animated />
          </Stack>
        )}
        {errors.length > 0 && (
          <Alert color="red" variant="light" withCloseButton onClose={() => setErrors([])} title={t('webMore.products.someFilesNotUploaded')}>
            <Stack gap={2}>{errors.map((e) => <Text key={e} size="xs">{e}</Text>)}</Stack>
          </Alert>
        )}

        {items.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webMore.productParts.noKindYet', { type: kind.label.toLowerCase() })}</Text>
        ) : (
          <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="md">
            {items.map((m) => (
              <Paper key={m.id || m.url} shadow="xs" p="xs" style={{ background: 'var(--subcard-bg)', position: 'relative', opacity: busyId === m.id ? 0.5 : 1 }}>
                {m.mediaType === 'video' ? (
                  <video src={resolvePublicMediaUrl(m.url)} controls playsInline preload="metadata" style={{ width: '100%', height: 120, objectFit: 'cover', borderRadius: 8 }} />
                ) : (
                  <ZoomableImage
                    src={resolvePublicMediaUrl(m.url)}
                    h={120}
                    radius="md"
                    onZoom={() => {
                      const photos = items.filter((x) => x.mediaType !== 'video');
                      openPhoto(photos.map((x) => x.url), photos.indexOf(m));
                    }}
                  />
                )}
                {editable && m.id && (
                  <Menu position="bottom-end" withinPortal>
                    <Menu.Target>
                      <ActionIcon size="sm" variant="filled" color="dark" aria-label={t('webMore.productParts.photoActions')} style={{ position: 'absolute', top: 10, right: 10 }}>
                        <IconDots size={14} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setEditing(m)}>{t('webMore.productParts.editSceneCaption')}</Menu.Item>
                      <MoveMediaMenuItems productId={productId} media={m} kinds={kinds} />
                      <Menu.Divider />
                      <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => remove(m)}>{t('app.delete')}</Menu.Item>
                    </Menu.Dropdown>
                  </Menu>
                )}
                {(m.tags.length > 0 || m.caption) && (
                  <Stack gap={2} mt={6}>
                    {m.tags.length > 0 && (
                      <Group gap={4}>{m.tags.map((tag) => <Badge key={tag} size="xs" variant="outline">{tag}</Badge>)}</Group>
                    )}
                    {m.caption && <Text size="xs" c="dimmed" lineClamp={2}>{m.caption}</Text>}
                  </Stack>
                )}
              </Paper>
            ))}
          </SimpleGrid>
        )}
      </Stack>
      {editing && <EditPhotoModal productId={productId} media={editing} kind={kind} onClose={() => setEditing(null)} />}
    </Card>
  );
}

/** Sections for the org's own photo types (application, on model…) under the product photos. */
export function ProductTypedPhotos({
  productId,
  editable,
  canManage,
}: {
  productId: string;
  /** CRM product and the user may manage products. */
  editable: boolean;
  /** User may manage products (shows the setup hint). */
  canManage: boolean;
}) {
  const { t } = useT();
  const { data: settings } = useProductMediaSettings();
  const { data: list } = useProductMediaList(productId);
  if (!settings) return null;
  if (settings.kinds.length === 0) {
    return canManage ? (
      <Alert variant="light" color="indigo">
        {t('webMore.productParts.wantInUsePhotos')}{' '}
        <Anchor component={Link} href="/dashboard/ai-orchestration?tab=product-photos">AI Orchestration → Product photos</Anchor>.
      </Alert>
    ) : null;
  }
  const items = list?.items || [];
  const hasCover = items.some((m) => m.kind === PRIMARY_MEDIA_KIND && m.mediaType === 'image');
  return (
    <Stack gap="md">
      {editable && <GenerateBar productId={productId} hasCover={hasCover} />}
      <GenerationRunsPanel productId={productId} limit={5} />
      {settings.kinds.map((kind) => (
        <KindSection
          key={kind.key}
          productId={productId}
          kind={kind}
          kinds={settings.kinds}
          items={items.filter((m) => m.kind === kind.key)}
          editable={editable}
        />
      ))}
    </Stack>
  );
}

/** "Make photos with AI" for this product: several photo types and scenes in one go. */
function GenerateBar({ productId, hasCover }: { productId: string; hasCover: boolean }) {
  const { t } = useT();
  const { data: settings } = useProductMediaSettings();
  const isOwnerOrAdmin = usePermissions().hasPermission(Permission.MANAGE_SETTINGS);
  const canGenerate = useCanGeneratePhotos();
  const [open, setOpen] = useState(false);
  if (!isOwnerOrAdmin) return null;
  if (!settings?.aiGenerationEnabled) return <AiPhotosOffNote />;
  if (!canGenerate) return null;
  return (
    <Group justify="flex-end">
      <Tooltip label={hasCover ? t('webMore.productParts.pickTypesBg') : t('webMore.productParts.addCoverFirst')}>
        <Button variant="light" color="grape" leftSection={<IconWand size={16} />} disabled={!hasCover} onClick={() => setOpen(true)}>
          {t('webMore.productParts.makePhotosWithAi')}
        </Button>
      </Tooltip>
      {open && <AiPhotoGenerateModal productIds={[productId]} onClose={() => setOpen(false)} />}
    </Group>
  );
}
