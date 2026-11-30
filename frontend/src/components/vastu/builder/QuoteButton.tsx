'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Button, Group, Modal, Select, Stack, Table, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconFileInvoice } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { api } from '@/utils/api';
import { DocumentsService, type ProformaItem } from '@/services/documents.service';
import type { FlooringGroup, Rates } from '../lib';

type LeadRow = { id: string; name?: string | null; phone?: string | null };

type Props = {
  flooring: FlooringGroup[];
  rates: Rates;
  /** Catalog product id per stone name (stones picked from the catalog in 3D). */
  stoneIds: Record<string, string>;
  projectName: string;
};

/**
 * Stone flooring of the BOQ → a proforma draft for a lead: one line per stone (order sq ft with wastage, the rate
 * from the cost table, linked to the catalog product when the stone came from it), then the proforma opens to
 * finish and send.
 */
export function QuoteButton({ flooring, rates, stoneIds, projectName }: Props) {
  const { t } = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [search] = useDebouncedValue(q.trim(), 300);
  const [leadId, setLeadId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const leads = useQuery({
    queryKey: ['vastu', 'quote-leads', search],
    queryFn: () => api.get<{ items: LeadRow[] }>('/leads', { search: search || undefined, limit: 20 }),
    enabled: open,
    staleTime: 60_000,
  });
  const stones = flooring.filter(f => f.stone && f.orderSqft > 0);
  const items: ProformaItem[] = stones.map(f => ({
    productId: stoneIds[f.stone] ?? null,
    description: `${f.stone} — ${projectName} (${f.rooms.slice(0, 3).join(', ')}${f.rooms.length > 3 ? ` +${f.rooms.length - 3}` : ''})`,
    qty: f.orderSqft,
    unit: 'sqft',
    rate: rates.stone[f.stone] ?? rates.stoneDefault,
  }));

  const make = async () => {
    if (!leadId || !items.length) return;
    setBusy(true); setError('');
    try {
      const pre = await DocumentsService.prefill(leadId);
      const doc = await DocumentsService.create({ leadId, templateId: pre.templateId, data: { ...pre.data, items } });
      router.push(`/dashboard/proformas?open=${doc.id}`);
    } catch (e) {
      setError((e as Error).message || t('webVastu.bt.quoteFailed'));
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="xs" variant="light" leftSection={<IconFileInvoice size={14} />} disabled={!stones.length} onClick={() => setOpen(true)}>
        {t('webVastu.bt.quoteBtn')}
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webVastu.bt.quoteTitle')} centered size="lg">
        <Stack gap="sm">
          <Select searchable clearable label={t('webVastu.bt.quoteLead')} placeholder={t('webVastu.bt.quoteLeadHint')}
            searchValue={q} onSearchChange={setQ} value={leadId} onChange={setLeadId} filter={({ options }) => options}
            nothingFoundMessage={leads.isFetching ? '…' : t('webVastu.bt.quoteNoLead')}
            data={(leads.data?.items ?? []).map(l => ({ value: l.id, label: [l.name, l.phone].filter(Boolean).join(' · ') || l.id }))} />
          <Table withTableBorder fz="xs">
            <Table.Thead>
              <Table.Tr><Table.Th>{t('webVastu.bt.quoteStone')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.quoteQty')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.quoteRate')}</Table.Th></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {stones.map((f, i) => (
                <Table.Tr key={f.stone}>
                  <Table.Td>{f.stone}{stoneIds[f.stone] ? '' : ` (${t('webVastu.bt.quoteNotCatalog')})`}</Table.Td>
                  <Table.Td ta="right">{f.orderSqft.toLocaleString('en-IN')} sq ft</Table.Td>
                  <Table.Td ta="right">₹{items[i].rate.toLocaleString('en-IN')}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Text size="xs" c="dimmed">{t('webVastu.bt.quoteHelp')}</Text>
          {error && <Text size="xs" c="red">{error}</Text>}
          <Group justify="flex-end">
            <Button leftSection={<IconFileInvoice size={14} />} disabled={!leadId} loading={busy} onClick={() => void make()}>{t('webVastu.bt.quoteMake')}</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
