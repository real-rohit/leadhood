'use client';

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import {
  Anchor,
  Badge,
  Button,
  Card,
  Drawer,
  Group,
  Loader,
  Paper,
  Select,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  Avatar,
} from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconDownload } from '@tabler/icons-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import {
  CatalogAnalyticsService,
  fmtDuration,
  type AnalyticsFilters,
  type CatalogVisit,
  type RankedProduct,
} from '@/services/catalog-analytics.service';

type Range = '7' | '30' | '90' | 'all' | 'custom';

function Kpi({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <Paper withBorder p="md" radius="md">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
        {label}
      </Text>
      <Text fz={26} fw={700} lh={1.2}>
        {value}
      </Text>
      {sub && (
        <Text size="xs" c="dimmed">
          {sub}
        </Text>
      )}
    </Paper>
  );
}

function Trend({ pct }: { pct: number | null }) {
  if (pct === null) return <Text size="sm" c="dimmed">–</Text>;
  const up = pct >= 0;
  return (
    <Group gap={2} wrap="nowrap" c={up ? 'success' : 'danger'}>
      {up ? <IconArrowUp size={14} /> : <IconArrowDown size={14} />}
      <Text size="sm" fw={600}>
        {Math.abs(pct)}%
      </Text>
    </Group>
  );
}

