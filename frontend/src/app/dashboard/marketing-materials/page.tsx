'use client';

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Card,
  FileInput,
  Group,
  Modal,
  Progress,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import {
  IconEdit,
  IconPhotoVideo,
  IconPlayerPlayFilled,
  IconPlus,
  IconSearch,
  IconSend,
  IconTrash,
  IconUpload,
} from '@tabler/icons-react';
import {
  MarketingMaterial,
  MarketingMaterialsService,
} from '@/services/marketing-materials.service';
import { compressImageFile } from '@/utils/file';
import {
  PRODUCT_MEDIA_ACCEPT,
  productFileError,
  productFileKind,
  resolvePublicMediaUrl,
} from '@/utils/product-media';
import { MediaLightbox } from '@/components/media/MediaLightbox';
import { useT, type AppT } from '@/i18n/app';

const QUERY_KEY = ['marketing-materials'];

type FormValues = {
  name: string;
  description: string;
  tags: string[];
  isActive: boolean;
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

function sentLabel(m: MarketingMaterial, t: AppT): string {
  if (!m.sendCount) return t('webMore.materials.notSentYet');
  return t('webMore.materials.sentNTimes', { n: m.sendCount });
}

export default function MarketingMaterialsPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<MarketingMaterial | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<MarketingMaterial | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const { data: materials = [], isLoading } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => MarketingMaterialsService.list(),
  });

  const form = useForm<FormValues>({
    initialValues: { name: '', description: '', tags: [], isActive: true },
    validate: { name: (v) => (v.trim() ? null : t('webMore.materials.nameRequired')) },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return materials;
    return materials.filter((m) =>
      [m.name, m.description, ...(m.tags || [])].join(' ').toLowerCase().includes(q),
    );
  }, [materials, search]);

  const activeCount = materials.filter((m) => m.isActive).length;
  const invalidate = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const showError = (error: any, fallback: string) =>
    notifications.show({ title: t('app.failed'), message: error?.message || fallback, color: 'red' });

  const openCreate = () => {
    setEditing(null);
    setFile(null);
    form.setValues({ name: '', description: '', tags: [], isActive: true });
    form.resetDirty();
    setFormOpen(true);
  };

  const openEdit = (m: MarketingMaterial) => {
    setEditing(m);
    setFile(null);
    form.setValues({
      name: m.name,
      description: m.description || '',
      tags: m.tags || [],
      isActive: m.isActive,
    });
    setFormOpen(true);
  };

  const closeForm = () => {
    if (progress !== null) return;
    setFormOpen(false);
  };

  const saveMutation = useMutation({
    mutationFn: async (values: FormValues) => {
      const payload = {
        name: values.name.trim(),
        description: values.description.trim(),
        tags: values.tags,
        isActive: values.isActive,
      };
      if (editing) return MarketingMaterialsService.update(editing.id, payload);
      if (!file) throw new Error(t('webMore.materials.chooseFile'));
      const invalid = productFileError(file);
      if (invalid) throw new Error(invalid);
      const kind = productFileKind(file);
      const upload = kind === 'image' ? await compressImageFile(file) : file;
      setProgress(0);
      return MarketingMaterialsService.create(
        {
          ...payload,
          fileName: upload.name,
          mimeType: upload.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
          fileData: await readFileAsDataUrl(upload),
        },
        setProgress,
      );
    },
    onSuccess: () => {
      invalidate();
      notifications.show({
        title: t('app.saved'),
        message: editing ? t('webMore.materials.updated') : t('webMore.materials.added'),
        color: 'green',
      });
      setFormOpen(false);
    },
    onError: (error: any) => showError(error, t('app.notSaved')),
    onSettled: () => setProgress(null),
  });

  const toggleMutation = useMutation({
    mutationFn: (m: MarketingMaterial) =>
      MarketingMaterialsService.update(m.id, { isActive: !m.isActive }),
    onSuccess: invalidate,
    onError: (error: any) => showError(error, t('webMore.materials.updateFailed')),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => MarketingMaterialsService.remove(id),
    onSuccess: () => {
      invalidate();
      setDeleting(null);
      notifications.show({ title: t('webMore.productParts.deleted'), message: t('webMore.materials.removed'), color: 'green' });
    },
    onError: (error: any) => showError(error, t('webMore.productParts.couldNotDelete')),
  });

  const lightboxItems = filtered.map((m) => ({
    url: resolvePublicMediaUrl(m.url) || m.url,
    type: m.mediaType,
    storageKey: m.storageKey,
    fileName: m.fileName || m.name,
    caption: m.name,
  }));

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <div style={{ flex: '1 1 320px' }}>
          <Title order={2} mb={4}>{t('webMore.materials.title')}</Title>
          <Text c="dimmed" size="sm" maw={680}>
            {t('webMore.materials.subtitle')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={openCreate}>
          {t('webMore.materials.add')}
        </Button>
      </Group>

      {materials.length > 0 && (
        <Group justify="space-between" wrap="wrap" gap="sm">
          <TextInput
            placeholder={t('webMore.materials.searchPh')}
            leftSection={<IconSearch size={16} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            style={{ flex: '1 1 260px', maxWidth: 420 }}
          />
          <Text size="sm" c="dimmed">
            {t('webMore.materials.activeForAi', { n: activeCount, total: materials.length })}
          </Text>
        </Group>
      )}

      {isLoading ? (
        <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 4 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={280} radius="md" />
          ))}
        </SimpleGrid>
      ) : materials.length === 0 ? (
        <Card withBorder radius="md" p="xl">
          <Stack align="center" gap="xs" py="lg">
            <IconPhotoVideo size={40} stroke={1.3} color="var(--mantine-color-dimmed)" />
            <Text fw={600}>{t('webMore.materials.emptyTitle')}</Text>
            <Text c="dimmed" size="sm" ta="center" maw={420}>
              {t('webMore.materials.emptyHelp')}
            </Text>
            <Button mt="sm" leftSection={<IconUpload size={16} />} onClick={openCreate}>
              {t('webMore.materials.uploadFirst')}
            </Button>
          </Stack>
        </Card>
      ) : filtered.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">{t('webMore.materials.noMatch', { q: search })}</Text>
      ) : (
        <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 4 }}>
          {filtered.map((m, idx) => {
            const src = resolvePublicMediaUrl(m.url);
            return (
              <Card key={m.id} withBorder radius="md" padding={0} style={{ opacity: m.isActive ? 1 : 0.6 }}>
                <Box
                  onClick={() => setLightboxIndex(idx)}
                  style={{
                    position: 'relative',
                    aspectRatio: '4 / 3',
                    background: 'var(--mantine-color-default-hover)',
                    cursor: 'zoom-in',
                    overflow: 'hidden',
                  }}
                >
                  {m.mediaType === 'video' ? (
                    <>
                      <video
                        src={src ? `${src}#t=0.5` : undefined}
                        muted
                        playsInline
                        preload="metadata"
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                      <Box
                        style={{
                          position: 'absolute',
                          inset: 0,
                          display: 'grid',
                          placeItems: 'center',
                          pointerEvents: 'none',
                        }}
                      >
                        <IconPlayerPlayFilled size={36} color="var(--color-overlay-on-media)" style={{ filter: 'drop-shadow(0 1px 4px var(--color-overlay-scrim))' }} />
                      </Box>
                    </>
                  ) : (
                    <img
                      src={src}
                      alt={m.name}
                      loading="lazy"
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  )}
                  <Badge
                    size="xs"
                    variant="filled"
                    color="dark"
                    style={{ position: 'absolute', top: 8, left: 8 }}
                  >
                    {m.mediaType === 'video' ? t('webMore.whatsapp.hVideo') : t('webMore.media.photo')}
                  </Badge>
                </Box>

                <Stack gap={6} p="sm">
                  <Group justify="space-between" wrap="nowrap" gap="xs">
                    <Text fw={600} lineClamp={1} title={m.name}>{m.name}</Text>
                    <Tooltip label={m.isActive ? t('webMore.materials.aiCanSend') : t('webMore.materials.hiddenFromAi')}>
                      <Switch
                        size="xs"
                        checked={m.isActive}
                        onChange={() => toggleMutation.mutate(m)}
                        aria-label={m.isActive ? t('webMore.materials.hideFromAi') : t('webMore.materials.letAiSend')}
                      />
                    </Tooltip>
                  </Group>
                  <Text size="sm" c="dimmed" lineClamp={2} mih={40}>
                    {m.description || t('webMore.materials.noDesc')}
                  </Text>
                  {m.tags?.length > 0 && (
                    <Group gap={4}>
                      {m.tags.slice(0, 4).map((tag) => (
                        <Badge key={tag} size="xs" variant="light">{tag}</Badge>
                      ))}
                      {m.tags.length > 4 && <Badge size="xs" variant="outline">+{m.tags.length - 4}</Badge>}
                    </Group>
                  )}
                  <Group justify="space-between" mt={4}>
                    <Group gap={4}>
                      <IconSend size={13} color="var(--mantine-color-dimmed)" />
                      <Text size="xs" c="dimmed">{sentLabel(m, t)}</Text>
                    </Group>
                    <Group gap={2}>
                      <ActionIcon variant="subtle" color="gray" onClick={() => openEdit(m)} aria-label={t('app.edit')}>
                        <IconEdit size={16} />
                      </ActionIcon>
                      <ActionIcon variant="subtle" color="red" onClick={() => setDeleting(m)} aria-label={t('app.delete')}>
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Group>
                </Stack>
              </Card>
            );
          })}
        </SimpleGrid>
      )}

      <Modal
        opened={formOpen}
        onClose={closeForm}
        title={editing ? t('webMore.materials.editTitle') : t('webMore.materials.addTitle')}
        size="lg"
        radius="md"
      >
        <form onSubmit={form.onSubmit((values) => saveMutation.mutate(values))}>
          <Stack gap="md">
            {!editing && (
              <FileInput
                label={t('webMore.materials.photoOrVideo')}
                description={t('webMore.materials.sizeLimits')}
                placeholder={t('webMore.materials.chooseAFile')}
                accept={PRODUCT_MEDIA_ACCEPT}
                leftSection={<IconUpload size={16} />}
                value={file}
                onChange={(f) => {
                  setFile(f);
                  if (f && !form.values.name.trim()) {
                    form.setFieldValue('name', f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
                  }
                }}
                error={file ? productFileError(file) : null}
                required
                clearable
              />
            )}
            <TextInput
              label={t('app.name')}
              description={t('webMore.materials.nameHelp')}
              placeholder={t('webMore.materials.namePh')}
              maxLength={255}
              required
              {...form.getInputProps('name')}
            />
            <Textarea
              label={t('webMore.products.description')}
              description={t('webMore.materials.descHelp')}
              placeholder={t('webMore.materials.descPh')}
              autosize
              minRows={3}
              maxLength={2000}
              {...form.getInputProps('description')}
            />
            <TagsInput
              label={t('webMore.materials.tagsOptional')}
              description={t('webMore.materials.tagsHelp')}
              placeholder={t('webMore.materials.tagsPh')}
              maxTags={20}
              clearable
              {...form.getInputProps('tags')}
            />
            <Switch
              label={t('webMore.materials.aiCanSendCustomers')}
              {...form.getInputProps('isActive', { type: 'checkbox' })}
            />
            {progress !== null && (
              <Stack gap={4}>
                <Text size="xs" c="dimmed">{t('webMore.materials.uploading', { n: progress })}</Text>
                <Progress value={progress} animated />
              </Stack>
            )}
            <Group justify="flex-end" mt="sm">
              <Button variant="default" onClick={closeForm} disabled={progress !== null}>
                {t('app.cancel')}
              </Button>
              <Button type="submit" loading={saveMutation.isPending}>
                {editing ? t('webMore.categories.saveChanges') : t('webMore.materials.upload')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      <Modal opened={!!deleting} onClose={() => setDeleting(null)} title={t('webMore.materials.deleteTitle')} radius="md">
        <Stack gap="md">
          <Text size="sm">
            {t('webMore.materials.deleteWarn', { name: deleting?.name })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleting(null)}>{t('app.cancel')}</Button>
            <Button
              color="red"
              loading={deleteMutation.isPending}
              onClick={() => deleting && deleteMutation.mutate(deleting.id)}
            >
              {t('app.delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <MediaLightbox
        items={lightboxItems}
        index={lightboxIndex ?? 0}
        opened={lightboxIndex !== null}
        onClose={() => setLightboxIndex(null)}
        onIndexChange={setLightboxIndex}
      />
    </Stack>
  );
}
