'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { ProductTaxFields, taxPayload } from '@/components/products/ProductTaxFields';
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
  SimpleGrid,
  Box,
  Loader,
  Modal,
  Select,
  TagsInput,
  Alert,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

const PLACEHOLDER_DESCRIPTION = 'synced from external catalog';
const isPlaceholder = (d?: string | null) => !d || d.trim().toLowerCase() === PLACEHOLDER_DESCRIPTION;

export default function CategoriesPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form States
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [aliases, setAliases] = useState<string[]>([]);
  const [tax, setTax] = useState<{ hsnCode: string; taxRatePct: number | '' }>({ hsnCode: '', taxRatePct: '' });
  const [mergeSource, setMergeSource] = useState<any | null>(null);
  const [mergeTarget, setMergeTarget] = useState<string | null>(null);

  // Fetch Categories
  const { data: categories = [], isLoading } = useQuery<any[]>({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories'),
  });

  // Create Mutation
  const createMutation = useMutation({
    mutationFn: (newCat: any) => api.post('/categories', newCat),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      resetForm();
    },
    onError: (err: any) => {
      alert(t('webMore.categories.createFailed', { reason: err.message }));
    },
  });

  // Update Mutation
  const updateMutation = useMutation({
    mutationFn: (updated: any) => api.put(`/categories/${editingId}`, updated),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      resetForm();
    },
    onError: (err: any) => {
      alert(t('webMore.categories.updateFailed', { reason: err.message }));
    },
  });

  // product-discovery #7: duplicates, merge, AI definitions
  const { data: suggestions = [] } = useQuery<any[]>({
    queryKey: ['category-merge-suggestions'],
    queryFn: () => api.get('/categories/merge-suggestions'),
  });

  const showError = (err: any) =>
    notifications.show({ color: 'danger', message: err?.response?.data?.message || err?.message || t('app.tryAgain') });

  const mergeMutation = useMutation({
    mutationFn: (v: { sourceId: string; targetId: string }) =>
      api.post<any>(`/categories/${v.sourceId}/merge`, { targetId: v.targetId }),
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      queryClient.invalidateQueries({ queryKey: ['category-merge-suggestions'] });
      setMergeSource(null);
      setMergeTarget(null);
      notifications.show({
        color: 'primary',
        message: t('webMore.categories.mergedToast', {
          n: res?.movedProducts ?? 0,
          name: res?.target?.name ?? t('webMore.categories.theCategory'),
        }),
      });
    },
    onError: showError,
  });

  const describeMutation = useMutation({
    mutationFn: (id: string) => api.post<any>(`/categories/${id}/describe`, {}),
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      if (editingId && res?.id === editingId) setDescription(res.description || '');
      notifications.show({ color: 'primary', message: t('webMore.categories.definitionWritten') });
    },
    onError: showError,
  });

  // Delete Mutation
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/categories/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
    },
    onError: (err: any) => {
      alert(t('webMore.categories.deleteFailed', { reason: err.message }));
    },
  });

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setAliases([]);
    setTax({ hsnCode: '', taxRatePct: '' });
  };

  const handleEditClick = (cat: any) => {
    setEditingId(cat.id);
    setName(cat.name);
    setDescription(isPlaceholder(cat.description) ? '' : cat.description || '');
    setAliases(cat.aliases || []);
    setTax({
      hsnCode: cat.hsnCode || '',
      taxRatePct: cat.taxRatePct === null || cat.taxRatePct === undefined ? '' : Number(cat.taxRatePct),
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name) return;

    if (editingId) {
      updateMutation.mutate({ name, description, aliases, ...taxPayload(tax.hsnCode, tax.taxRatePct) });
    } else {
      createMutation.mutate({ name, description, ...taxPayload(tax.hsnCode, tax.taxRatePct) });
    }
  };

  return (
    <Stack gap="lg">
      <Stack gap={0}>
        <Title order={2}>
          {t('webMore.categories.title')}
        </Title>
        <Text size="sm" c="dimmed">
          {t('webMore.categories.subtitle')}
        </Text>
      </Stack>

      {suggestions.length > 0 && (
        <Alert color="caution" variant="light" title={t('webMore.categories.duplicatesTitle')}>
          <Stack gap="xs">
            {suggestions.map((sg: any) => (
              <Group key={sg.sourceId} justify="space-between">
                <Text size="sm">
                  {t('webMore.categories.pairAnd', { a: sg.sourceName, b: sg.targetName })}
                </Text>
                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="light"
                    loading={mergeMutation.isPending}
                    onClick={() => mergeMutation.mutate({ sourceId: sg.sourceId, targetId: sg.targetId })}
                  >
                    {t('webMore.categories.keepName', { name: sg.targetName })}
                  </Button>
                  <Button
                    size="xs"
                    variant="subtle"
                    loading={mergeMutation.isPending}
                    onClick={() => mergeMutation.mutate({ sourceId: sg.targetId, targetId: sg.sourceId })}
                  >
                    {t('webMore.categories.keepName', { name: sg.sourceName })}
                  </Button>
                </Group>
              </Group>
            ))}
            <Text size="xs" c="dimmed">
              {t('webMore.categories.mergeHelp')}
            </Text>
          </Stack>
        </Alert>
      )}

      <Modal
        opened={!!mergeSource}
        onClose={() => setMergeSource(null)}
        title={mergeSource ? t('webMore.categories.mergeInto', { name: mergeSource.name }) : ''}
      >
        <Stack>
          <Select
            label={t('webMore.categories.keepThis')}
            data={categories
              .filter((c: any) => c.id !== mergeSource?.id)
              .map((c: any) => ({ value: c.id, label: `${c.name} (${c.productCount})` }))}
            value={mergeTarget}
            onChange={setMergeTarget}
          />
          <Text size="xs" c="dimmed">
            {t('webMore.categories.mergeMoveNote', { n: mergeSource?.productCount ?? 0, name: mergeSource?.name })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setMergeSource(null)}>{t('app.cancel')}</Button>
            <Button
              disabled={!mergeTarget}
              loading={mergeMutation.isPending}
              onClick={() => mergeSource && mergeTarget && mergeMutation.mutate({ sourceId: mergeSource.id, targetId: mergeTarget })}
            >
              {t('webMore.categories.merge')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <SimpleGrid cols={{ base: 1, md: 3 }} spacing="lg">
        {/* Categories Table List */}
        <Box style={{ gridColumn: 'span 2' }}>
          <Card padding="md" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
            {isLoading ? (
              <Box p="xl" style={{ textAlign: 'center' }}><Loader color="primary" /></Box>
            ) : categories.length === 0 ? (
              <Box p="xl" style={{ textAlign: 'center' }}>
                <Text size="sm" c="dimmed">{t('webMore.categories.empty')}</Text>
              </Box>
            ) : (
              <Table verticalSpacing="md" horizontalSpacing="md">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                    <th style={{ color: 'var(--color-text-secondary)' }}>{t('webMore.categories.colName')}</th>
                    <th style={{ color: 'var(--color-text-secondary)' }}>{t('webMore.categories.colSlug')}</th>
                    <th style={{ color: 'var(--color-text-secondary)' }}>{t('webMore.categories.colProducts')}</th>
                    <th style={{ color: 'var(--color-text-secondary)' }}>{t('webMore.categories.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((cat: any) => (
                    <tr key={cat.id} style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                      <td>
                        <Text size="sm" fw={600}>{cat.name}</Text>
                        <Text size="xs" c="dimmed">
                          {isPlaceholder(cat.description) ? t('webMore.categories.noDefinition') : cat.description}
                        </Text>
                        {(cat.hsnCode || cat.taxRatePct !== null && cat.taxRatePct !== undefined) && (
                          <Text size="xs" c="dimmed">
                            {t('webMore.products.taxLine', {
                              hsn: cat.hsnCode || '—',
                              gst: cat.taxRatePct !== null && cat.taxRatePct !== undefined ? `${Number(cat.taxRatePct)}%` : t('webMore.products.gstAuto'),
                            })}
                          </Text>
                        )}
                        {(cat.aliases || []).length > 0 && (
                          <Group gap={4} mt={4}>
                            <Text size="xs" c="dimmed">{t('webMore.categories.alsoCalledColon')}</Text>
                            {(cat.aliases || []).map((a: string) => (
                              <Badge key={a} size="xs" variant="outline" color="neutral" tt="none">{a}</Badge>
                            ))}
                          </Group>
                        )}
                      </td>
                      <td>
                        <Text size="xs" style={{ fontFamily: 'monospace' }}>{cat.slug}</Text>
                      </td>
                      <td>
                        <Badge color="primary" size="md">
                          {t('webMore.categories.productCount', { n: cat.productCount })}
                        </Badge>
                      </td>
                      <td>
                        <Group gap="xs">
                          <Button size="xs" variant="light" color="primary" onClick={() => handleEditClick(cat)}>
                            {t('app.edit')}
                          </Button>
                          <Button size="xs" variant="subtle" onClick={() => { setMergeSource(cat); setMergeTarget(null); }}>
                            {t('webMore.categories.merge')}
                          </Button>
                          <Button size="xs" variant="outline" color="danger" onClick={async () => { if(await askConfirm(t('webMore.categories.deleteConfirm'), { danger: true })) deleteMutation.mutate(cat.id); }}>
                            {t('app.delete')}
                          </Button>
                        </Group>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </Box>

        {/* Add/Edit Category Form */}
        <Box>
          <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-tooltip)', border: '1px solid var(--color-border-default)', position: 'sticky', top: '24px' }}>
            <Title order={4} style={{ marginBottom: '16px' }}>
              {editingId ? t('webMore.categories.editTitle') : t('webMore.categories.createTitle')}
            </Title>

            <form onSubmit={handleSubmit}>
              <Stack gap="md">
                <TextInput
                  label={t('webMore.categories.colName')}
                  placeholder={t('webMore.categories.namePlaceholder')}
                  value={name}
                  onChange={(e) => setName(e.currentTarget.value)}
                  required
                />

                <Textarea
                  label={t('webMore.categories.definition')}
                  description={t('webMore.categories.definitionHelp')}
                  placeholder={t('webMore.categories.definitionPlaceholder')}
                  value={description}
                  onChange={(e) => setDescription(e.currentTarget.value)}
                  rows={4}
                />
                {editingId && (
                  <Button
                    size="xs"
                    variant="light"
                    loading={describeMutation.isPending}
                    onClick={() => describeMutation.mutate(editingId)}
                    style={{ alignSelf: 'flex-start' }}
                  >
                    {t('webMore.categories.writeWithAi')}
                  </Button>
                )}
                {editingId && (
                  <TagsInput
                    label={t('webMore.categories.alsoCalled')}
                    description={t('webMore.categories.alsoCalledHelp')}
                    value={aliases}
                    onChange={setAliases}
                    splitChars={[',']}
                  />
                )}

                <ProductTaxFields hsnCode={tax.hsnCode} taxRatePct={tax.taxRatePct} onChange={setTax} forCategory />

                <Group mt="md">
                  <Button type="submit" color="primary" style={{ flex: 1 }} loading={createMutation.isPending || updateMutation.isPending}>
                    {editingId ? t('webMore.categories.saveChanges') : t('webMore.categories.createTitle')}
                  </Button>
                  {editingId && (
                    <Button variant="outline" color="neutral" onClick={resetForm}>
                      {t('app.cancel')}
                    </Button>
                  )}
                </Group>
              </Stack>
            </form>
          </Card>
        </Box>
      </SimpleGrid>
    </Stack>
  );
}
