'use client';

import { useState } from 'react';
import { Badge, Button, Group, Menu, Modal, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { IconChevronDown, IconPencil, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useProductFields } from '@/components/products/ProductDetailsFields';
import { useT, type AppT } from '@/i18n/app';

type Action = 'update' | 'sold' | 'hold' | 'hide' | 'available' | 'delete';

/** Status of a synced EasyStone lot, from its synced data. */
export function easyStoneLotStatus(
  meta: Record<string, any> | null | undefined,
  t: AppT,
): { label: string; color: string } {
  const status = String(meta?.form_status || '').toLowerCase();
  if (status.includes('sold')) return { label: t('webMore.productParts.lotSold'), color: 'danger' };
  if (status.includes('hold')) return { label: t('webMore.productParts.lotOnHold'), color: 'caution' };
  if (meta?.active === 0 || meta?.active === '0' || meta?.active === false) return { label: t('webMore.productParts.lotHidden'), color: 'neutral' };
  return { label: t('webMore.productParts.lotAvailable'), color: 'primary' };
}

/**
 * Edit / sold / hold / hide / delete a synced EasyStone lot from the product page (same EasyStone API
 * as the WhatsApp group bot). The catalog sync brings the change back into the CRM.
 */
export function EasyStoneLotActions({ product }: { product: any }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const fields = useProductFields();
  const { data: categories = [] } = useQuery<Array<{ id: string; name: string }>>({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories'),
  });
  const meta: Record<string, any> = product?.metadata || {};
  const editable = fields.listFor(product?.categoryId).filter((f) => f.easystoneKey);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const status = easyStoneLotStatus(meta, t);

  const run = useMutation({
    mutationFn: (v: { action: Action; changes?: Record<string, string> }) =>
      api.post<{ ok: boolean; message: string }>(`/products/${product.id}/easystone`, v),
    onSuccess: (res, v) => {
      queryClient.invalidateQueries({ queryKey: ['product', product.id] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      notifications.show({
        color: 'primary',
        message:
          v.action === 'delete'
            ? t('webMore.productParts.deletedFromEasyStone')
            : t('webMore.productParts.savedOnEasyStone', { note: res?.message ? ` — ${res.message}` : '' }),
      });
      setEditOpen(false);
      setDeleteOpen(false);
      if (v.action === 'delete') window.location.href = '/dashboard/products';
    },
    onError: (err: any) =>
      notifications.show({
        color: 'danger',
        title: t('webMore.productParts.easyStoneRejected'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
      }),
  });

  const openEdit = () => {
    const v: Record<string, string> = { category_name: String(meta.category_name || '') };
    for (const f of editable) v[f.easystoneKey!] = meta[f.easystoneKey!] != null ? String(meta[f.easystoneKey!]) : '';
    setValues(v);
    setEditOpen(true);
  };

  const saveEdit = () => {
    const changes: Record<string, string> = {};
    for (const [k, v] of Object.entries(values)) {
      if (v.trim() && v.trim() !== String(meta[k] ?? '').trim()) changes[k] = v.trim();
    }
    if (!Object.keys(changes).length) {
      setEditOpen(false);
      return;
    }
    run.mutate({ action: 'update', changes });
  };

  return (
    <Group gap="xs">
      <Badge color={status.color} variant="light" size="lg">
        EasyStone: {status.label}
      </Badge>
      <Button color="primary" leftSection={<IconPencil size={15} />} onClick={openEdit}>
        {t('webMore.productParts.editOnEasyStone')}
      </Button>
      <Menu shadow="md" position="bottom-end">
        <Menu.Target>
          <Button variant="default" rightSection={<IconChevronDown size={14} />} loading={run.isPending}>
            {t('app.status')}
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item onClick={() => run.mutate({ action: 'available' })}>{t('webMore.productParts.lotAvailableShow')}</Menu.Item>
          <Menu.Item onClick={() => run.mutate({ action: 'hold' })}>{t('webMore.productParts.lotOnHold')}</Menu.Item>
          <Menu.Item onClick={() => run.mutate({ action: 'sold' })}>{t('webMore.productParts.lotSold')}</Menu.Item>
          <Menu.Item onClick={() => run.mutate({ action: 'hide' })}>{t('webMore.productParts.lotHide')}</Menu.Item>
          <Menu.Divider />
          <Menu.Item color="danger" leftSection={<IconTrash size={14} />} onClick={() => setDeleteOpen(true)}>
            {t('webMore.productParts.deleteFromEasyStone')}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>

      <Modal opened={editOpen} onClose={() => setEditOpen(false)} title={t('webMore.productParts.editLotTitle')} size="lg">
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            {t('webMore.productParts.editLotHelp')}
          </Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Select
              label={t('webMore.products.category')}
              data={categories.map((c) => c.name)}
              value={values.category_name || null}
              onChange={(v) => setValues((s) => ({ ...s, category_name: v || '' }))}
              searchable
            />
            {editable.map((f) =>
              f.type === 'select' ? (
                <Select
                  key={f.key}
                  label={f.label}
                  data={f.options || []}
                  value={values[f.easystoneKey!] || null}
                  onChange={(v) => setValues((s) => ({ ...s, [f.easystoneKey!]: v || '' }))}
                  searchable
                />
              ) : (
                <TextInput
                  key={f.key}
                  label={f.unit ? `${f.label} (${f.unit})` : f.label}
                  value={values[f.easystoneKey!] || ''}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setValues((s) => ({ ...s, [f.easystoneKey!]: v }));
                  }}
                />
              ),
            )}
          </SimpleGrid>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setEditOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="primary" loading={run.isPending} onClick={saveEdit}>
              {t('webMore.productParts.saveOnEasyStone')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('webMore.productParts.deleteFromEasyStoneQ')} size="sm">
        <Stack gap="sm">
          <Text size="sm">
            {t('webMore.productParts.deleteLotWarn', { name: product?.name })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" loading={run.isPending} onClick={() => run.mutate({ action: 'delete' })}>
              {t('app.delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Group>
  );
}
