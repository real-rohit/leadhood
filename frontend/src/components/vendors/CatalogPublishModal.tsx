'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Group, Loader, Modal, NumberInput, ScrollArea, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { VendorsService, type VendorCatalogState } from '@/services/vendors.service';
import { useT, type AppT } from '@/i18n/app';
import { errText } from './vendor-format';

const STATE_COLOR: Record<VendorCatalogState, string> = {
  ready: 'info',
  no_rate: 'neutral',
  needs_confirm: 'warning',
  in_catalog: 'neutral',
  published: 'success',
  price_changed: 'warning',
};

export function catalogStateLabel(state: VendorCatalogState, t: AppT): string {
  switch (state) {
    case 'ready':
      return t('webMore.vendors.catalogStateReady');
    case 'no_rate':
      return t('webMore.vendors.catalogStateNoRate');
    case 'needs_confirm':
      return t('webMore.vendors.catalogStateNeedsConfirm');
    case 'in_catalog':
      return t('webMore.vendors.catalogStateInCatalog');
    case 'published':
      return t('webMore.vendors.catalogStatePublished');
    default:
      return t('webMore.vendors.catalogStatePriceChanged');
  }
}

const money = (n: number | null, currency: string) =>
  n === null ? '—' : `${currency === 'INR' ? '₹' : `${currency} `}${n.toLocaleString('en-IN')}`;

/** Pick a margin, see the selling price of each chosen product, then add them to our catalog. */
export function CatalogPublishModal({
  opened,
  onClose,
  offeringIds,
}: {
  opened: boolean;
  onClose: () => void;
  offeringIds: string[];
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['vendors', 'settings'], queryFn: () => VendorsService.settings(), enabled: opened });
  const [pct, setPct] = useState<number | string>('');
  const [fixed, setFixed] = useState<number | string>('');
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (!opened) {
      setSeeded(false);
      return;
    }
    if (!seeded && settings.data) {
      setPct(settings.data.defaultMarginPct || '');
      setFixed(settings.data.defaultMarginFixed || '');
      setSeeded(true);
    }
  }, [opened, seeded, settings.data]);

  const input = {
    items: offeringIds.map((offeringId) => ({ offeringId })),
    marginPct: pct === '' ? null : Number(pct),
    marginFixed: fixed === '' ? null : Number(fixed),
  };
  const key = [offeringIds.join(','), input.marginPct, input.marginFixed];
  const preview = useQuery({
    queryKey: ['vendors', 'catalog-preview', ...key],
    queryFn: () => VendorsService.previewCatalog(input),
    enabled: opened && seeded && offeringIds.length > 0,
    placeholderData: (prev) => prev,
  });
  const rows = preview.data?.rows ?? [];
  const publishable = rows.filter((r) => r.sellingPrice !== null && ['ready', 'published', 'price_changed'].includes(r.state));

  const publish = useMutation({
    mutationFn: () => VendorsService.publishCatalog({ ...input, items: publishable.map((r) => ({ offeringId: r.offeringId })) }),
    onSuccess: (r) => {
      notifications.show({
        color: 'success',
        title: t('app.saved'),
        message: t('webMore.vendors.catalogDone', { created: r.created, updated: r.updated, skipped: r.skipped }),
      });
      qc.invalidateQueries({ queryKey: ['vendors'] });
      qc.invalidateQueries({ queryKey: ['vendor'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      onClose();
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) }),
  });
  const noMargin = rows.some((r) => r.sellingPrice !== null && r.marginSource === 'none');

  return (
    <Modal opened={opened} onClose={onClose} title={t('webMore.vendors.catalogTitle')} size="xl">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webMore.vendors.catalogHelp')}
        </Text>
        <SimpleGrid cols={2}>
          <NumberInput label={t('webMore.vendors.catalogMarginPct')} min={0} max={1000} decimalScale={2} suffix="%" value={pct} onChange={setPct} />
          <NumberInput
            label={t('webMore.vendors.catalogMarginFixed')}
            description={t('webMore.vendors.catalogMarginFixedHelp')}
            min={0}
            decimalScale={2}
            value={fixed}
            onChange={setFixed}
          />
        </SimpleGrid>
        {noMargin && (
          <Alert color="warning" variant="light">
            {t('webMore.vendors.catalogNoMargin')}
          </Alert>
        )}
        {preview.isLoading || !seeded ? (
          <Loader size="sm" />
        ) : (
          <ScrollArea>
            <Table withTableBorder verticalSpacing={6} fz="sm" miw={640}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webMore.vendors.productVariant')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.catalogColCost')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.catalogColMargin')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.catalogColPrice')}</Table.Th>
                  <Table.Th>{t('app.status')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.offeringId}>
                    <Table.Td>
                      <Text size="sm" fw={500}>
                        {r.name}
                      </Text>
                      {r.photoCount > 0 && (
                        <Text size="xs" c="dimmed">
                          {t('webMore.vendors.catalogPhotosN', { n: r.photoCount })}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {money(r.cost, r.currency)}
                      {r.unit ? ` / ${r.unit}` : ''}
                    </Table.Td>
                    <Table.Td>{`${r.marginPct}%${r.marginFixed ? ` + ${r.marginFixed}` : ''}`}</Table.Td>
                    <Table.Td>
                      <Text size="sm" fw={600}>
                        {money(r.sellingPrice, r.currency)}
                      </Text>
                      {r.catalogPrice !== null && r.catalogPrice !== r.sellingPrice && (
                        <Text size="xs" c="dimmed">
                          {t('webMore.vendors.catalogInCatalog', { price: money(r.catalogPrice, r.currency) })}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Badge size="xs" variant="light" color={STATE_COLOR[r.state]}>
                        {catalogStateLabel(r.state, t)}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
        <Group justify="flex-end">
          <Button variant="default" size="xs" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button size="xs" loading={publish.isPending} disabled={publishable.length === 0 || preview.isFetching} onClick={() => publish.mutate()}>
            {t('webMore.vendors.catalogPublish', { n: publishable.length })}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
