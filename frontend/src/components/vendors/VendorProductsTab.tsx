'use client';

import { useState } from 'react';
import { ActionIcon, Badge, Button, Checkbox, Group, Modal, ScrollArea, Stack, Table, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBuildingStore, IconCheck, IconPencil, IconPhoto, IconPlus, IconTrash, IconX } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { VendorsService, type VendorDetail, type VendorOffering, type VendorOfferingStatus } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { OFFERING_STATUS_COLOR, errText, formatRate, offeringStatusLabel, timeAgo, vendorName } from './vendor-format';
import { OfferingModal } from './OfferingModal';
import { CatalogPublishModal, catalogStateLabel } from './CatalogPublishModal';

export function VendorProductsTab({ vendor }: { vendor: VendorDetail }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<VendorOffering | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<VendorOffering | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [publishing, setPublishing] = useState(false);
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['vendors'] });
    qc.invalidateQueries({ queryKey: ['vendor', vendor.id] });
  };
  const onErr = (err: unknown) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) });

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: VendorOfferingStatus }) => VendorsService.updateOffering(id, { status }),
    onSuccess: refresh,
    onError: onErr,
  });
  const remove = useMutation({
    mutationFn: (id: string) => VendorsService.deleteOffering(id),
    onSuccess: () => {
      setDeleting(null);
      refresh();
    },
    onError: onErr,
  });
  const drafts = vendor.offerings.filter((o) => o.status === 'ai_draft');
  const confirmAll = useMutation({
    mutationFn: async () => {
      for (const o of drafts) await VendorsService.updateOffering(o.id, { status: 'confirmed' });
    },
    onSuccess: refresh,
    onError: onErr,
  });

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {t('webMore.vendors.productsHelp')}
        </Text>
        <Group gap={6}>
          {drafts.length > 1 && (
            <Button size="xs" variant="light" color="success" leftSection={<IconCheck size={14} />} loading={confirmAll.isPending} onClick={() => confirmAll.mutate()}>
              {t('webMore.vendors.confirmAllDrafts', { n: drafts.length })}
            </Button>
          )}
          <Button size="xs" variant="light" leftSection={<IconBuildingStore size={14} />} disabled={picked.length === 0} onClick={() => setPublishing(true)}>
            {t('webMore.vendors.catalogAddN', { n: picked.length })}
          </Button>
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setAdding(true)}>
            {t('webMore.vendors.addOffering')}
          </Button>
        </Group>
      </Group>
      {vendor.offerings.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webMore.vendors.noOfferings')}
        </Text>
      ) : (
        <ScrollArea>
          <Table withTableBorder verticalSpacing={6} fz="sm" miw={760}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={32} />
                <Table.Th>{t('webMore.vendors.productVariant')}</Table.Th>
                <Table.Th>{t('webMore.vendors.grade')}</Table.Th>
                <Table.Th>{t('webMore.vendors.sizesThickness')}</Table.Th>
                <Table.Th>{t('webMore.vendors.quantity')}</Table.Th>
                <Table.Th>{t('webMore.vendors.theirRate')}</Table.Th>
                <Table.Th>{t('app.status')}</Table.Th>
                <Table.Th w={130} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {vendor.offerings.map((o) => (
                <Table.Tr key={o.id} style={{ opacity: o.status === 'rejected' ? 0.55 : 1 }}>
                  <Table.Td>
                    <Checkbox size="xs" disabled={o.status === 'rejected'} checked={picked.includes(o.id)} onChange={() => togglePick(o.id)} aria-label={t('webMore.vendors.catalogSelect', { name: o.rawName })} />
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm" fw={500}>
                      {o.rawName}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {[
                        o.categoryLabel,
                        o.varietyKey ? t('webMore.vendors.catalogKey', { key: o.varietyKey }) : null,
                        o.photoCount ? t('webMore.vendors.photosN', { n: o.photoCount }) : null,
                        o.evidence?.length ? t('webMore.vendors.evidenceN', { n: o.evidence.length }) : null,
                        o.notes,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </Table.Td>
                  <Table.Td>{o.grade || '—'}</Table.Td>
                  <Table.Td>{[o.sizes, o.thickness].filter(Boolean).join(' · ') || '—'}</Table.Td>
                  <Table.Td>{o.quantity || '—'}</Table.Td>
                  <Table.Td>
                    <Text size="sm">{formatRate(o) || '—'}</Text>
                    {o.quotedAt && (
                      <Text size="xs" c="dimmed">
                        {t('webMore.vendors.rateAge', { when: timeAgo(o.quotedAt, t) })}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Badge size="xs" variant="light" color={OFFERING_STATUS_COLOR[o.status]}>
                      {offeringStatusLabel(o.status, t)}
                    </Badge>
                    {o.catalogState && ['published', 'price_changed'].includes(o.catalogState) && (
                      <Badge size="xs" variant="light" ml={4} color={o.catalogState === 'published' ? 'success' : 'warning'}>
                        {catalogStateLabel(o.catalogState, t)}
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={2} wrap="nowrap">
                      {o.status !== 'confirmed' && (
                        <Tooltip label={t('webMore.vendors.confirm')}>
                          <ActionIcon size="sm" variant="light" color="success" onClick={() => setStatus.mutate({ id: o.id, status: 'confirmed' })} aria-label={t('webMore.vendors.confirm')}>
                            <IconCheck size={14} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                      {o.status !== 'rejected' && (
                        <Tooltip label={t('webMore.vendors.rejectHint')}>
                          <ActionIcon size="sm" variant="light" color="neutral" onClick={() => setStatus.mutate({ id: o.id, status: 'rejected' })} aria-label={t('webMore.vendors.reject')}>
                            <IconX size={14} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                      <Tooltip label={t('webMore.vendors.edit')}>
                        <ActionIcon size="sm" variant="subtle" onClick={() => setEditing(o)} aria-label={t('webMore.vendors.edit')}>
                          <IconPencil size={14} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label={t('app.delete')}>
                        <ActionIcon size="sm" variant="subtle" color="danger" onClick={() => setDeleting(o)} aria-label={t('app.delete')}>
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}
      {vendor.photoCount > 0 && (
        <Group gap={4}>
          <IconPhoto size={14} style={{ color: 'var(--color-text-secondary)' }} />
          <Text size="xs" c="dimmed">
            {t('webMore.vendors.linkPhotosHint')}
          </Text>
        </Group>
      )}

      <OfferingModal
        vendorId={vendor.id}
        vendorLabel={vendorName(vendor, t)}
        offering={editing}
        opened={adding || !!editing}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
      />
      <CatalogPublishModal
        opened={publishing}
        onClose={() => {
          setPublishing(false);
          setPicked([]);
        }}
        offeringIds={picked}
      />
      <Modal opened={!!deleting} onClose={() => setDeleting(null)} title={t('webMore.vendors.deleteOfferingQ')} size="sm">
        <Stack gap="sm">
          <Text size="sm">{t('webMore.vendors.deleteOfferingWarn', { name: deleting?.rawName ?? '' })}</Text>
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
    </Stack>
  );
}
