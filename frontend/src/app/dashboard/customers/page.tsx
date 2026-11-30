'use client';

import React, { useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  TextInput,
  Select,
  Table,
  Badge,
  Card,
  SimpleGrid,
  Box,
  Loader,
  Pagination,
} from '@mantine/core';
import { useRouter } from 'next/navigation';
import { CustomersService } from '@/services/customers.service';
import { nativeDateProps } from '@/utils/native-date-input';
import { useT } from '@/i18n/app';

const PAGE_SIZE = 15;

export default function CustomersPage() {
  const { t } = useT();
  const router = useRouter();

  // The box updates per key; the list only searches once typing pauses.
  const [searchInput, setSearch] = useState('');
  const [search] = useDebouncedValue(searchInput, 300);
  const [hasOpenDeal, setHasOpenDeal] = useState<string | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery({
    queryKey: ['customers', { search, hasOpenDeal, fromDate, toDate, page }],
    queryFn: () => {
      const params: Record<string, any> = { page, limit: PAGE_SIZE };
      if (search) params.search = search;
      if (hasOpenDeal === 'yes') params.hasOpenDeal = true;
      if (hasOpenDeal === 'no') params.hasOpenDeal = false;
      if (fromDate && !isNaN(Date.parse(fromDate))) {
        params.from = new Date(fromDate).toISOString();
      }
      if (toDate && !isNaN(Date.parse(toDate))) {
        params.to = new Date(toDate).toISOString();
      }
      return CustomersService.list(params);
    },
  });

  const items = data?.items || [];
  const total = data?.total || 0;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="center">
        <Stack gap={0}>
          <Title order={2}>
            {t('webSales.customers.title')}
          </Title>
          <Text size="sm" c="dimmed">
            {t('webSales.customers.intro')}
          </Text>
        </Stack>
      </Group>

      {/* FILTER PANEL */}
      <Card padding="md" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
        <SimpleGrid cols={{ base: 2, md: 4 }} spacing="md">
          <TextInput
            label={t('app.search')}
            placeholder={t('webSales.customers.searchHint')}
            value={searchInput}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
          />

          <Select
            label={t('webSales.customers.openDeal')}
            placeholder={t('webSales.customers.allCustomers')}
            data={[
              { value: 'yes', label: t('webSales.customers.hasOpenDeal') },
              { value: 'no', label: t('webSales.customers.noOpenDeal') },
            ]}
            value={hasOpenDeal}
            onChange={(val) => {
              setHasOpenDeal(val);
              setPage(1);
            }}
            clearable
            comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
          />

          <TextInput
            {...nativeDateProps('date')}
            label={t('webSales.customers.lastWonFrom')}
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.currentTarget.value);
              setPage(1);
            }}
          />

          <TextInput
            {...nativeDateProps('date')}
            label={t('webSales.customers.lastWonTo')}
            value={toDate}
            onChange={(e) => {
              setToDate(e.currentTarget.value);
              setPage(1);
            }}
          />
        </SimpleGrid>
      </Card>

      {/* CUSTOMERS TABLE */}
      <Card padding={0} radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)', overflow: 'hidden' }}>
        {isLoading ? (
          <Box p="xl" style={{ textAlign: 'center' }}><Loader color="primary" /></Box>
        ) : items.length === 0 ? (
          <Box p="xl" style={{ textAlign: 'center' }}>
            <Text size="sm" c="dimmed">{t('webSales.customers.empty')}</Text>
          </Box>
        ) : (
          <Table.ScrollContainer minWidth={760}>
          <Table verticalSpacing="md" horizontalSpacing="md">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', paddingLeft: '14px' }}>{t('app.name')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>{t('app.phone')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>{t('webSales.customers.company')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>{t('webSales.customers.lastWon')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>{t('webSales.customers.purchases')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>{t('webSales.customers.openDeal')}</th>
                <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', paddingRight: '14px' }}>{t('webSales.customers.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                  <td style={{ paddingLeft: '14px' }}>
                    <Text size="sm" fw={600} c="var(--color-text-primary)">
                      {item.name}
                    </Text>
                  </td>
                  <td>
                    <Text size="sm" c="var(--color-text-primary)" style={{ whiteSpace: 'nowrap' }}>{item.phone}</Text>
                  </td>
                  <td>
                    <Text size="sm" c="var(--color-text-primary)">{item.company || '—'}</Text>
                  </td>
                  <td>
                    <Text size="sm" c="var(--color-text-primary)" style={{ whiteSpace: 'nowrap' }}>
                      {item.lastWonAt ? new Date(item.lastWonAt).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                    </Text>
                  </td>
                  <td>
                    <Stack gap={2}>
                      <Text size="sm" fw={600} c="var(--color-text-primary)">{item.purchaseCount}</Text>
                      {item.lastPurchaseSummary && (
                        <Text size="xs" c="dimmed" truncate style={{ maxWidth: 220 }}>
                          {item.lastPurchaseSummary}
                        </Text>
                      )}
                    </Stack>
                  </td>
                  <td>
                    <Badge color={item.hasOpenDeal ? 'info' : 'neutral'} variant="light">
                      {item.hasOpenDeal ? t('webSales.customers.openDeal') : t('webSales.customers.noOpenDeal')}
                    </Badge>
                  </td>
                  <td style={{ paddingRight: '14px' }}>
                    <Button size="xs" variant="light" color="primary" onClick={() => router.push(`/dashboard/customers/${item.id}`)}>
                      {t('app.view')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          </Table.ScrollContainer>
        )}
      </Card>

      {total > 0 ? (
        <Group justify="space-between" align="center" style={{ width: '100%', padding: '0 8px' }}>
          <Text size="sm" c="dimmed">
            {t('webSales.customers.showing', { from: (page - 1) * PAGE_SIZE + 1, to: Math.min(page * PAGE_SIZE, total), total })}
          </Text>
          {total > PAGE_SIZE && (
            <Pagination
              total={Math.ceil(total / PAGE_SIZE)}
              value={page}
              onChange={setPage}
              color="primary"
              radius="md"
              withEdges
            />
          )}
        </Group>
      ) : null}
    </Stack>
  );
}
