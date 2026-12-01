'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Chip,
  Group,
  Loader,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconLink, IconPlus, IconReceipt, IconSearch, IconSettings } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { useAuthStore } from '@/store/auth.store';
import { readableApiErrorMessage } from '@/utils/api';
import { TeamService } from '@/services/team.service';
import {
  SALES_KEYS,
  SalesService,
  isSalesModuleOff,
  type SaleListItem,
  type SalesFilters,
} from '@/services/sales.service';
import {
  SALE_SOURCES,
  SALE_STATUS,
  SALE_STATUSES,
  customerOf,
  itemsSummary,
  saleDay,
  saleMoney,
  sourceLabel,
  useSalesSettings,
} from '@/components/sales/sales-format';
import { WonButtons } from '@/components/sales/SaleActions';
import { SaleDetailDrawer } from '@/components/sales/SaleDetailDrawer';
import { SaleEditor } from '@/components/sales/SaleEditor';
import { SalesModuleOff } from '@/components/sales/SalesModuleOff';
import { SalesTotalsView } from '@/components/sales/SalesTotalsView';
import { SalesValueConfirmList } from '@/components/sales/SalesValueConfirmList';
import { MoneyParts } from '@/components/sales/SaleValueParts';
import classes from '@/components/sales/sales.module.css';

const PAGE = 50;

function ValueCell({ s }: { s: SaleListItem }) {
  const { t } = useT();
  if (s.value === null || s.valueStanding === 'missing') {
    return (
      <Badge size="xs" variant="light" color="gray">
        {t('webSalesLedger.badge.noValue')}
      </Badge>
    );
  }
  return (
    <Group gap={4} justify="flex-end" wrap="nowrap">
      {s.valueStanding === 'estimated' && (
        <Badge size="xs" variant="light" color="yellow">
          {t('webSalesLedger.badge.estimated')}
        </Badge>
      )}
      <Text size="sm" fw={600} className={classes.num} td={s.status === 'cancelled' ? 'line-through' : undefined}>
        {saleMoney(s.value, s.currency)}
      </Text>
    </Group>
  );
}