function VisitsTable({ visits }: { visits: CatalogVisit[] }) {
  const { t } = useT();
  if (!visits.length) return <Text c="dimmed" size="sm">{t('webCatalogAnalytics.noData')}</Text>;
  return (
    <Table.ScrollContainer minWidth={640}>
      <Table verticalSpacing="xs" highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webCatalogAnalytics.col.lead')}</Table.Th>
            <Table.Th>{t('webCatalogAnalytics.col.catalogue')}</Table.Th>
            <Table.Th>{t('webCatalogAnalytics.col.sender')}</Table.Th>
            <Table.Th>{t('webCatalogAnalytics.col.when')}</Table.Th>
            <Table.Th>{t('webCatalogAnalytics.col.time')}</Table.Th>
            <Table.Th>{t('webCatalogAnalytics.col.topProducts')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {visits.map((v) => (
            <Table.Tr key={v.id}>
              <Table.Td>
                {v.leadId ? (
                  <Anchor component={Link} href={`/dashboard/leads/${v.leadId}`} size="sm" fw={600}>
                    {v.leadName || t('webCatalogAnalytics.lead')}
                  </Anchor>
                ) : (
                  <Text size="sm" c="dimmed">{t('webCatalogAnalytics.anonymous')}</Text>
                )}
                {v.anotherDevice && (
                  <Badge ml={6} size="xs" variant="light" color="warning">
                    {t('webCatalogAnalytics.anotherDevice')}
                  </Badge>
                )}
              </Table.Td>
              <Table.Td>{v.catalogName || '–'}</Table.Td>
              <Table.Td>{v.senderName || '–'}</Table.Td>
              <Table.Td>
                {new Date(v.startedAt).toLocaleString()}
                {v.device ? ` · ${v.device}` : ''}
              </Table.Td>
              <Table.Td>{fmtDuration(v.activeMs)}</Table.Td>
              <Table.Td>
                <Text size="sm">{v.topProducts.map((p) => p.name).join(', ') || '–'}</Text>
                {!!v.searches?.length && (
                  <Text size="xs" c="dimmed">{t('webCatalogAnalytics.searched')}: {v.searches.join(', ')}</Text>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function ProductDrawer({
  product,
  filters,
  onClose,
}: {
  product: RankedProduct | null;
  filters: AnalyticsFilters;
  onClose: () => void;
}) {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['catalog-interest-drawer', product?.id, filters.days, filters.from, filters.to],
    queryFn: () => CatalogAnalyticsService.product(product!.id, filters),
    enabled: !!product,
  });
  return (
    <Drawer opened={!!product} onClose={onClose} position="right" title={product?.name} size="md">
      {q.isLoading ? (
        <Loader />
      ) : q.data ? (
        <Stack gap="md">
          <Group gap="xl">
            <Kpi label={t('webCatalogAnalytics.col.score')} value={q.data.score} sub={q.data.rank ? `#${q.data.rank} / ${q.data.ofProducts}` : undefined} />
            <Kpi label={t('webCatalogAnalytics.col.trend')} value={<Trend pct={q.data.trendPct} />} />
          </Group>
          <Title order={5}>{t('webCatalogAnalytics.inCatalogues')}</Title>
          {q.data.catalogs.length === 0 && <Text c="dimmed" size="sm">{t('webCatalogAnalytics.noData')}</Text>}
          {q.data.catalogs.map((c) => (
            <Group key={c.id} justify="space-between">
              <Text size="sm">{c.name}</Text>
              <Text size="sm" c="dimmed">{c.visits} {t('webCatalogAnalytics.visitsWord')}</Text>
            </Group>
          ))}
          <Title order={5}>{t('webCatalogAnalytics.leadsWhoLooked')}</Title>
          {q.data.leads.length === 0 && <Text c="dimmed" size="sm">{t('webCatalogAnalytics.noData')}</Text>}
          {q.data.leads.map((l) => (
            <Group key={l.id} justify="space-between">
              <Anchor component={Link} href={`/dashboard/leads/${l.id}`} size="sm" fw={600}>
                {l.name}
              </Anchor>
              <Text size="xs" c="dimmed">
                {fmtDuration(l.ms)} · {new Date(l.lastSeenAt).toLocaleDateString()}
              </Text>
            </Group>
          ))}
        </Stack>
      ) : null}
    </Drawer>
  );
}

function csvOf(rows: RankedProduct[]) {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = ['Rank', 'Product', 'Score', 'Trend %', 'Visits', 'View rate %', 'Leads', 'Avg seconds', 'Opens', 'Media views'];
  return [
    head.join(','),
    ...rows.map((r) =>
      [r.rank, r.name, r.score, r.trendPct ?? '', r.visits, r.viewRatePct, r.leads, Math.round(r.avgMs / 1000), r.opens, r.media]
        .map(cell)
        .join(','),
    ),
  ].join('\n');
}

/**
 * Catalogue analytics. Without `catalogId`: the org-wide screen (filters, chart, catalogue and agent
 * tables). With `catalogId`: the same blocks for that catalogue plus its products table.
 */
export function CatalogAnalytics({ catalogId }: { catalogId?: string }) {
  const { t } = useT();
  const [range, setRange] = useState<Range>('30');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<string | null>(null);
  const [senderId, setSenderId] = useState<string | null>(null);
  const [trackedOnly, setTrackedOnly] = useState(false);
  const [tab, setTab] = useState<string>('score');
  const [drawer, setDrawer] = useState<RankedProduct | null>(null);

  const filters: AnalyticsFilters = useMemo(
    () => ({
      days: range === 'custom' || range === 'all' ? null : Number(range),
      from: range === 'custom' && from ? from : undefined,
      to: range === 'custom' && to ? to : undefined,
      catalogId: catalogId ?? catalogFilter ?? undefined,
      senderId: senderId ?? undefined,
      trackedOnly,
    }),
    [range, from, to, catalogId, catalogFilter, senderId, trackedOnly],
  );

  const catalogsQ = useQuery({
    queryKey: ['catalogs'],
    queryFn: () => api.get<{ id: string; name: string }[]>('/catalogs'),
    enabled: !catalogId,
  });
  const overviewQ = useQuery({
    queryKey: ['catalog-overview', filters],
    queryFn: () => CatalogAnalyticsService.overview(filters),
    enabled: !catalogId,
  });
  const catalogQ = useQuery({
    queryKey: ['catalog-analytics', catalogId, filters],
    queryFn: () => CatalogAnalyticsService.catalog(catalogId!, filters),
    enabled: !!catalogId,
  });
  const productsQ = useQuery({
    queryKey: ['catalog-products-interest', tab, filters],
    queryFn: () => CatalogAnalyticsService.products({ ...filters, sort: tab === 'missing' ? 'score' : tab }),
  });

  const totals = catalogId ? catalogQ.data?.totals : overviewQ.data?.totals;
  const loading = catalogId ? catalogQ.isLoading : overviewQ.isLoading;
  const visits = (catalogId ? catalogQ.data?.visits : overviewQ.data?.recentVisits) ?? [];
  const items = productsQ.data?.items ?? [];

  const exportCsv = () => {
    const blob = new Blob([csvOf(items)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'catalogue-products.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <Stack gap="lg">
      <Group gap="sm" align="flex-end" wrap="wrap">
        <SegmentedControl
          value={range}
          onChange={(v) => setRange(v as Range)}
          data={[
            { value: '7', label: t('webCatalogAnalytics.range.7') },
            { value: '30', label: t('webCatalogAnalytics.range.30') },
            { value: '90', label: t('webCatalogAnalytics.range.90') },
            { value: 'all', label: t('webCatalogAnalytics.range.all') },
            ...(catalogId ? [] : [{ value: 'custom', label: t('webCatalogAnalytics.range.custom') }]),
          ]}
        />
        {range === 'custom' && (
          <>
            <TextInput type="date" value={from} onChange={(e) => setFrom(e.currentTarget.value)} aria-label={t('webCatalogAnalytics.from')} />
            <TextInput type="date" value={to} onChange={(e) => setTo(e.currentTarget.value)} aria-label={t('webCatalogAnalytics.to')} />
          </>
        )}
        {!catalogId && (
          <>
            <Select
              clearable
              placeholder={t('webCatalogAnalytics.allCatalogues')}
              value={catalogFilter}
              onChange={setCatalogFilter}
              data={(catalogsQ.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
            />
            <Select
              clearable
              placeholder={t('webCatalogAnalytics.allAgents')}
              value={senderId}
              onChange={setSenderId}
              data={(overviewQ.data?.agents ?? []).map((a) => ({ value: a.userId, label: a.name }))}
            />
            <Switch
              checked={trackedOnly}
              onChange={(e) => setTrackedOnly(e.currentTarget.checked)}
              label={t('webCatalogAnalytics.trackedOnly')}
            />
          </>
        )}
      </Group>

      {loading || !totals ? (
        <Loader />
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="sm">
            <Kpi label={t('webCatalogAnalytics.kpi.sent')} value={totals.linksSent} />
            <Kpi label={t('webCatalogAnalytics.kpi.opened')} value={totals.linksOpened} sub={`${totals.openRatePct}% ${t('webCatalogAnalytics.openRate')}`} />
            <Kpi label={t('webCatalogAnalytics.kpi.visits')} value={totals.visits} sub={`${totals.visitors} ${t('webCatalogAnalytics.visitors')}`} />
            <Kpi label={t('webCatalogAnalytics.kpi.leads')} value={totals.leadsReached} />
            <Kpi label={t('webCatalogAnalytics.kpi.avgTime')} value={fmtDuration(totals.avgActiveMs)} />
            <Kpi label={t('webCatalogAnalytics.kpi.shares')} value={`${totals.shares} / ${totals.prints}`} sub={t('webCatalogAnalytics.sharesPrints')} />
          </SimpleGrid>

          {!catalogId && overviewQ.data && (
            <Card withBorder radius="md">
              <Title order={5} mb="sm">{t('webCatalogAnalytics.visitsPerDay')}</Title>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <LineChart data={overviewQ.data.series}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-default)" />
                    <XAxis dataKey="day" tickFormatter={(d: string) => d.slice(5)} tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="visits" name={t('webCatalogAnalytics.kpi.visits')} stroke="var(--mantine-color-primary-6)" dot={false} strokeWidth={2} />
                    <Line type="monotone" dataKey="linksSent" name={t('webCatalogAnalytics.kpi.sent')} stroke="var(--mantine-color-gray-6)" dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}

          <Card withBorder radius="md">
            <Group justify="space-between" mb="sm">
              <Title order={5}>{t('webCatalogAnalytics.mostLiked')}</Title>
              <Button size="xs" variant="light" leftSection={<IconDownload size={14} />} onClick={exportCsv} disabled={!items.length}>
                {t('webCatalogAnalytics.exportCsv')}
              </Button>
            </Group>
            <Tabs value={tab} onChange={(v) => setTab(v || 'score')}>
              <Tabs.List mb="sm">
                <Tabs.Tab value="score">{t('webCatalogAnalytics.tab.score')}</Tabs.Tab>
                <Tabs.Tab value="rising">{t('webCatalogAnalytics.tab.rising')}</Tabs.Tab>
                <Tabs.Tab value="skipped">{t('webCatalogAnalytics.tab.skipped')}</Tabs.Tab>
                <Tabs.Tab value="ignored">{t('webCatalogAnalytics.tab.ignored')}</Tabs.Tab>
                <Tabs.Tab value="missing">{t('webCatalogAnalytics.tab.missing')}</Tabs.Tab>
              </Tabs.List>
            </Tabs>
            {tab === 'skipped' && <Text size="xs" c="dimmed" mb="xs">{t('webCatalogAnalytics.hint.skipped')}</Text>}
            {tab === 'ignored' && <Text size="xs" c="dimmed" mb="xs">{t('webCatalogAnalytics.hint.ignored')}</Text>}
            {productsQ.isLoading ? (
              <Loader />
            ) : tab === 'missing' ? (
              (productsQ.data?.searchedButMissing ?? []).length === 0 ? (
                <Text c="dimmed" size="sm">{t('webCatalogAnalytics.noData')}</Text>
              ) : (
                <Stack gap={4}>
                  {productsQ.data!.searchedButMissing.map((m) => (
                    <Group key={m.term} justify="space-between">
                      <Text size="sm">{m.term}</Text>
                      <Text size="sm" c="dimmed">{m.count}×</Text>
                    </Group>
                  ))}
                </Stack>
              )
            ) : items.length === 0 ? (
              <Text c="dimmed" size="sm">{t('webCatalogAnalytics.noData')}</Text>
            ) : (
              <Table.ScrollContainer minWidth={720}>
                <Table verticalSpacing="xs" highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>#</Table.Th>
                      <Table.Th>{t('webCatalogAnalytics.col.product')}</Table.Th>
                      <Table.Th>{t('webCatalogAnalytics.col.score')}</Table.Th>
                      <Table.Th>{t('webCatalogAnalytics.col.trend')}</Table.Th>
                      <Table.Th>{t('webCatalogAnalytics.col.viewRate')}</Table.Th>
                      <Table.Th>{t('webCatalogAnalytics.col.avgTime')}</Table.Th>
                      <Table.Th>{t('webCatalogAnalytics.col.opens')}</Table.Th>
                      <Table.Th>{t('webCatalogAnalytics.col.leads')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {items.map((p) => (
                      <Table.Tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => setDrawer(p)}>
                        <Table.Td>{p.rank || '–'}</Table.Td>
                        <Table.Td>
                          <Group gap="xs" wrap="nowrap">
                            <Avatar src={p.image} size={32} radius="sm" />
                            <Text size="sm" fw={600}>{p.name}</Text>
                          </Group>
                        </Table.Td>
                        <Table.Td>{p.score}</Table.Td>
                        <Table.Td><Trend pct={p.trendPct} /></Table.Td>
                        <Table.Td>{p.viewRatePct}%</Table.Td>
                        <Table.Td>{fmtDuration(p.avgMs)}</Table.Td>
                        <Table.Td>{p.opens}</Table.Td>
                        <Table.Td>{p.leads}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Card>

          {catalogId && catalogQ.data && (
            <>
              <Card withBorder radius="md">
                <Title order={5} mb="sm">{t('webCatalogAnalytics.productsInCatalogue')}</Title>
                <Table.ScrollContainer minWidth={560}>
                  <Table verticalSpacing="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{t('webCatalogAnalytics.col.product')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.visits')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.ofVisits')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.avgTime')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.opens')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.media')}</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {catalogQ.data.products.map((p) => (
                        <Table.Tr key={p.id}>
                          <Table.Td>{p.name}</Table.Td>
                          <Table.Td>{p.visits}</Table.Td>
                          <Table.Td>{p.visitsPct}%</Table.Td>
                          <Table.Td>{fmtDuration(p.avgMs)}</Table.Td>
                          <Table.Td>{p.opens}</Table.Td>
                          <Table.Td>{p.media}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
                {catalogQ.data.unseenProducts.length > 0 && (
                  <Text size="xs" c="dimmed" mt="sm">
                    {t('webCatalogAnalytics.unseenHint')}: {catalogQ.data.unseenProducts.map((p) => p.name).join(', ')}
                  </Text>
                )}
              </Card>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <Card withBorder radius="md">
                  <Title order={5} mb="sm">{t('webCatalogAnalytics.topSearches')}</Title>
                  {catalogQ.data.searches.length === 0 && <Text size="sm" c="dimmed">{t('webCatalogAnalytics.noData')}</Text>}
                  {catalogQ.data.searches.map((s) => (
                    <Group key={s.term} justify="space-between"><Text size="sm">{s.term}</Text><Text size="sm" c="dimmed">{s.count}×</Text></Group>
                  ))}
                </Card>
                <Card withBorder radius="md">
                  <Title order={5} mb="sm">{t('webCatalogAnalytics.topCategories')}</Title>
                  {catalogQ.data.categories.length === 0 && <Text size="sm" c="dimmed">{t('webCatalogAnalytics.noData')}</Text>}
                  {catalogQ.data.categories.map((s) => (
                    <Group key={s.term} justify="space-between"><Text size="sm">{s.term}</Text><Text size="sm" c="dimmed">{s.count}×</Text></Group>
                  ))}
                </Card>
              </SimpleGrid>
            </>
          )}

          {!catalogId && overviewQ.data && (
            <SimpleGrid cols={{ base: 1, lg: 2 }}>
              <Card withBorder radius="md">
                <Title order={5} mb="sm">{t('webCatalogAnalytics.catalogueComparison')}</Title>
                <Table.ScrollContainer minWidth={480}>
                  <Table verticalSpacing="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{t('webCatalogAnalytics.col.catalogue')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.sent')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.openRate')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.visits')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.avgTime')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.topProduct')}</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {overviewQ.data.catalogs.map((c) => (
                        <Table.Tr key={c.catalogId}>
                          <Table.Td><Anchor component={Link} href={`/dashboard/catalogs/${c.catalogId}`} size="sm">{c.name}</Anchor></Table.Td>
                          <Table.Td>{c.linksSent}</Table.Td>
                          <Table.Td>{c.openRatePct}%</Table.Td>
                          <Table.Td>{c.visits}</Table.Td>
                          <Table.Td>{fmtDuration(c.avgActiveMs)}</Table.Td>
                          <Table.Td>{c.topProduct?.name ?? '–'}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Card>
              <Card withBorder radius="md">
                <Title order={5} mb="sm">{t('webCatalogAnalytics.agents')}</Title>
                <Table.ScrollContainer minWidth={420}>
                  <Table verticalSpacing="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{t('webCatalogAnalytics.col.agent')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.sent')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.openRate')}</Table.Th>
                        <Table.Th>{t('webCatalogAnalytics.col.avgTime')}</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {overviewQ.data.agents.map((a) => (
                        <Table.Tr key={a.userId}>
                          <Table.Td>{a.name}</Table.Td>
                          <Table.Td>{a.linksSent}</Table.Td>
                          <Table.Td>{a.openRatePct}%</Table.Td>
                          <Table.Td>{fmtDuration(a.avgActiveMs)}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Card>
            </SimpleGrid>
          )}

          <Card withBorder radius="md">
            <Title order={5} mb="sm">{t('webCatalogAnalytics.recentVisits')}</Title>
            <VisitsTable visits={visits} />
          </Card>
        </>
      )}
      <ProductDrawer product={drawer} filters={filters} onClose={() => setDrawer(null)} />
    </Stack>
  );
}
