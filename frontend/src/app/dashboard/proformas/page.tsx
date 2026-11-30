'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  Anchor,
  Badge,
  Card,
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
import { IconFileInvoice, IconSearch } from '@tabler/icons-react';
import { DocumentsService, type DocumentKind } from '@/services/documents.service';
import { ProformaEditor } from '@/components/proformas/ProformaEditor';
import { PROFORMA_STATUS, STATUS_FILTERS, formatDay, formatMoney } from '@/components/proformas/status';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

/** Every proforma invoice / packing list the member can see (agents: their leads). */
export default function ProformasPage() {
  const { t } = useT();
  const [status, setStatus] = useState<string | null>(null);
  // Packing lists have their own page (and page access).
  const kind = 'proforma';
  const [q, setQ] = useState('');
  const [debouncedQ] = useDebouncedValue(q, 300);
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<string | null>('list');
  useMcpHintsTab(tab);

  // Approval tasks and notifications link here with ?open=<id>.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('open');
    if (id) setOpenId(id);
  }, []);

  const listQ = useQuery({
    queryKey: ['proformas', { status, kind, q: debouncedQ }],
    queryFn: () =>
      DocumentsService.list({
        status: status || undefined,
        kind: (kind as DocumentKind) || undefined,
        q: debouncedQ || undefined,
        limit: 200,
      }),
  });
  const rows = listQ.data || [];

  return (
    <Stack gap="md" p="md">
      <Group gap="sm">
        <IconFileInvoice size={24} />
        <Title order={3}>{t('webDocs.pageTitle')}</Title>
      </Group>
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="list">{t('webDocs.tabList')}</Tabs.Tab>
          <Tabs.Tab value="report">{t('webDocs.tabReport')}</Tabs.Tab>
        </Tabs.List>
      </Tabs>
      {tab === 'report' ? (
        <ProformaReportView />
      ) : (
      <>
      <Group gap="sm" wrap="wrap">
        <TextInput
          leftSection={<IconSearch size={14} />}
          placeholder={t('webDocs.searchHint')}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          w={280}
        />
        <Select
          placeholder={t('app.status')}
          clearable
          data={STATUS_FILTERS.map((s) => ({
            value: s,
            label: s === 'pending_approval' ? t('webDocs.needsApproval') : t(PROFORMA_STATUS[s].label),
          }))}
          value={status}
          onChange={setStatus}
          w={200}
        />
      </Group>
      <Card withBorder padding={0}>
        {listQ.isLoading ? (
          <Group p="lg" justify="center">
            <Loader />
          </Group>
        ) : rows.length === 0 ? (
          <Stack p="lg" gap={4}>
            <Text c="dimmed" size="sm">{t('webDocs.emptyList')}</Text>
            {!q && !status && <Text c="dimmed" size="xs">{t('webDocs.emptyListHint')}</Text>}
          </Stack>
        ) : (
          <ScrollArea>
            <Table miw={1000} highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webDocs.number')}</Table.Th>
                  <Table.Th>{t('webDocs.buyerName')}</Table.Th>
                  <Table.Th>{t('webDocs.lead')}</Table.Th>
                  <Table.Th>{t('app.status')}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{t('webDocs.total')}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{t('webDocs.received')}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{t('webDocs.balance')}</Table.Th>
                  <Table.Th>{t('webDocs.validTill')}</Table.Th>
                  <Table.Th>{t('webDocs.created')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => {
                  const st = PROFORMA_STATUS[r.status];
                  const money = r.kind === 'proforma';
                  return (
                    <Table.Tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(r.id)}>
                      <Table.Td>
                        {r.number ? (
                          <Text size="sm" fw={600}>{r.number}</Text>
                        ) : (
                          <Text size="sm" c="dimmed" title={t('webDocs.draft')}>—</Text>
                        )}
                        {r.kind === 'packing_list' && <Text size="xs" c="dimmed">{t('webDocs.packingList')}</Text>}
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{r.buyerName || ''}</Text>
                        {r.firmName && (
                          <Text size="xs" c="dimmed">
                            {r.firmName}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td onClick={(e) => e.stopPropagation()}>
                        {r.leadId ? (
                          <Anchor component={Link} href={`/dashboard/leads/${r.leadId}`} size="sm">
                            {r.leadName || t('webDocs.lead')}
                          </Anchor>
                        ) : null}
                      </Table.Td>
                      <Table.Td>
                        <Badge size="sm" color={st.color}>{t(st.label)}</Badge>
                      </Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{money ? formatMoney(r.grandTotal, r.currency) : ''}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{money ? formatMoney(r.receivedTotal, r.currency) : ''}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{money ? formatMoney(r.balance, r.currency) : ''}</Table.Td>
                      <Table.Td>{formatDay(r.validUntil) || <Text span size="sm" c="dimmed">—</Text>}</Table.Td>
                      <Table.Td>{formatDay(r.createdAt)}</Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>
      </>
      )}
      {openId && <ProformaEditor opened onClose={() => setOpenId(null)} proformaId={openId} />}
    </Stack>
  );
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Counts and money of PIs made in a date range: totals, by status, agent and firm. */
function ProformaReportView() {
  const { t } = useT();
  const now = new Date();
  const [from, setFrom] = useState(isoDay(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(isoDay(now));
  const repQ = useQuery({
    queryKey: ['proformas-report', from, to],
    queryFn: () => DocumentsService.report(from, to),
    enabled: !!from && !!to,
  });
  const r = repQ.data;
  const tile = (label: string, value: React.ReactNode) => (
    <Card withBorder padding="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="lg">
        {value}
      </Text>
    </Card>
  );
  const right = { textAlign: 'right' as const };
  return (
    <Stack gap="md">
      <Group gap="sm">
        <TextInput type="date" label={t('webDocs.reportFrom')} value={from} onChange={(e) => setFrom(e.currentTarget.value)} w={170} />
        <TextInput type="date" label={t('webDocs.reportTo')} value={to} onChange={(e) => setTo(e.currentTarget.value)} w={170} />
      </Group>
      {repQ.isLoading ? (
        <Loader />
      ) : !r || r.totals.count === 0 ? (
        <Text c="dimmed" size="sm">
          {t('webDocs.rNone')}
        </Text>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }}>
            {tile(t('webDocs.rCount'), r.totals.count)}
            {tile(t('webDocs.rSent'), r.totals.sent)}
            {tile(t('webDocs.rAccepted'), r.totals.accepted)}
            {tile(t('webDocs.rRejected'), r.totals.rejected)}
            {tile(t('webDocs.rPending'), r.totals.pendingApproval)}
            {tile(t('webDocs.rValue'), formatMoney(r.totals.value))}
            {tile(t('webDocs.rAcceptedValue'), formatMoney(r.totals.acceptedValue))}
            {tile(t('webDocs.rReceived'), formatMoney(r.totals.received))}
            {tile(t('webDocs.rBalance'), formatMoney(r.totals.balance))}
            {tile(t('webDocs.rConversion'), `${Math.round(r.totals.conversionPct)}%`)}
          </SimpleGrid>
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <Card withBorder padding="sm">
              <Text fw={600} size="sm" mb="xs">
                {t('webDocs.rByStatus')}
              </Text>
              <Table verticalSpacing={4}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webDocs.rStatus')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rCount')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rValue')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {r.byStatus.map((x) => {
                    const st = PROFORMA_STATUS[x.status] || PROFORMA_STATUS.draft;
                    return (
                      <Table.Tr key={x.status}>
                        <Table.Td>
                          <Badge size="sm" variant="light" color={st.color}>
                            {t(st.label)}
                          </Badge>
                        </Table.Td>
                        <Table.Td style={right}>{x.count}</Table.Td>
                        <Table.Td style={right}>{formatMoney(x.value)}</Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Card>
            <Card withBorder padding="sm">
              <Text fw={600} size="sm" mb="xs">
                {t('webDocs.rByFirm')}
              </Text>
              <Table verticalSpacing={4}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webDocs.rFirm')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rCount')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rValue')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rAcceptedValue')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {r.byFirm.map((x, i) => (
                    <Table.Tr key={`${x.firmName}-${i}`}>
                      <Table.Td>{x.firmName || '—'}</Table.Td>
                      <Table.Td style={right}>{x.count}</Table.Td>
                      <Table.Td style={right}>{formatMoney(x.value)}</Table.Td>
                      <Table.Td style={right}>{formatMoney(x.acceptedValue)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Card>
          </SimpleGrid>
          <Card withBorder padding="sm">
            <Text fw={600} size="sm" mb="xs">
              {t('webDocs.rByAgent')}
            </Text>
            <ScrollArea>
              <Table miw={720} verticalSpacing={4}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webDocs.rAgent')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rCount')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rSent')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rAccepted')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rValue')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rAcceptedValue')}</Table.Th>
                    <Table.Th style={right}>{t('webDocs.rReceived')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {r.byAgent.map((x, i) => (
                    <Table.Tr key={x.userId || i}>
                      <Table.Td>{x.name || '—'}</Table.Td>
                      <Table.Td style={right}>{x.count}</Table.Td>
                      <Table.Td style={right}>{x.sent}</Table.Td>
                      <Table.Td style={right}>{x.accepted}</Table.Td>
                      <Table.Td style={right}>{formatMoney(x.value)}</Table.Td>
                      <Table.Td style={right}>{formatMoney(x.acceptedValue)}</Table.Td>
                      <Table.Td style={right}>{formatMoney(x.received)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          </Card>
        </>
      )}
    </Stack>
  );
}
