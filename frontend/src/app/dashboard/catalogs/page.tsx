'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  TextInput,
  Textarea,
  Table,
  Badge,
  Card,
  Modal,
  Box,
  Loader,
  Switch,
  Select,
  ActionIcon,
  Tooltip,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useRouter } from 'next/navigation';
import { notifications } from '@mantine/notifications';
import { IconBooks, IconCopy, IconEye, IconPlus, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { catalogShareUrl } from '@/components/catalogs/catalog-theme';
import { useT } from '@/i18n/app';

type CatalogRow = {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isPublic: boolean;
  isActive: boolean;
  productCount: number;
  settings?: { whatsappTemplate?: string };
};

export default function CatalogsPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [createModalOpened, { open: openCreateModal, close: closeCreateModal }] =
    useDisclosure(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const { data: catalogs = [], isLoading } = useQuery<CatalogRow[]>({
    queryKey: ['catalogs'],
    queryFn: () => api.get('/catalogs'),
  });

  const { data: categories = [] } = useQuery<Array<{ id: string; name: string }>>(
    {
      queryKey: ['categories'],
      queryFn: () => api.get('/categories'),
    },
  );

  const createMutation = useMutation({
    mutationFn: (newCatalog: Record<string, unknown>) =>
      api.post<{ id: string }>('/catalogs', newCatalog),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['catalogs'] });
      resetForm();
      closeCreateModal();
      notifications.show({
        color: 'primary',
        title: t('webMore.catalogs.created'),
        message: t('webMore.catalogs.createdMsg'),
      });
      if (created?.id) {
        router.push(`/dashboard/catalogs/${created.id}`);
      }
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: t('webMore.catalogs.createFailed'),
        message: err?.message || t('app.tryAgain'),
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/catalogs/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalogs'] });
      notifications.show({
        color: 'primary',
        title: t('webMore.catalogs.deleted'),
        message: t('webMore.catalogs.deletedMsg'),
      });
    },
  });

  const resetForm = () => {
    setName('');
    setDescription('');
    setIsPublic(true);
    setCategoryId(null);
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name) return;

    createMutation.mutate({
      name,
      description,
      isPublic,
      ...(categoryId ? { categoryId } : {}),
    });
  };

  const handleCopyLink = async (slug: string) => {
    const link = catalogShareUrl(slug);
    try {
      await navigator.clipboard.writeText(link);
      notifications.show({
        color: 'primary',
        title: t('webMore.catalogs.linkCopied'),
        message: link,
      });
    } catch {
      notifications.show({
        color: 'danger',
        title: t('webMore.catalogs.copyFailed'),
        message: link,
      });
    }
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="center">
        <Stack gap={0}>
          <Title order={2}>
            {t('webMore.catalogs.title')}
          </Title>
          <Text size="sm" c="dimmed">
            {t('webMore.catalogs.subtitle')}
          </Text>
        </Stack>
        <Button
          color="primary"
          leftSection={<IconPlus size={16} />}
          onClick={openCreateModal}
        >
          {t('webMore.catalogs.create')}
        </Button>
      </Group>

      <Card
        padding={0}
        radius="md"
        style={{
          background: 'var(--color-bg-card)',
          border: '1px solid var(--color-border-default)',
          overflow: 'hidden',
        }}
      >
        {isLoading ? (
          <Box p="xl" style={{ textAlign: 'center' }}>
            <Loader color="primary" />
          </Box>
        ) : catalogs.length === 0 ? (
          <Box p="xl" style={{ textAlign: 'center' }}>
            <IconBooks size={28} style={{ opacity: 0.45, marginBottom: 8 }} />
            <Text size="sm" c="dimmed">
              {t('webMore.catalogs.empty')}
            </Text>
          </Box>
        ) : (
          <Table.ScrollContainer minWidth={1000}>
          <Table verticalSpacing="md" horizontalSpacing="md">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('webMore.catalogs.catalogue')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('webMore.catalogs.publicLink')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('webMore.catalogs.products')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('app.status')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('webMore.products.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {catalogs.map((catalog) => (
                <tr
                  key={catalog.id}
                  style={{ borderBottom: '1px solid var(--color-border-default)' }}
                >
                  <td>
                        <Text size="sm" fw={600}>
                      {catalog.name}
                    </Text>
                    <Text size="xs" c="dimmed" lineClamp={2} title={catalog.description || undefined}>
                      {catalog.description || t('webMore.catalogs.noDescription')}
                    </Text>
                  </td>
                  <td>
                    <Badge
                      variant="light"
                      color="primary"
                      tt="none"
                      maw={240}
                      title={`/catalog/${catalog.slug}`}
                      style={{ fontFamily: 'monospace' }}
                    >
                      /catalog/{catalog.slug}
                    </Badge>
                  </td>
                  <td>
                    <Text size="sm" fw={600} style={{ whiteSpace: 'nowrap' }}>
                      {t('webMore.catalogs.nItems', { n: catalog.productCount })}
                    </Text>
                  </td>
                  <td>
                    <Stack gap={4} align="flex-start">
                      <Badge
                        color={catalog.isActive ? 'success' : 'danger'}
                        variant="light"
                        style={{ minWidth: 'fit-content', overflow: 'visible' }}
                      >
                        {catalog.isActive ? t('webMore.products.active') : t('webMore.products.inactive')}
                      </Badge>
                      <Badge
                        color={catalog.isPublic ? 'info' : 'neutral'}
                        variant="outline"
                        style={{ minWidth: 'fit-content', overflow: 'visible' }}
                      >
                        {catalog.isPublic ? t('webMore.catalogs.public') : t('webMore.catalogs.private')}
                      </Badge>
                    </Stack>
                  </td>
                  <td>
                    <Group gap="xs" wrap="nowrap">
                      <Button
                        size="xs"
                        variant="light"
                        color="primary"
                        onClick={() =>
                          router.push(`/dashboard/catalogs/${catalog.id}`)
                        }
                      >
                        {t('app.edit')}
                      </Button>
                      <Button
                        size="xs"
                        variant="default"
                        style={{ flexShrink: 0 }}
                        leftSection={<IconEye size={12} />}
                        onClick={() =>
                          window.open(catalogShareUrl(catalog.slug), '_blank')
                        }
                      >
                        {t('webMore.productParts.preview')}
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        color="primary"
                        leftSection={<IconCopy size={12} />}
                        onClick={() => handleCopyLink(catalog.slug)}
                      >
                        {t('webMore.catalogs.copyLink')}
                      </Button>
                      <Tooltip label={t('app.delete')} withinPortal>
                        <ActionIcon
                          size="md"
                          variant="subtle"
                          color="danger"
                          aria-label={t('app.delete')}
                          onClick={async () => {
                            if (await askConfirm(t('webMore.catalogs.deleteConfirm'), { danger: true })) {
                              deleteMutation.mutate(catalog.id);
                            }
                          }}
                        >
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          </Table.ScrollContainer>
        )}
      </Card>

      <Modal
        opened={createModalOpened}
        onClose={closeCreateModal}
        title={t('webMore.catalogs.create')}
        size="md"
        styles={{
          content: {
            background: 'var(--color-bg-tooltip)',
            color: 'var(--color-text-primary)',
            border: '1px solid var(--color-border-default)',
          },
          header: {
            background: 'var(--color-bg-tooltip)',
            color: 'var(--color-text-primary)',
          },
        }}
      >
        <form onSubmit={handleCreateSubmit}>
          <Stack gap="md">
            <TextInput
              label={t('webMore.catalogs.nameLabel')}
              placeholder={t('webMore.catalogs.namePh')}
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              required
            />

            <Textarea
              label={t('webMore.products.description')}
              placeholder={t('webMore.catalogs.descPh')}
              value={description}
              onChange={(e) => setDescription(e.currentTarget.value)}
              rows={3}
            />

            <Select
              label={t('webMore.catalogs.startFromCategory')}
              description={t('webMore.catalogs.startFromCategoryHelp')}
              placeholder={t('webMore.products.chooseCategory')}
              data={categories.map((c) => ({ value: c.id, label: c.name }))}
              value={categoryId}
              onChange={setCategoryId}
              clearable
              searchable
            />

            <Switch
              label={t('webMore.catalogs.publicShareable')}
              checked={isPublic}
              onChange={(e) => setIsPublic(e.currentTarget.checked)}
            />

            <Group justify="flex-end" mt="lg">
              <Button variant="outline" color="neutral" onClick={closeCreateModal}>
                {t('app.cancel')}
              </Button>
              <Button
                type="submit"
                color="primary"
                loading={createMutation.isPending}
              >
                {t('webMore.catalogs.createCustomise')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}