/** Sales ledger: every sale the member can see, with totals, filters, add / edit / cancel / link and "mark Won". */
export default function SalesPage() {
  const { t, locale } = useT();
  const role = useAuthStore((s) => s.userProfile?.role);
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const canAdmin = isSuperAdmin || role === 'owner' || role === 'admin';
  const settingsQ = useSalesSettings();
  const on = Boolean(settingsQ.data?.moduleOn);
  const currency = settingsQ.data?.defaultCurrency || 'INR';

  const [tab, setTab] = useState<string | null>('list');
  useMcpHintsTab(tab);
  const [q, setQ] = useState('');
  const [debouncedQ] = useDebouncedValue(q, 300);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [salespersonId, setSalespersonId] = useState<string | null>(null);
  const [family, setFamily] = useState<string | null>(null);
  const [leadSource, setLeadSource] = useState<string | null>(null);
  const [proposedOnly, setProposedOnly] = useState(false);
  const [leadId, setLeadId] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Lead and customer pages link here with ?leadId= / ?customerId=; notifications with ?open=<saleId>.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setLeadId(p.get('leadId'));
    setCustomerId(p.get('customerId'));
    if (p.get('open')) setOpenId(p.get('open'));
    // The confirm reminder (S3) opens Sales → To confirm.
    if (p.get('value') === 'to_confirm') setTab('confirm');
    // The won notice opens the sales that wait for "Confirm Won".
    if (p.get('winState') === 'proposed') setProposedOnly(true);
  }, []);

  const filters: SalesFilters = useMemo(
    () => ({
      q: debouncedQ.trim() || undefined,
      from: from || undefined,
      to: to || undefined,
      status: status || undefined,
      source: source || undefined,
      link: (link as 'linked' | 'unlinked' | null) || undefined,
      salespersonId: salespersonId || undefined,
      family: family || undefined,
      leadSource: leadSource || undefined,
      winState: proposedOnly ? 'proposed' : undefined,
      leadId: leadId || undefined,
      customerId: customerId || undefined,
    }),
    [debouncedQ, from, to, status, source, link, salespersonId, family, leadSource, proposedOnly, leadId, customerId],
  );
  useEffect(() => setOffset(0), [filters]);
  const anyFilter = Object.values(filters).some(Boolean);

  const listQ = useQuery({
    queryKey: SALES_KEYS.list({ ...filters, offset }),
    queryFn: () => SalesService.list({ ...filters, limit: PAGE, offset }),
    enabled: on,
    retry: false,
  });
  // Filter choices come from the sales themselves (families and lead sources that really occur).
  const familiesQ = useQuery({
    queryKey: SALES_KEYS.totals('family', 'month', {}),
    queryFn: () => SalesService.totals('family', 'month', {}),
    enabled: on,
    staleTime: 5 * 60_000,
  });
  const leadSourcesQ = useQuery({
    queryKey: SALES_KEYS.totals('leadSource', 'month', {}),
    queryFn: () => SalesService.totals('leadSource', 'month', {}),
    enabled: on,
    staleTime: 5 * 60_000,
  });
  const teamQ = useQuery({ queryKey: ['team', 'users'], queryFn: () => TeamService.listUsers(), enabled: on, staleTime: 5 * 60_000, retry: false });

  const moduleOff = settingsQ.isSuccess && (!on || (listQ.isError && isSalesModuleOff(listQ.error)));
  const data = listQ.data;
  const rows = data?.items ?? [];

  const clearFilters = () => {
    setQ('');
    setFrom('');
    setTo('');
    setStatus(null);
    setSource(null);
    setLink(null);
    setSalespersonId(null);
    setFamily(null);
    setLeadSource(null);
    setProposedOnly(false);
    setLeadId(null);
    setCustomerId(null);
    window.history.replaceState(null, '', '/dashboard/sales');
  };

  const tile = (label: string, value: ReactNode, onClick?: () => void) =>
    onClick ? (
      <button type="button" className={`${classes.tile} ${classes.tileButton}`} onClick={onClick}>
        <div className={classes.tileLabel}>{label}</div>
        <div className={classes.tileValue}>{value}</div>
      </button>
    ) : (
      <div className={classes.tile}>
        <div className={classes.tileLabel}>{label}</div>
        <div className={classes.tileValue}>{value}</div>
      </div>
    );

  const header = (
    <Group justify="space-between" wrap="wrap" gap="sm">
      <Stack gap={2}>
        <Group gap="sm">
          <IconReceipt size={22} />
          <Title order={3}>{t('webSalesLedger.page.title')}</Title>
        </Group>
        <Text size="sm" c="dimmed">
          {t('webSalesLedger.page.subtitle')}
        </Text>
      </Stack>
      {on && (
        <Group gap="xs">
          {/* Sale linking (S2): unlinked sales with their candidates, old-record proposals, lead merges. */}
          <Button component={Link} href="/dashboard/sales/unlinked" variant="default" size="sm" leftSection={<IconLink size={16} />}
            rightSection={data?.unlinked ? <Badge size="xs" color="orange" variant="light">{data.unlinked}</Badge> : null}>
            {t('webSaleLinking.nav')}
          </Button>
          {canAdmin && (
            <Button component={Link} href="/dashboard/settings/sales" variant="default" size="sm" leftSection={<IconSettings size={16} />}>
              {t('webSalesLedger.settings.nav')}
            </Button>
          )}
          <Button size="sm" leftSection={<IconPlus size={16} />} onClick={() => setAdding(true)}>
            {t('webSalesLedger.page.add')}
          </Button>
        </Group>
      )}
    </Group>
  );

  if (settingsQ.isLoading) {
    return (
      <Stack gap="md" p="md">
        {header}
        <Group justify="center" p="lg">
          <Loader size="sm" />
        </Group>
      </Stack>
    );
  }
  if (settingsQ.isError) {
    return (
      <Stack gap="md" p="md">
        {header}
        <Alert color="red" variant="light" title={t('webSalesLedger.settings.loadFailed')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{readableApiErrorMessage(settingsQ.error)}</Text>
            <Button size="xs" variant="default" onClick={() => settingsQ.refetch()}>
              {t('webSalesLedger.page.retry')}
            </Button>
          </Stack>
        </Alert>
      </Stack>
    );
  }
  if (moduleOff) {
    return (
      <Stack gap="md" p="md">
        {header}
        <SalesModuleOff canChange={canAdmin} />
      </Stack>
    );
  }

  const familyOptions = (familiesQ.data?.groups ?? []).filter((g) => g.key).map((g) => ({ value: g.key, label: g.key }));
  const leadSourceOptions = (leadSourcesQ.data?.groups ?? []).filter((g) => g.key).map((g) => ({ value: g.key, label: g.key }));
  const memberOptions = (teamQ.data ?? []).map((u) => ({ value: u.id, label: u.name }));

  return (
    <Stack gap="md" p="md">
      {header}

      <div className={classes.strip}>
        {tile(
          t('webSalesLedger.tile.totalValue'),
          data ? (
            <MoneyParts value={data.totalValue} currency={data.currency || currency} byCurrency={data.byCurrency} converted={data.converted} />
          ) : (
            '—'
          ),
        )}
        {tile(t('webSalesLedger.tile.count'), data ? data.total : '—')}
        {tile(
          t('webSalesValue.tile.toConfirm'),
          data ? (
            <span>
              {data.missingValue + (data.estimatedValue ?? 0)}
              <Text size="xs" c="dimmed" component="span" display="block">
                {t('webSalesValue.tile.split', { estimated: data.estimatedValue ?? 0, missing: data.missingValue })}
              </Text>
            </span>
          ) : (
            '—'
          ),
          data && data.missingValue + (data.estimatedValue ?? 0) > 0 ? () => setTab('confirm') : undefined,
        )}
        {tile(t('webSalesLedger.tile.unlinked'), data ? data.unlinked : '—', data?.unlinked ? () => setLink('unlinked') : undefined)}
      </div>

      <Stack gap="xs">
        <Group gap="xs" wrap="wrap">
          <TextInput
            leftSection={<IconSearch size={14} />}
            placeholder={t('webSalesLedger.f.search')}
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            w={{ base: '100%', sm: 300 }}
            size="xs"
          />
          <TextInput type="date" size="xs" aria-label={t('webSalesLedger.f.from')} leftSection={<Text size="xs" c="dimmed">{t('webSalesLedger.f.from')}</Text>} leftSectionWidth={44} value={from} onChange={(e) => setFrom(e.currentTarget.value)} w={180} />
          <TextInput type="date" size="xs" aria-label={t('webSalesLedger.f.to')} leftSection={<Text size="xs" c="dimmed">{t('webSalesLedger.f.to')}</Text>} leftSectionWidth={36} value={to} onChange={(e) => setTo(e.currentTarget.value)} w={170} />
          <Chip size="xs" checked={proposedOnly} onChange={setProposedOnly} variant="outline">
            {t('webSalesLedger.f.proposedOnly')}
          </Chip>
        </Group>
        <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="xs">
          <Select size="xs" placeholder={t('webSalesLedger.f.liveSales')} aria-label={t('webSalesLedger.f.status')} clearable data={SALE_STATUSES.map((s) => ({ value: s, label: t(SALE_STATUS[s].label) }))} value={status} onChange={setStatus} />
          <Select size="xs" placeholder={t('webSalesLedger.f.source')} clearable data={SALE_SOURCES.map((s) => ({ value: s, label: sourceLabel(t, s) }))} value={source} onChange={setSource} />
          <Select
            size="xs"
            placeholder={t('webSalesLedger.f.link')}
            clearable
            data={[
              { value: 'linked', label: t('webSalesLedger.f.linked') },
              { value: 'unlinked', label: t('webSalesLedger.f.unlinked') },
            ]}
            value={link}
            onChange={setLink}
          />
          <Select size="xs" placeholder={t('webSalesLedger.f.salesperson')} clearable searchable data={memberOptions} value={salespersonId} onChange={setSalespersonId} />
          <Select size="xs" placeholder={t('webSalesLedger.f.family')} clearable searchable data={familyOptions} value={family} onChange={setFamily} />
          <Select size="xs" placeholder={t('webSalesLedger.f.leadSource')} clearable searchable data={leadSourceOptions} value={leadSource} onChange={setLeadSource} />
        </SimpleGrid>
        {anyFilter && (
          <Group>
            <Anchor component="button" type="button" size="xs" onClick={clearFilters}>
              {t('webSalesLedger.f.clear')}
            </Anchor>
          </Group>
        )}
      </Stack>

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="list">{t('webSalesLedger.page.tabList')}</Tabs.Tab>
          <Tabs.Tab value="totals">{t('webSalesLedger.page.tabTotals')}</Tabs.Tab>
          <Tabs.Tab value="confirm">{t('webSalesValue.tab.toConfirm')}</Tabs.Tab>
        </Tabs.List>
      </Tabs>

      {tab === 'totals' ? (
        <SalesTotalsView filters={filters} currency={currency} />
      ) : tab === 'confirm' ? (
        <SalesValueConfirmList salespersonId={salespersonId || undefined} onOpen={setOpenId} />
      ) : (
        <div className={classes.panel}>
          {listQ.isLoading ? (
            <Group justify="center" p="lg">
              <Loader size="sm" />
            </Group>
          ) : listQ.isError ? (
            <Alert m="sm" color="red" variant="light" title={t('webSalesLedger.page.loadFailed')}>
              <Stack gap="xs" align="flex-start">
                <Text size="sm">{readableApiErrorMessage(listQ.error)}</Text>
                <Button size="xs" variant="default" onClick={() => listQ.refetch()}>
                  {t('webSalesLedger.page.retry')}
                </Button>
              </Stack>
            </Alert>
          ) : rows.length === 0 ? (
            <Stack p="lg" gap={4}>
              <Text size="sm" fw={500}>
                {anyFilter ? t('webSalesLedger.empty.filtered') : t('webSalesLedger.empty.title')}
              </Text>
              {!anyFilter && (
                <Text size="xs" c="dimmed">
                  {t('webSalesLedger.empty.hint')}
                </Text>
              )}
            </Stack>
          ) : (
            <>
              {/* Phone: one card per sale. */}
              <Box hiddenFrom="md">
                {rows.map((s) => {
                  const st = SALE_STATUS[s.status];
                  return (
                    <div key={s.id} className={classes.cardRow} onClick={() => setOpenId(s.id)}>
                      <Group justify="space-between" wrap="nowrap" gap="xs" align="flex-start">
                        <Stack gap={2} style={{ minWidth: 0 }}>
                          <Text size="sm" fw={500} truncate>
                            {customerOf(s)}
                          </Text>
                          <Text size="xs" c="dimmed" truncate>
                            {itemsSummary(t, s.items) || t('webSalesLedger.items.none')}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {saleDay(s.saleDate, locale)} · {sourceLabel(t, s.source)}
                            {s.salespersonDisplayName ? ` · ${s.salespersonDisplayName}` : ''}
                          </Text>
                        </Stack>
                        <Stack gap={4} align="flex-end">
                          <ValueCell s={s} />
                          <Group gap={4}>
                            {s.unlinked && <Badge size="xs" color="orange" variant="light">{t('webSalesLedger.badge.unlinked')}</Badge>}
                            <Badge size="xs" color={st.color} variant="light">{t(st.label)}</Badge>
                          </Group>
                        </Stack>
                      </Group>
                      {s.winState === 'proposed' && s.status !== 'cancelled' && (
                        <Group mt={8} gap="xs">
                          <WonButtons saleId={s.id} size="compact-xs" />
                        </Group>
                      )}
                    </div>
                  );
                })}
              </Box>
              {/* Wider screens: the table. */}
              <Box visibleFrom="md">
                <ScrollArea>
                  <Table miw={980} highlightOnHover verticalSpacing="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{t('webSalesLedger.col.date')}</Table.Th>
                        <Table.Th>{t('webSalesLedger.col.customer')}</Table.Th>
                        <Table.Th>{t('webSalesLedger.col.items')}</Table.Th>
                        <Table.Th className={classes.num}>{t('webSalesLedger.col.value')}</Table.Th>
                        <Table.Th>{t('webSalesLedger.col.status')}</Table.Th>
                        <Table.Th>{t('webSalesLedger.col.source')}</Table.Th>
                        <Table.Th>{t('webSalesLedger.col.salesperson')}</Table.Th>
                        <Table.Th />
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {rows.map((s) => {
                        const st = SALE_STATUS[s.status];
                        return (
                          <Table.Tr key={s.id} className={classes.row} onClick={() => setOpenId(s.id)}>
                            <Table.Td style={{ whiteSpace: 'nowrap' }}>
                              <Text size="sm">{saleDay(s.saleDate, locale)}</Text>
                            </Table.Td>
                            <Table.Td>
                              <Group gap={6} wrap="nowrap">
                                <Stack gap={0} style={{ minWidth: 0 }}>
                                  {s.leadId ? (
                                    <Anchor component={Link} href={`/dashboard/leads/${s.leadId}`} size="sm" onClick={(e) => e.stopPropagation()}>
                                      {customerOf(s)}
                                    </Anchor>
                                  ) : (
                                    <Text size="sm">{customerOf(s)}</Text>
                                  )}
                                  {(s.customerPhone || s.city) && (
                                    <Text size="xs" c="dimmed">
                                      {[s.customerPhone, s.city].filter(Boolean).join(' · ')}
                                    </Text>
                                  )}
                                </Stack>
                                {s.unlinked && <Badge size="xs" color="orange" variant="light">{t('webSalesLedger.badge.unlinked')}</Badge>}
                              </Group>
                            </Table.Td>
                            <Table.Td maw={260}>
                              <Text size="sm" truncate>
                                {itemsSummary(t, s.items) || <span className={classes.muted}>—</span>}
                              </Text>
                            </Table.Td>
                            <Table.Td className={classes.num}>
                              <ValueCell s={s} />
                            </Table.Td>
                            <Table.Td>
                              <Badge size="sm" variant="light" color={st.color}>
                                {t(st.label)}
                              </Badge>
                            </Table.Td>
                            <Table.Td>
                              <Text size="sm" c="dimmed">
                                {sourceLabel(t, s.source)}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="sm">{s.salespersonDisplayName || <span className={classes.muted}>—</span>}</Text>
                            </Table.Td>
                            <Table.Td>{s.winState === 'proposed' && s.status !== 'cancelled' ? <WonButtons saleId={s.id} size="compact-xs" /> : null}</Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Box>
              {data && data.total > PAGE && (
                <Group justify="space-between" p="sm" style={{ borderTop: '1px solid var(--color-border-default)' }}>
                  <Text size="xs" c="dimmed">
                    {t('webSalesLedger.page.showing', { from: offset + 1, to: Math.min(offset + PAGE, data.total), total: data.total })}
                  </Text>
                  <Group gap="xs">
                    <Button size="xs" variant="default" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                      {t('webSalesLedger.page.prev')}
                    </Button>
                    <Button size="xs" variant="default" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
                      {t('webSalesLedger.page.next')}
                    </Button>
                  </Group>
                </Group>
              )}
            </>
          )}
        </div>
      )}

      <SaleDetailDrawer saleId={openId} onClose={() => setOpenId(null)} />
      <SaleEditor opened={adding} onClose={() => setAdding(false)} defaultLeadId={leadId} onSaved={(s) => setOpenId(s.id)} />
    </Stack>
  );
}
