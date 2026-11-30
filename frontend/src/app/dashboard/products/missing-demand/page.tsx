'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  SegmentedControl,
  Stack,
  Switch,
  Table,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useT } from '@/i18n/app';
import { CATALOG_KNOWLEDGE_QUERY_KEY, CatalogKnowledgeService } from '@/services/catalog-knowledge.service';

type MissingItem = {
  nameKey: string;
  name: string;
  asks: number;
  customers: number;
  lastAsked: string;
  queries: string[];
  conversationIds: string[];
  ignored: boolean;
};

/**
 * product-discovery #8: product names customers asked the AI for that the catalog does not have —
 * for stock and purchase decisions.
 */
export default function MissingDemandPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(Permission.MANAGE_PRODUCTS);
  const [days, setDays] = useState('30');
  const [showIgnored, setShowIgnored] = useState(false);

  const { data, isLoading } = useQuery<{ days: number; items: MissingItem[] }>({
    queryKey: ['missing-demand', days],
    queryFn: () => api.get(`/products/missing-demand?days=${days}`),
  });

  const ignore = useMutation({
    mutationFn: (v: { nameKey: string; ignored: boolean }) => api.post('/products/missing-demand/ignore', v),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['missing-demand'] }),
    onError: (err: any) =>
      notifications.show({ color: 'danger', message: err?.response?.data?.message || err?.message || t('app.tryAgain') }),
  });

  // Catalog knowledge (D2): which of these names already have an answer for the AI.
  const knowledge = useQuery({
    queryKey: [...CATALOG_KNOWLEDGE_QUERY_KEY, 'summary'],
    queryFn: CatalogKnowledgeService.summary,
  });
  const known = knowledge.data?.knownNameKeys || {};
  const keyOf = (nameKey: string) => nameKey.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  const items = (data?.items || []).filter((i) => showIgnored || !i.ignored);
  const handled = items.filter((i) => known[keyOf(i.nameKey)] === 'approved').length;

  return (
    <Stack gap="lg">
      <Group>
        <Button variant="subtle" color="neutral" onClick={() => router.push('/dashboard/products')}>
          {t('webMore.products.backToProducts')}
        </Button>
      </Group>
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={2}>
            {t('webMore.products.askedNotInCatalog')}
          </Title>
          <Text size="sm" c="dimmed">
            {t('webMore.products.missingSubtitle')}
          </Text>
        </div>
        <Group>
          <Switch label={t('webMore.products.showIgnored')} checked={showIgnored} onChange={(e) => setShowIgnored(e.currentTarget.checked)} />
          <SegmentedControl
            value={days}
            onChange={setDays}
            data={[
              { label: t('webMore.products.nDays', { n: 7 }), value: '7' },
              { label: t('webMore.products.nDays', { n: 30 }), value: '30' },
              { label: t('webMore.products.nDays', { n: 90 }), value: '90' },
            ]}
          />
        </Group>
      </Group>

      {knowledge.data && (
        <Alert color="info" variant="light">
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm">
              {t('webCatalogKnowledge.md.banner', { handled, drafts: knowledge.data.drafts })}
            </Text>
            <Button component={Link} href="/dashboard/products/catalog-knowledge" size="xs" variant="light">
              {t('webCatalogKnowledge.md.open')}
            </Button>
          </Group>
        </Alert>
      )}

      <Card withBorder radius="md" padding="md">
        {isLoading ? (
          <Text size="sm" c="dimmed">{t('app.loading')}</Text>
        ) : items.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webMore.products.missingEmpty')}
          </Text>
        ) : (
          <Table verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webMore.products.colAskedFor')}</Table.Th>
                <Table.Th>{t('webMore.products.colCustomers')}</Table.Th>
                <Table.Th>{t('webMore.products.colTimes')}</Table.Th>
                <Table.Th>{t('webMore.products.colLastAsked')}</Table.Th>
                <Table.Th>{t('webMore.products.colChats')}</Table.Th>
                {canManage && <Table.Th />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((i) => (
                <Table.Tr key={i.nameKey} style={{ opacity: i.ignored ? 0.55 : 1 }}>
                  <Table.Td>
                    <Tooltip label={t('webMore.products.searchedAs', { q: i.queries.join(', ') })} disabled={!i.queries.length}>
                      <Text fw={600}>{i.name}</Text>
                    </Tooltip>
                    {i.ignored && <Badge size="xs" color="neutral" variant="light">{t('webMore.products.ignored')}</Badge>}
                    {known[keyOf(i.nameKey)] === 'approved' && (
                      <Badge size="xs" color="success" variant="light">{t('webCatalogKnowledge.md.known')}</Badge>
                    )}
                    {known[keyOf(i.nameKey)] === 'draft' && (
                      <Badge size="xs" color="warning" variant="light">{t('webCatalogKnowledge.md.draft')}</Badge>
                    )}
                  </Table.Td>
                  <Table.Td>{i.customers}</Table.Td>
                  <Table.Td>{i.asks}</Table.Td>
                  <Table.Td>{new Date(i.lastAsked).toLocaleDateString()}</Table.Td>
                  <Table.Td>
                    <Group gap={6}>
                      {i.conversationIds.slice(0, 5).map((id, n) => (
                        <Anchor key={id} component={Link} href={`/dashboard/inbox?conversationId=${id}`} size="sm">
                          #{n + 1}
                        </Anchor>
                      ))}
                    </Group>
                  </Table.Td>
                  {canManage && (
                    <Table.Td>
                      <Button
                        size="xs"
                        variant="subtle"
                        color="neutral"
                        loading={ignore.isPending && ignore.variables?.nameKey === i.nameKey}
                        onClick={() => ignore.mutate({ nameKey: i.nameKey, ignored: !i.ignored })}
                      >
                        {i.ignored ? t('webMore.products.unignore') : t('webMore.products.ignore')}
                      </Button>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>
    </Stack>
  );
}
