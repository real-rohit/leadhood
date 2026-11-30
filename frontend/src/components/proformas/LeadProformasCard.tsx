'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Badge, Button, Card, Group, Loader, Stack, Table, Text } from '@mantine/core';
import { IconFileInvoice, IconPlus } from '@tabler/icons-react';
import { DocumentsService } from '@/services/documents.service';
import { useT } from '@/i18n/app';
import { ProformaEditor } from './ProformaEditor';
import { PROFORMA_STATUS, formatDay, formatMoney } from './status';

/** Lead page: this lead's proforma invoices and packing lists, and "New proforma invoice". */
export function LeadProformasCard({ leadId }: { leadId: string }) {
  const { t } = useT();
  const [open, setOpen] = useState<{ id?: string | null; isNew?: boolean } | null>(null);
  const listQ = useQuery({
    queryKey: ['proformas', { leadId }],
    queryFn: () => DocumentsService.list({ leadId }),
  });
  const tplQ = useQuery({
    queryKey: ['doc-templates', 'proforma-active'],
    queryFn: () => DocumentsService.templates({ kind: 'proforma', activeOnly: true }),
    staleTime: 60_000,
  });
  const rows = listQ.data || [];
  const noTemplate = tplQ.isSuccess && tplQ.data.length === 0;

  return (
    <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
      <Stack gap="md">
        <Group justify="space-between" align="center">
          <Group gap={6}>
            <IconFileInvoice size={18} color="var(--mantine-color-primary-6)" />
            <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webDocs.cardTitle')}</Text>
          </Group>
          <Button size="xs" leftSection={<IconPlus size={14} />} disabled={noTemplate} onClick={() => setOpen({ isNew: true })}>
            {t('webDocs.newPi')}
          </Button>
        </Group>
        {noTemplate && (
          <Text size="xs" c="dimmed">
            {t('webDocs.noTemplate')}{' '}
            <Anchor component={Link} href="/dashboard/settings/proforma" size="xs">
              {t('webDocs.openSettings')}
            </Anchor>
          </Text>
        )}
        {listQ.isLoading ? (
          <Loader size="sm" />
        ) : rows.length === 0 ? (
          <Text size="xs" c="dimmed">{t('webDocs.noneForLead')}</Text>
        ) : (
          <Table verticalSpacing="xs" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webDocs.number')}</Table.Th>
                <Table.Th>{t('app.status')}</Table.Th>
                <Table.Th style={{ textAlign: 'right' }}>{t('webDocs.total')}</Table.Th>
                <Table.Th style={{ textAlign: 'right' }}>{t('webDocs.balance')}</Table.Th>
                <Table.Th>{t('app.date')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpen({ id: r.id })}>
                  <Table.Td>
                    <Text size="sm" fw={600}>{r.number || t('webDocs.draft')}</Text>
                    {r.kind === 'packing_list' && <Text size="xs" c="dimmed">{t('webDocs.packingList')}</Text>}
                  </Table.Td>
                  <Table.Td>
                    <Badge size="sm" color={PROFORMA_STATUS[r.status].color}>{t(PROFORMA_STATUS[r.status].label)}</Badge>
                  </Table.Td>
                  <Table.Td style={{ textAlign: 'right' }}>{r.kind === 'proforma' ? formatMoney(r.grandTotal, r.currency) : ''}</Table.Td>
                  <Table.Td style={{ textAlign: 'right' }}>{r.kind === 'proforma' ? formatMoney(r.balance, r.currency) : ''}</Table.Td>
                  <Table.Td>{formatDay(r.issueDate || r.createdAt)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
      {open && (
        <ProformaEditor
          opened
          onClose={() => setOpen(null)}
          proformaId={open.id || null}
          leadId={open.isNew ? leadId : null}
        />
      )}
    </Card>
  );
}
