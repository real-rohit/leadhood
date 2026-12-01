'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Group, Loader, Modal, Stack, Table, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEdit, IconEye, IconLink, IconPlus, IconSend } from '@tabler/icons-react';
import { DocumentsService, type ProformaListRow } from '@/services/documents.service';
import { useT } from '@/i18n/app';
import { ProformaEditor } from './ProformaEditor';
import { PROFORMA_STATUS, formatDay, formatMoney } from './status';

const SENDABLE = new Set(['approved', 'sent', 'viewed', 'accepted']);

type Props = {
  opened: boolean;
  /** PIs or packing lists of this lead (two separate buttons in the composer). */
  kind?: 'proforma' | 'packing_list';
  onClose: () => void;
  leadId: string | null;
  conversationId: string;
  providerInstanceId?: string | null;
  onSent?: () => void;
};

/** Inbox composer: this chat's lead's PIs (or packing lists) — send one here, open it, or make a new one. */
export function InboxProformaModal({ opened, kind = 'proforma', onClose, leadId, conversationId, providerInstanceId, onSent }: Props) {
  const packing = kind === 'packing_list';
  const { t } = useT();
  const qc = useQueryClient();
  const [editor, setEditor] = useState<{ id?: string | null; isNew?: boolean } | null>(null);
  const listQ = useQuery({
    queryKey: ['proformas', { leadId }],
    queryFn: () => DocumentsService.list({ leadId: leadId! }),
    enabled: opened && !!leadId,
  });
  const send = useMutation({
    mutationFn: (id: string) =>
      DocumentsService.send(id, { conversationId, providerInstanceId: providerInstanceId || undefined }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webDocs.sentOk') });
      qc.invalidateQueries({ queryKey: ['proformas'] });
      onSent?.();
      onClose();
    },
    onError: (e: unknown) => {
      const m = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
      notifications.show({ color: 'red', message: typeof m === 'string' ? m : t('webDocs.inboxSendFailed') });
    },
  });

  const rows = (listQ.data || []).filter((r) => r.kind === kind && r.status !== 'revised' && r.status !== 'cancelled');
  // Packing lists made without a customer: look at one first, then link it to this chat's lead.
  const unlinkedQ = useQuery({
    queryKey: ['proformas', { kind: 'packing_list', unlinked: true }],
    queryFn: () => DocumentsService.list({ kind: 'packing_list', unlinked: true, limit: 30 }),
    enabled: opened && packing && !!leadId,
  });
  const unlinked = (unlinkedQ.data || []).filter((r) => r.status !== 'revised' && r.status !== 'cancelled');
  const [viewing, setViewing] = useState<{ row: ProformaListRow; html: string } | null>(null);
  const view = useMutation({
    mutationFn: async (row: ProformaListRow) => ({ row, html: (await DocumentsService.preview(row.id)).html }),
    onSuccess: (v) => setViewing(v),
    onError: (e: any) => notifications.show({ color: 'red', message: e?.message || String(e) }),
  });
  const link = useMutation({
    mutationFn: (id: string) => DocumentsService.linkCustomer(id, { leadId: leadId! }),
    onSuccess: (res) => {
      notifications.show({ color: 'green', message: t('webDocs.linkDone', { name: res.found ? res.leadName : '' }) });
      setViewing(null);
      qc.invalidateQueries({ queryKey: ['proformas'] });
    },
    onError: (e: any) => notifications.show({ color: 'red', message: e?.message || String(e) }),
  });
  const headerText = (h?: Record<string, string> | null) =>
    Object.entries(h || {})
      .filter(([, v]) => String(v || '').trim())
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ');
  // A new packing list for this lead is made first, then opened (the editor makes new PIs itself).
  const newPacking = useMutation({
    mutationFn: () => DocumentsService.createPackingList({ leadId: leadId! }),
    onSuccess: (p) => setEditor({ id: p.id }),
    onError: (e: any) => notifications.show({ color: 'red', message: e?.message || String(e) }),
  });
  const statusBadge = (r: ProformaListRow) => {
    const st = PROFORMA_STATUS[r.status] || PROFORMA_STATUS.draft;
    return (
      <Badge size="sm" variant="light" color={st.color}>
        {t(st.label)}
      </Badge>
    );
  };

  return (
    <>
      <Modal opened={opened && !editor && !viewing} onClose={onClose} title={t(packing ? 'webDocs.inboxPackingTitle' : 'webDocs.inboxTitle')} size="lg">
        {!leadId ? (
          <Text size="sm" c="dimmed">
            {t('webDocs.inboxNoLead')}
          </Text>
        ) : (
          <Stack gap="sm">
            <Group justify="space-between">
              <Text size="sm" c="dimmed">
                {t(packing ? 'webDocs.inboxPackingHint' : 'webDocs.inboxHint')}
              </Text>
              <Button
                size="xs"
                leftSection={<IconPlus size={14} />}
                loading={newPacking.isPending}
                onClick={() => (packing ? newPacking.mutate() : setEditor({ isNew: true }))}
              >
                {t(packing ? 'webDocs.newPackingList' : 'webDocs.newPi')}
              </Button>
            </Group>
            {listQ.isLoading ? (
              <Loader size="sm" />
            ) : rows.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t(packing ? 'webDocs.noPackingForLead' : 'webDocs.noneForLead')}
              </Text>
            ) : (
              <Table verticalSpacing="xs" highlightOnHover>
                <Table.Tbody>
                  {rows.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Text size="sm" fw={600}>
                          {r.number || t('webDocs.draft')}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {formatDay(r.createdAt)}
                        </Text>
                      </Table.Td>
                      <Table.Td>{statusBadge(r)}</Table.Td>
                      <Table.Td ta="right">
                        {r.kind === 'proforma'
                          ? formatMoney(Number(r.grandTotal), r.currency)
                          : [r.pieces != null ? `${r.pieces} pcs` : '', r.netArea != null ? `${Number(r.netArea).toFixed(2)} ${r.areaUnit || ''}` : '']
                              .filter(Boolean)
                              .join(' · ')}
                      </Table.Td>
                      <Table.Td>
                        <Group gap={6} justify="flex-end" wrap="nowrap">
                          <Button
                            size="compact-xs"
                            variant="default"
                            leftSection={<IconEdit size={12} />}
                            onClick={() => setEditor({ id: r.id })}
                          >
                            {t('webDocs.inboxOpen')}
                          </Button>
                          {SENDABLE.has(r.status) && (
                            <Button
                              size="compact-xs"
                              leftSection={<IconSend size={12} />}
                              loading={send.isPending && send.variables === r.id}
                              onClick={() => send.mutate(r.id)}
                            >
                              {t('webDocs.inboxSendHere')}
                            </Button>
                          )}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            {packing && unlinked.length > 0 && (
              <Stack gap={4} mt="sm">
                <Text size="sm" fw={600}>
                  {t('webDocs.unlinkedTitle')}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webDocs.unlinkedHint')}
                </Text>
                <Table verticalSpacing="xs" highlightOnHover>
                  <Table.Tbody>
                    {unlinked.map((r) => (
                      <Table.Tr key={r.id}>
                        <Table.Td>
                          <Text size="sm" fw={600}>
                            {r.number || t('webDocs.draft')}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {[formatDay(r.createdAt), headerText(r.packingHeader)].filter(Boolean).join(' · ')}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          {[r.pieces != null ? `${r.pieces} pcs` : '', r.netArea != null ? `${Number(r.netArea).toFixed(2)} ${r.areaUnit || ''}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </Table.Td>
                        <Table.Td>
                          <Group justify="flex-end">
                            <Button
                              size="compact-xs"
                              variant="default"
                              leftSection={<IconEye size={12} />}
                              loading={view.isPending && view.variables?.id === r.id}
                              onClick={() => view.mutate(r)}
                            >
                              {t('webDocs.unlinkedView')}
                            </Button>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Stack>
            )}
          </Stack>
        )}
      </Modal>
      <Modal
        opened={!!viewing}
        onClose={() => setViewing(null)}
        size="xl"
        title={t('webDocs.unlinkedViewTitle', { number: viewing?.row.number || t('webDocs.draft') })}
      >
        {viewing && (
          <Stack gap="sm">
            <iframe
              title="packing-preview"
              srcDoc={viewing.html}
              style={{ width: '100%', height: '65vh', border: '1px solid var(--color-border-default)', background: 'var(--color-bg-card)' }}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setViewing(null)}>
                {t('webDocs.unlinkedNotThis')}
              </Button>
              <Button leftSection={<IconLink size={14} />} loading={link.isPending} onClick={() => link.mutate(viewing.row.id)}>
                {t('webDocs.unlinkedLinkHere')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
      {editor && leadId && (
        <ProformaEditor
          opened
          onClose={() => {
            setEditor(null);
            qc.invalidateQueries({ queryKey: ['proformas'] });
          }}
          proformaId={editor.id || null}
          leadId={editor.isNew ? leadId : null}
          conversationId={conversationId}
          providerInstanceId={providerInstanceId}
          onSent={onSent}
        />
      )}
    </>
  );
}
