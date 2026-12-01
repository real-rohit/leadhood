'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Badge, Button, Checkbox, Group, Image, Loader, Pagination, Paper, ScrollArea, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconArrowLeft, IconBuildingStore, IconPhoto, IconSearch } from '@tabler/icons-react';
import { VendorsService, type VendorProductShow } from '@/services/vendors.service';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';
import { CatalogPublishModal, catalogStateLabel } from '@/components/vendors/CatalogPublishModal';
import { OFFERING_STATUS_COLOR, formatRate, isVendorManager, offeringStatusLabel, timeAgo } from '@/components/vendors/vendor-format';

const PAGE_SIZE = 25;

/** Every vendor's products in one list; pick products and add them to our catalog with a margin. */
export default function VendorProductsPage() {
  const { t } = useT();
  const { userRole, isSuperAdmin } = usePermissions();
  const canPublish = isVendorManager(userRole, isSuperAdmin);
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 350);
  const [show, setShow] = useState<VendorProductShow>('all');
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const [publishing, setPublishing] = useState(false);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['vendors', 'products', debounced, show, page],
    queryFn: () => VendorsService.products({ search: debounced || undefined, show, page, limit: PAGE_SIZE }),
    placeholderData: (prev) => prev,
  });
  const items = data?.items ?? [];
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const SHOWS: Array<{ value: VendorProductShow; label: string }> = [
    { value: 'all', label: t('webMore.vendors.productsShowAll') },
    { value: 'missing_rate', label: t('webMore.vendors.productsShowMissingRate') },
    { value: 'in_catalog', label: t('webMore.vendors.productsShowInCatalog') },
    { value: 'not_in_catalog', label: t('webMore.vendors.productsShowNotInCatalog') },
    { value: 'needs_review', label: t('webMore.vendors.productsShowNeedsReview') },
  ];

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <div>
          <Anchor component={Link} href="/dashboard/vendors" size="sm">
            <Group gap={4} wrap="nowrap">
              <IconArrowLeft size={14} />
              {t('webMore.vendors.productsBack')}
            </Group>
          </Anchor>
          <Title order={2}>{t('webMore.vendors.productsPageTitle')}</Title>
          <Text c="dimmed" size="sm">
            {t('webMore.vendors.productsPageSubtitle')}
          </Text>
        </div>
        {canPublish && (
          <Group gap="xs">
            {picked.length > 0 && (
              <Button variant="default" onClick={() => setPicked([])}>
                {t('webMore.vendors.productsClear')}
              </Button>
            )}
            <Button leftSection={<IconBuildingStore size={16} />} disabled={picked.length === 0} onClick={() => setPublishing(true)}>
              {t('webMore.vendors.catalogAddN', { n: picked.length })}
            </Button>
          </Group>
        )}
      </Group>

      <Group gap="sm" align="flex-end" wrap="wrap">
        <TextInput
          leftSection={<IconSearch size={14} />}
          placeholder={t('webMore.vendors.productsSearch')}
          aria-label={t('webMore.vendors.productsSearch')}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(1);
          }}
          w={{ base: '100%', sm: 320 }}
        />
        <Select
          label={t('webMore.vendors.productsShow')}
          data={SHOWS}
          value={show}
          allowDeselect={false}
          onChange={(v) => {
            setShow((v as VendorProductShow) || 'all');
            setPage(1);
          }}
          w={{ base: '100%', sm: 240 }}
        />
        <Text size="sm" c="dimmed">
          {isFetching ? <Loader size="xs" /> : t('webMore.vendors.productsTotal', { n: data?.total ?? 0 })}
        </Text>
      </Group>

      <Paper withBorder>
        {isLoading ? (
          <Group justify="center" p="xl">
            <Loader size="sm" />
          </Group>
        ) : items.length === 0 ? (
          <Text c="dimmed" size="sm" p="lg">
            {t('webMore.vendors.productsEmpty')}
          </Text>
        ) : (
          <ScrollArea>
            <Table verticalSpacing={8} fz="sm" miw={860}>
              <Table.Thead>
                <Table.Tr>
                  {canPublish && <Table.Th w={32} />}
                  <Table.Th w={56} />
                  <Table.Th>{t('webMore.vendors.productVariant')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.productsColVendor')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.theirRate')}</Table.Th>
                  <Table.Th>{t('app.status')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.productsColCatalog')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {items.map((p) => {
                  const rate = formatRate(p);
                  const details = [p.categoryLabel, p.grade, p.sizes, p.thickness, p.quantity].filter(Boolean).join(' · ');
                  return (
                    <Table.Tr key={p.offeringId}>
                      {canPublish && (
                        <Table.Td>
                          <Checkbox size="xs" checked={picked.includes(p.offeringId)} onChange={() => togglePick(p.offeringId)} aria-label={t('webMore.vendors.catalogSelect', { name: p.name })} />
                        </Table.Td>
                      )}
                      <Table.Td>
                        {p.thumbUrl ? (
                          <Image src={p.thumbUrl} alt={p.name} w={44} h={44} radius="sm" fit="cover" />
                        ) : (
                          <IconPhoto size={20} style={{ color: 'var(--color-text-secondary)' }} />
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" fw={500}>
                          {p.name}
                        </Text>
                        {details && (
                          <Text size="xs" c="dimmed">
                            {details}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Anchor component={Link} href={`/dashboard/vendors/${p.vendorId}`} size="sm">
                          {p.vendorName}
                        </Anchor>
                        {p.city && (
                          <Text size="xs" c="dimmed">
                            {p.city}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {rate ? (
                          <>
                            <Text size="sm">{rate}</Text>
                            {p.quotedAt && (
                              <Text size="xs" c="dimmed">
                                {t('webMore.vendors.rateAge', { when: timeAgo(p.quotedAt, t) })}
                              </Text>
                            )}
                          </>
                        ) : (
                          <Badge size="xs" variant="light" color="warning">
                            {t('webMore.vendors.productsNoRate')}
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Badge size="xs" variant="light" color={OFFERING_STATUS_COLOR[p.status]}>
                          {offeringStatusLabel(p.status, t)}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        {p.catalogState === 'published' || p.catalogState === 'price_changed' || p.catalogState === 'in_catalog' ? (
                          <Badge size="xs" variant="light" color={p.catalogState === 'price_changed' ? 'warning' : 'success'}>
                            {catalogStateLabel(p.catalogState, t)}
                          </Badge>
                        ) : (
                          <Text size="xs" c="dimmed">
                            —
                          </Text>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Paper>

      {pages > 1 && (
        <Group justify="center">
          <Pagination value={page} onChange={setPage} total={pages} size="sm" />
        </Group>
      )}

      <CatalogPublishModal
        opened={publishing}
        onClose={() => {
          setPublishing(false);
          setPicked([]);
        }}
        offeringIds={picked}
      />
    </Stack>
  );
}
