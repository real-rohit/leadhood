'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Menu,
  Modal,
  ScrollArea,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconFileSpreadsheet, IconLink, IconPackage, IconPlus, IconSearch } from '@tabler/icons-react';
import { DocumentsService, downloadPackingCsv, downloadProformaPdf, type ProformaListRow } from '@/services/documents.service';
import { ProformaEditor } from '@/components/proformas/ProformaEditor';
import { PROFORMA_STATUS, formatDay } from '@/components/proformas/status';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';

/**
 * Packing lists on their own page (like Proforma invoices): every list the member can see, its PDF,
 * and its customer. Lists made from a WhatsApp group photo without a phone number are linked here
 * to a lead by phone, or a new lead is made.
 */
export default function PackingListsPage() {
  const { t } = useT();
  const { canNav } = usePermissions();
  const allowed = canNav('packing-lists');
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [debouncedQ] = useDebouncedValue(q, 300);
  const [openId, setOpenId] = useState<string | null>(null);
  const [linkRow, setLinkRow] = useState<ProformaListRow | null>(null);

  const listQ = useQuery({
    queryKey: ['proformas', { kind: 'packing_list', q: debouncedQ }],
    queryFn: () => DocumentsService.list({ kind: 'packing_list', q: debouncedQ || undefined, limit: 200 }),
    enabled: allowed,
  });
  const rows = listQ.data || [];
  const formatsQ = useQuery({
    queryKey: ['document-templates', 'packing_list'],
    queryFn: () => DocumentsService.templates({ kind: 'packing_list', activeOnly: true }),
  });
  const formats = formatsQ.data || [];
  const newPacking = useMutation({
    mutationFn: (templateId: string) => DocumentsService.createPackingList({ templateId }),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['proformas'] });
      setOpenId(p.id);
    },
    onError: (e: any) => notifications.show({ color: 'red', message: e?.message || String(e) }),
  });

  const download = (r: ProformaListRow) =>
    downloadProformaPdf(r.id, `Packing-list-${(r.number || 'draft').replace(/[^a-zA-Z0-9-]/g, '_')}.pdf`).catch((e) =>
      notifications.show({ color: 'red', message: e?.message || String(e) }),
    );
  const downloadCsv = (r: ProformaListRow) =>
    downloadPackingCsv(r.id, `Packing-list-${(r.number || 'draft').replace(/[^a-zA-Z0-9-]/g, '_')}.csv`).catch((e) =>
      notifications.show({ color: 'red', message: e?.message || String(e) }),
    );
  const headerText = (h?: Record<string, string> | null) =>
    Object.entries(h || {})
      .filter(([, v]) => String(v || '').trim())
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ');

  if (!allowed) {
    return (
      <Stack p="md">
        <Text c="dimmed">{t('webDocs.packingNoAccess')}</Text>
      </Stack>
    );
  }

  return (
    <Stack gap="md" p="md">
      <Group gap="sm">
        <IconPackage size={24} />
        <Title order={3}>{t('webDocs.packingPageTitle')}</Title>
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <Button
              ml="auto"
              size="xs"
              leftSection={<IconPlus size={14} />}
              loading={newPacking.isPending}
              disabled={!formats.length}
              title={formats.length ? undefined : t('webMore.groups.packNoFormats')}
            >
              {t('webDocs.newPackingList')}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {formats.map((f) => (
              <Menu.Item key={f.id} onClick={() => newPacking.mutate(f.id)}>
                {f.name}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </Group>
      <Text size="sm" c="dimmed">
        {t('webDocs.packingPageHelp')}
      </Text>
      <TextInput
        leftSection={<IconSearch size={14} />}
        placeholder={t('webDocs.packingSearchHint')}
        value={q}
        onChange={(e) => setQ(e.currentTarget.value)}
        w={{ base: '100%', sm: 420 }}
      />
      <Card withBorder padding={0}>
        {listQ.isLoading ? (
          <Group p="lg" justify="center">
            <Loader />
          </Group>
        ) : rows.length === 0 ? (
          <Text p="lg" c="dimmed" size="sm">
            {t('webDocs.packingEmpty')}
          </Text>
        ) : (
          <ScrollArea>
            <Table miw={1000} highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webDocs.number')}</Table.Th>
                  <Table.Th>{t('webDocs.packingCustomer')}</Table.Th>
                  <Table.Th>{t('webDocs.packingDetails')}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{t('webDocs.packingPcs')}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{t('webDocs.packingNet')}</Table.Th>
                  <Table.Th>{t('app.status')}</Table.Th>
                  <Table.Th>{t('webDocs.created')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => {
                  const st = PROFORMA_STATUS[r.status] || PROFORMA_STATUS.draft;
                  return (
                    <Table.Tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(r.id)}>
                      <Table.Td>
                        <Text size="sm" fw={600} style={{ whiteSpace: 'nowrap' }}>
                          {r.number || t('webDocs.st.draft')}
                        </Text>
                      </Table.Td>
                      <Table.Td onClick={(e) => e.stopPropagation()}>
                        {r.leadId ? (
                          <Stack gap={0}>
                            <Anchor component={Link} href={`/dashboard/leads/${r.leadId}`} size="sm">
                              {r.leadName || r.buyerName}
                            </Anchor>
                            {r.buyerPhone && (
                              <Text size="xs" c="dimmed">
                                {r.buyerPhone}
                              </Text>
                            )}
                          </Stack>
                        ) : (
                          <Stack gap={4} align="flex-start">
                            {(r.buyerName || r.buyerPhone) && (
                              <Text size="xs" c="dimmed">
                                {[r.buyerName, r.buyerPhone].filter(Boolean).join(' · ')}
                              </Text>
                            )}
                            <Button size="compact-xs" variant="light" leftSection={<IconLink size={12} />} onClick={() => setLinkRow(r)}>
                              {t('webDocs.linkCustomer')}
                            </Button>
                          </Stack>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed" lineClamp={2}>
                          {headerText(r.packingHeader)}
                        </Text>
                      </Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{r.pieces ?? '—'}</Table.Td>
                      <Table.Td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {r.netArea != null ? `${Number(r.netArea).toFixed(2)} ${r.areaUnit || ''}` : '—'}
                      </Table.Td>
                      <Table.Td>
                        <Badge color={st.color} variant="light" style={{ maxWidth: 'none', overflow: 'visible' }} styles={{ label: { overflow: 'visible', textOverflow: 'clip' } }}>
                          {t(st.label)}
                        </Badge>
                      </Table.Td>
                      <Table.Td style={{ whiteSpace: 'nowrap' }}>{formatDay(r.createdAt)}</Table.Td>
                      <Table.Td onClick={(e) => e.stopPropagation()}>
                        <Group gap={2} wrap="nowrap">
                          {r.hasPdf && (
                            <Tooltip label={t('webDocs.downloadPdf')}>
                              <ActionIcon variant="subtle" onClick={() => download(r)} aria-label={t('webDocs.downloadPdf')}>
                                <IconDownload size={16} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                          <Tooltip label={t('webDocs.downloadCsv')}>
                            <ActionIcon variant="subtle" onClick={() => downloadCsv(r)} aria-label={t('webDocs.downloadCsv')}>
                              <IconFileSpreadsheet size={16} />
                            </ActionIcon>
                          </Tooltip>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>
      {linkRow && (
        <LinkCustomerModal
          row={linkRow}
          onClose={() => setLinkRow(null)}
          onDone={() => {
            setLinkRow(null);
            qc.invalidateQueries({ queryKey: ['proformas'] });
          }}
        />
      )}
      {openId && <ProformaEditor opened onClose={() => setOpenId(null)} proformaId={openId} />}
    </Stack>
  );
}

/** Phone → the lead with that number; none has it → offer to make a new lead with a name. */
function LinkCustomerModal({ row, onClose, onDone }: { row: ProformaListRow; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const [phone, setPhone] = useState(row.buyerPhone || '');
  const [name, setName] = useState(row.buyerName || '');
  const [notFound, setNotFound] = useState(false);
  const link = useMutation({
    mutationFn: (create: boolean) => DocumentsService.linkCustomer(row.id, { phone: phone.trim(), name: name.trim() || undefined, create }),
    onSuccess: (res) => {
      if (!res.found) {
        setNotFound(true);
        return;
      }
      notifications.show({
        color: 'primary',
        message: res.createdLead ? t('webDocs.linkCreated', { name: res.leadName }) : t('webDocs.linkDone', { name: res.leadName }),
      });
      onDone();
    },
    onError: (e: any) => notifications.show({ color: 'red', message: e?.message || String(e) }),
  });
  return (
    <Modal opened onClose={onClose} title={t('webDocs.linkCustomerTitle', { number: row.number || t('webDocs.st.draft') })}>
      <Stack gap="sm">
        <TextInput
          label={t('webDocs.linkPhone')}
          placeholder="98290 12345"
          value={phone}
          onChange={(e) => {
            setPhone(e.currentTarget.value);
            setNotFound(false);
          }}
          data-autofocus
        />
        {notFound && (
          <>
            <Text size="sm">{t('webDocs.linkNoLead')}</Text>
            <TextInput label={t('webDocs.linkName')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
          </>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          {notFound ? (
            <Button loading={link.isPending} disabled={!name.trim()} onClick={() => link.mutate(true)}>
              {t('webDocs.linkCreateLead')}
            </Button>
          ) : (
            <Button loading={link.isPending} disabled={phone.replace(/\D/g, '').length < 10} onClick={() => link.mutate(false)}>
              {t('webDocs.linkFind')}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
