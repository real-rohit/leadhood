'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Alert,
  Autocomplete,
  Badge,
  Button,
  Card,
  Checkbox,
  Divider,
  FileInput,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Popover,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { api } from '@/utils/api';
import {
  IconBox,
  IconBuildingFactory2,
  IconCheck,
  IconCopy,
  IconDots,
  IconDownload,
  IconEye,
  IconFileInvoice,
  IconPlus,
  IconSearch,
  IconSend,
  IconTrash,
} from '@tabler/icons-react';
import {
  DocumentsService,
  downloadProformaPdf,
  type DocumentTemplate,
  type PackingRow,
  type PackingSourceItem,
  type PackingUnits,
  type Proforma,
  type ProformaData,
  type ProformaItem,
  type ProformaTotals,
} from '@/services/documents.service';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppT } from '@/i18n/app';
import { PROFORMA_STATUS, formatDay, formatMoney } from './status';
import {
  GST_STATE_OPTIONS,
  PACKING_UNIT_PRESETS,
  computeTotals,
  packingRowArea,
  packingSummary,
  packingAreaFix,
  packingUnitsFor,
  rowPieces,
  unitPresetKey,
  convertPackingRows,
} from './proforma-calc';

const EDITABLE = ['draft', 'pending_approval', 'approved'];
const DEFAULT_PACKING_HEADER = ['Vehicle No.', 'LR / Bilty No.', 'Transporter', 'E-way bill No.'];
const PAYMENT_MODES = ['bank', 'upi', 'cash', 'cheque', 'tt', 'other'];

type Props = {
  opened: boolean;
  onClose: () => void;
  /** Open an existing document… */
  proformaId?: string | null;
  /** …or start a new PI for this lead. */
  leadId?: string | null;
  /** Inbox: send into this chat (and WhatsApp number) instead of the lead's default chat. */
  conversationId?: string | null;
  providerInstanceId?: string | null;
  /** Inbox: refresh the chat after a send. */
  onSent?: () => void;
};

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);

function errorText(e: unknown, t: AppT): { message: string; errors: string[] } {
  const err = e as { message?: string; response?: { data?: { errors?: unknown } } };
  const errors = Array.isArray(err?.response?.data?.errors) ? (err.response!.data!.errors as string[]) : [];
  return { message: err?.message || t('app.failed'), errors };
}

export function ProformaEditor({ opened, onClose, proformaId, leadId, conversationId, providerInstanceId, onSent }: Props) {
  const { t } = useT();
  const qc = useQueryClient();
  const { userProfile } = useAuthStore();
  const isAdmin = !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(String(userProfile?.role || ''));
  // Managers approve their team's PIs too.
  const [pid, setPid] = useState<string | null>(proformaId || null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [data, setData] = useState<ProformaData | null>(null);
  const [dirty, setDirty] = useState(false);
  const [fixList, setFixList] = useState<string[]>([]);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'accept' | 'reject' | 'cancel' | 'rejectApproval' | 'send'>(null);

  useEffect(() => {
    if (opened) {
      setPid(proformaId || null);
      setDirty(false);
      setFixList([]);
    }
  }, [opened, proformaId]);

  const templatesQ = useQuery({
    queryKey: ['doc-templates'],
    queryFn: () => DocumentsService.templates(),
    enabled: opened,
  });
  const settingsQ = useQuery({ queryKey: ['doc-settings'], queryFn: DocumentsService.settings, enabled: opened });
  const piQ = useQuery({
    queryKey: ['proforma', pid],
    queryFn: () => DocumentsService.get(pid!),
    enabled: opened && !!pid,
  });
  const pi = piQ.data;

  useEffect(() => {
    if (pi) {
      setData(JSON.parse(JSON.stringify(pi.data)));
      setDirty(false);
    }
  }, [pi]);

  const template: DocumentTemplate | undefined = useMemo(
    () => templatesQ.data?.find((x) => x.id === (pi?.templateId || templateId)),
    [templatesQ.data, pi?.templateId, templateId],
  );
  const cfg = template?.config;
  const approval = cfg?.approval;
  const canApprove =
    isAdmin ||
    (String(userProfile?.role || '') === 'manager' && approval?.managersCanApprove !== false) ||
    (!!userProfile?.id && !!approval?.approverUserIds?.includes(userProfile.id));
  const proformaTemplates = (templatesQ.data || []).filter((x) => x.kind === 'proforma' && x.isActive);

  const refresh = (next?: Proforma) => {
    if (next) qc.setQueryData(['proforma', next.id], next);
    qc.invalidateQueries({ queryKey: ['proformas'] });
    if (next && next.id !== pid) setPid(next.id);
  };

  const run = useMutation({
    mutationFn: async (fn: () => Promise<Proforma | void>) => fn(),
    onSuccess: (next) => {
      setFixList([]);
      if (next) refresh(next);
    },
    onError: (e) => {
      const { message, errors } = errorText(e, t);
      setFixList(errors);
      notifications.show({ color: 'red', message });
    },
  });

  const create = (tid: string) =>
    run.mutate(async () => {
      setTemplateId(tid);
      return DocumentsService.create({ leadId: leadId!, templateId: tid });
    });

  const saveFirst = async () => {
    if (pid && data && dirty) {
      const saved = await DocumentsService.update(pid, { data });
      setDirty(false);
      return saved;
    }
    return undefined;
  };

  const editable = !!pi && EDITABLE.includes(pi.status);
  const kind = pi?.kind || 'proforma';

  // The firm this document prints under: its own pick, else the format's, else the org default.
  const firms = settingsQ.data?.firms || [];
  const firm =
    firms.find((f) => f.id === (data?.firmId || cfg?.firmId)) ||
    firms.find((f) => f.id === settingsQ.data?.defaultFirmId) ||
    firms[0];
  const totals = useMemo(
    () => (data && cfg && kind === 'proforma' ? computeTotals(data, cfg, firm?.stateCode) : null),
    [data, cfg, kind, firm?.stateCode],
  );

  const patch = (fn: (d: ProformaData) => void) => {
    setData((cur) => {
      if (!cur) return cur;
      const next = JSON.parse(JSON.stringify(cur)) as ProformaData;
      fn(next);
      return next;
    });
    setDirty(true);
  };

  const copyLink = async () => {
    if (!pi?.publicUrl) return;
    await navigator.clipboard.writeText(pi.publicUrl);
    notifications.show({ color: 'green', message: t('app.copied') });
  };

  const fileName = `${kind === 'packing_list' ? 'Packing-list' : 'PI'}-${(pi?.number || 'draft').replace(/[^a-zA-Z0-9-]/g, '_')}.pdf`;
  const st = pi ? PROFORMA_STATUS[pi.status] : null;

  // ---------- new PI: pick a template ----------
  if (opened && !pid) {
    return (
      <Modal opened={opened} onClose={onClose} title={t('webDocs.newPi')} size="md">
        <Stack>
          {templatesQ.isLoading ? (
            <Loader size="sm" />
          ) : proformaTemplates.length === 0 ? (
            <Alert color="yellow">{t('webDocs.noTemplate')}</Alert>
          ) : (
            <>
              <Select
                label={t('webDocs.template')}
                data={proformaTemplates.map((x) => ({ value: x.id, label: x.name }))}
                value={templateId || proformaTemplates.find((x) => x.isDefault)?.id || proformaTemplates[0].id}
                onChange={setTemplateId}
                allowDeselect={false}
              />
              <Text size="xs" c="dimmed">{t('webDocs.prefillHint')}</Text>
              <Button
                leftSection={<IconFileInvoice size={16} />}
                loading={run.isPending}
                onClick={() => create(templateId || proformaTemplates.find((x) => x.isDefault)?.id || proformaTemplates[0].id)}
              >
                {t('webDocs.createDraft')}
              </Button>
            </>
          )}
        </Stack>
      </Modal>
    );
  }

  return (
    <Modal
      opened={opened}
      onClose={async () => {
        if (dirty && !(await askConfirm(t('webDocs.unsavedClose'), { danger: true }))) return;
        onClose();
      }}
      fullScreen
      title={
        <Group gap="sm">
          <IconFileInvoice size={20} />
          <Title order={4}>
            {pi?.number || data?.buyer?.name || t('webDocs.draft')}
            {pi && pi.version > 1 ? ` · v${pi.version}` : ''}
          </Title>
          {/* A draft has no number yet; the title then names the buyer and the badge says Draft once. */}
          {st && <Badge color={st.color}>{t(st.label)}</Badge>}
          {template && <Text size="sm" c="dimmed">{template.name}</Text>}
        </Group>
      }
    >
      {!pi || !data || !cfg ? (
        <Group justify="center" p="xl">
          <Loader />
        </Group>
      ) : (
        <Stack gap="md" pb={80}>
          {pi.statusNote && <Alert color="gray">{pi.statusNote}</Alert>}
          {pi.status === 'pending_approval' && pi.approvalReasons?.length > 0 && (
            <Alert color="orange" title={t('webDocs.needsApproval')}>
              {pi.approvalReasons.map((r) => (
                <Text size="sm" key={r}>• {r}</Text>
              ))}
            </Alert>
          )}
          {fixList.length > 0 && (
            <Alert color="red" title={t('webDocs.fixFirst')}>
              {fixList.map((r) => (
                <Text size="sm" key={r}>• {r}</Text>
              ))}
            </Alert>
          )}
          {!editable && <Alert color="blue">{t('webDocs.lockedHint')}</Alert>}

          <ActionsBar
            pi={pi}
            isAdmin={isAdmin}
            canApprove={canApprove}
            editable={editable}
            dirty={dirty}
            busy={run.isPending}
            t={t}
            onSave={() => run.mutate(async () => saveFirst())}
            onPreview={async () => {
              try {
                await saveFirst();
                const r = await DocumentsService.preview(pi.id);
                setPreviewHtml(r.html);
              } catch (e) {
                notifications.show({ color: 'red', message: errorText(e, t).message });
              }
            }}
            onGenerate={() =>
              run.mutate(async () => {
                await saveFirst();
                return DocumentsService.generate(pi.id);
              })
            }
            onApprove={() => run.mutate(() => DocumentsService.approve(pi.id))}
            onDownload={() =>
              downloadProformaPdf(pi.id, fileName).catch((e) =>
                notifications.show({ color: 'red', message: errorText(e, t).message }),
              )
            }
            onCopyLink={copyLink}
            onMarkSent={() => run.mutate(() => DocumentsService.markSent(pi.id))}
            onRevise={() => run.mutate(() => DocumentsService.revise(pi.id))}
            onDelete={async () => {
              if (!(await askConfirm(t('webDocs.deleteConfirm'), { danger: true }))) return;
              run.mutate(async () => {
                await DocumentsService.remove(pi.id);
                qc.invalidateQueries({ queryKey: ['proformas'] });
                onClose();
              });
            }}
            onPacking={() => run.mutate(() => DocumentsService.createPackingList({ proformaId: pi.id }))}
            onDialog={setDialog}
          />

          {firms.length > 1 && (
            <Select
              label={t('webDocsSettings.firmPick')}
              value={firm?.id || null}
              disabled={!editable}
              allowDeselect={false}
              onChange={(v) => v && patch((d) => (d.firmId = v))}
              data={firms.map((f) => ({ value: f.id, label: `${f.companyName || f.code || f.id}${f.gstin ? ` · ${f.gstin}` : ''}` }))}
              maw={480}
            />
          )}

          {kind === 'proforma' ? (
            <>
              <BuyerSection data={data} cfg={cfg} editable={editable} patch={patch} t={t} />
              <ItemsSection data={data} cfg={cfg} editable={editable} patch={patch} t={t} lineNets={totals?.lines || []} />
              <SimpleGrid cols={{ base: 1, md: 2 }}>
                <Card withBorder padding="md">
                  <Stack gap="xs">
                    <Text fw={600} size="sm">{t('webDocs.chargesTerms')}</Text>
                    {(cfg.charges || []).map((c) => {
                      const cur = data.charges.find((x) => x.key === c.key);
                      return (
                        <NumberInput
                          key={c.key}
                          label={`${c.label}${c.taxable ? '' : ` (${t('webDocs.nonTaxable')})`}`}
                          value={cur?.amount ?? ''}
                          disabled={!editable}
                          min={0}
                          onChange={(v) =>
                            patch((d) => {
                              const amount = Number(v) || 0;
                              const i = d.charges.findIndex((x) => x.key === c.key);
                              if (i >= 0) d.charges[i].amount = amount;
                              else d.charges.push({ key: c.key, label: c.label, amount, taxable: c.taxable });
                            })
                          }
                        />
                      );
                    })}
                    <SimpleGrid cols={2}>
                      {(['advancePct', 'tolerancePct', 'deliveryDays', 'validityDays'] as const).map((k) => (
                        <NumberInput
                          key={k}
                          label={t(`webDocs.terms.${k}`)}
                          value={data.terms[k]}
                          min={0}
                          disabled={!editable}
                          onChange={(v) => patch((d) => (d.terms[k] = Number(v) || 0))}
                        />
                      ))}
                    </SimpleGrid>
                    <Textarea
                      label={t('app.notes')}
                      autosize
                      minRows={2}
                      value={data.notes || ''}
                      disabled={!editable}
                      onChange={({ currentTarget: { value: ev } }) => patch((d) => (d.notes = ev))}
                    />
                  </Stack>
                </Card>
                <TotalsCard
                  t={t}
                  currency={cfg.currency}
                  live={totals}
                  saved={(pi.totals as ProformaTotals) || null}
                  dirty={dirty}
                />
              </SimpleGrid>
              {!['draft', 'pending_approval'].includes(pi.status) && (
                <PaymentsCard pi={pi} isAdmin={isAdmin} t={t} onChange={refresh} />
              )}
            </>
          ) : (
            <PackingSection
              data={data}
              cfg={cfg}
              editable={editable}
              patch={patch}
              t={t}
              proformaId={pi.id}
              beforeImport={saveFirst}
              onImported={(next) => refresh(next)}
            />
          )}

          {pi.versions?.length > 1 && (
            <Card withBorder padding="md">
              <Text fw={600} size="sm" mb="xs">{t('webDocs.versions')}</Text>
              <Group gap="xs">
                {pi.versions.map((v) => (
                  <Button
                    key={v.id}
                    size="xs"
                    variant={v.id === pi.id ? 'filled' : 'light'}
                    onClick={() => setPid(v.id)}
                  >
                    v{v.version} · {t(PROFORMA_STATUS[v.status].label)}
                  </Button>
                ))}
              </Group>
            </Card>
          )}
        </Stack>
      )}

      <Modal opened={!!previewHtml} onClose={() => setPreviewHtml(null)} size="xl" title={t('webDocs.preview')}>
        {previewHtml && (
          <iframe
            title="preview"
            srcDoc={previewHtml}
            style={{ width: '100%', height: '75vh', border: '1px solid var(--color-border-default)', background: 'var(--color-bg-card)' }}
          />
        )}
      </Modal>
      {pi && (
        <StatusDialog
          kind={dialog}
          onClose={() => setDialog(null)}
          t={t}
          busy={run.isPending}
          onSubmit={(v) =>
            run.mutate(async () => {
              let next: Proforma;
              if (dialog === 'accept') next = await DocumentsService.accept(pi.id, { name: v.name, note: v.note, po: v.file });
              else if (dialog === 'reject') next = await DocumentsService.reject(pi.id, v.note);
              else if (dialog === 'cancel') next = await DocumentsService.cancel(pi.id, v.note);
              else if (dialog === 'rejectApproval') next = await DocumentsService.rejectApproval(pi.id, v.note);
              else {
                next = (
                  await DocumentsService.send(pi.id, {
                    message: v.note || undefined,
                    conversationId: conversationId || undefined,
                    providerInstanceId: providerInstanceId || undefined,
                  })
                ).proforma;
                notifications.show({ color: 'green', message: t('webDocs.sentOk') });
                onSent?.();
              }
              setDialog(null);
              return next;
            })
          }
        />
      )}
    </Modal>
  );
}

// ---------- actions ----------

function ActionsBar(props: {
  pi: Proforma;
  isAdmin: boolean;
  canApprove: boolean;
  editable: boolean;
  dirty: boolean;
  busy: boolean;
  t: AppT;
  onSave: () => void;
  onPreview: () => void;
  onGenerate: () => void;
  onApprove: () => void;
  onDownload: () => void;
  onCopyLink: () => void;
  onMarkSent: () => void;
  onRevise: () => void;
  onDelete: () => void;
  onPacking: () => void;
  onDialog: (d: 'accept' | 'reject' | 'cancel' | 'rejectApproval' | 'send') => void;
}) {
  const { pi, t, isAdmin, canApprove, editable } = props;
  const s = pi.status;
  const generated = !!pi.hasPdf && !['draft', 'pending_approval'].includes(s);
  const sendable = ['approved', 'sent', 'viewed'].includes(s);
  return (
    <Card withBorder padding="sm" style={{ position: 'sticky', top: 60, zIndex: 5, background: 'var(--color-bg-card)' }}>
      <Group gap="xs" wrap="wrap">
        {editable && (
          <Button size="xs" variant="light" onClick={props.onSave} disabled={!props.dirty} loading={props.busy}>
            {t('app.save')}
          </Button>
        )}
        <Button size="xs" variant="light" leftSection={<IconEye size={14} />} onClick={props.onPreview}>
          {t('webDocs.preview')}
        </Button>
        {editable && s !== 'pending_approval' && (
          <Button size="xs" leftSection={<IconCheck size={14} />} onClick={props.onGenerate} loading={props.busy}>
            {s === 'approved' ? t('webDocs.regenerate') : t(pi.kind === 'packing_list' ? 'webDocs.generatePacking' : 'webDocs.generate')}
          </Button>
        )}
        {s === 'pending_approval' && canApprove && (
          <>
            <Button size="xs" color="green" onClick={props.onApprove} loading={props.busy}>{t('webDocs.approve')}</Button>
            <Button size="xs" color="red" variant="light" onClick={() => props.onDialog('rejectApproval')}>{t('webDocs.rejectApproval')}</Button>
          </>
        )}
        {s === 'pending_approval' && !canApprove && <Text size="xs" c="dimmed">{t('webDocs.waitingApproval')}</Text>}
        {generated && (
          <Button size="xs" variant="light" leftSection={<IconDownload size={14} />} onClick={props.onDownload}>
            {t('webDocs.downloadPdf')}
          </Button>
        )}
        {sendable && (
          <Button size="xs" color="green" leftSection={<IconSend size={14} />} onClick={() => props.onDialog('send')}>
            {t('webDocs.sendWhatsapp')}
          </Button>
        )}
        {pi.publicUrl && pi.kind === 'proforma' && (
          <Button size="xs" variant="light" leftSection={<IconCopy size={14} />} onClick={props.onCopyLink}>
            {t('webDocs.copyLink')}
          </Button>
        )}
        <Menu position="bottom-end">
          <Menu.Target>
            <ActionIcon variant="light" size="md" aria-label={t('app.more')}>
              <IconDots size={16} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            {s === 'approved' && <Menu.Item onClick={props.onMarkSent}>{t('webDocs.markSent')}</Menu.Item>}
            {pi.kind === 'proforma' && ['approved', 'sent', 'viewed'].includes(s) && (
              <Menu.Item onClick={() => props.onDialog('accept')}>{t('webDocs.markAccepted')}</Menu.Item>
            )}
            {['approved', 'sent', 'viewed'].includes(s) && (
              <Menu.Item onClick={() => props.onDialog('reject')}>{t('webDocs.markRejected')}</Menu.Item>
            )}
            {!editable && s !== 'revised' && <Menu.Item onClick={props.onRevise}>{t('webDocs.revise')}</Menu.Item>}
            {pi.kind === 'proforma' && generated && (
              <Menu.Item onClick={props.onPacking}>{t('webDocs.makePacking')}</Menu.Item>
            )}
            {isAdmin && !['cancelled', 'revised'].includes(s) && (
              <Menu.Item color="red" onClick={() => props.onDialog('cancel')}>{t('webDocs.cancelPi')}</Menu.Item>
            )}
            {['draft', 'pending_approval'].includes(s) && (
              <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={props.onDelete}>
                {t('webDocs.deleteDraft')}
              </Menu.Item>
            )}
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Card>
  );
}

function StatusDialog(props: {
  kind: null | 'accept' | 'reject' | 'cancel' | 'rejectApproval' | 'send';
  onClose: () => void;
  onSubmit: (v: { name?: string; note?: string; file?: File | null }) => void;
  busy: boolean;
  t: AppT;
}) {
  const { kind, t } = props;
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    setName('');
    setNote('');
    setFile(null);
  }, [kind]);
  const title =
    kind === 'accept'
      ? t('webDocs.markAccepted')
      : kind === 'reject'
        ? t('webDocs.markRejected')
        : kind === 'cancel'
          ? t('webDocs.cancelPi')
          : kind === 'rejectApproval'
            ? t('webDocs.rejectApproval')
            : t('webDocs.sendWhatsapp');
  return (
    <Modal opened={!!kind} onClose={props.onClose} title={title}>
      <Stack>
        {kind === 'accept' && (
          <>
            <TextInput label={t('webDocs.acceptedBy')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
            <FileInput label={t('webDocs.poFile')} value={file} onChange={setFile} clearable accept="application/pdf,image/*" />
          </>
        )}
        {kind === 'send' && <Text size="sm" c="dimmed">{t('webDocs.sendHint')}</Text>}
        <Textarea
          label={kind === 'send' ? t('webDocs.message') : t('webDocs.reason')}
          autosize
          minRows={2}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={props.onClose}>{t('app.cancel')}</Button>
          <Button loading={props.busy} onClick={() => props.onSubmit({ name, note, file })}>
            {kind === 'send' ? t('app.send') : t('app.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

// ---------- sections ----------

type SectionProps = {
  data: ProformaData;
  cfg: DocumentTemplate['config'];
  editable: boolean;
  patch: (fn: (d: ProformaData) => void) => void;
  t: AppT;
};

function BuyerSection({ data, cfg, editable, patch, t }: SectionProps) {
  const b = data.buyer;
  const setBuyer = (k: keyof ProformaData['buyer'], v: string) =>
    patch((d) => {
      (d.buyer as Record<string, string | undefined>)[k] = v;
      if (k === 'gstin' && /^\d{2}/.test(v)) {
        d.buyer.stateCode = v.slice(0, 2);
        if (cfg.taxMode === 'india_gst' && !d.placeOfSupplyStateCode) d.placeOfSupplyStateCode = v.slice(0, 2);
      }
    });
  const blocks = (cfg.blocks || []).filter((x) => x.enabled);
  return (
    <SimpleGrid cols={{ base: 1, md: blocks.length ? 2 : 1 }}>
      <Card withBorder padding="md">
        <Stack gap="xs">
          <Text fw={600} size="sm">{t('webDocs.billTo')}</Text>
          <TextInput label={t('webDocs.buyerName')} required value={b.name || ''} disabled={!editable} onChange={(e) => setBuyer('name', e.currentTarget.value)} />
          <Textarea label={t('webDocs.address')} autosize minRows={2} value={b.address || ''} disabled={!editable} onChange={(e) => setBuyer('address', e.currentTarget.value)} />
          <SimpleGrid cols={2}>
            <TextInput label="GSTIN" value={b.gstin || ''} disabled={!editable} onChange={(e) => setBuyer('gstin', e.currentTarget.value.toUpperCase().replace(/\s/g, ''))} />
            <TextInput label={t('webDocs.country')} value={b.country || ''} disabled={!editable} onChange={(e) => setBuyer('country', e.currentTarget.value)} />
            <TextInput label={t('webDocs.contact')} value={b.contact || ''} disabled={!editable} onChange={(e) => setBuyer('contact', e.currentTarget.value)} />
            <TextInput label={t('app.phone')} value={b.phone || ''} disabled={!editable} onChange={(e) => setBuyer('phone', e.currentTarget.value)} />
            <TextInput label={t('webDocs.email')} value={b.email || ''} disabled={!editable} onChange={(e) => setBuyer('email', e.currentTarget.value)} />
            <TextInput label={t('webDocs.poRef')} value={data.poRef || ''} disabled={!editable} onChange={({ currentTarget: { value: ev } }) => patch((d) => (d.poRef = ev))} />
          </SimpleGrid>
          {cfg.taxMode === 'india_gst' && (
            <Select
              label={t('webDocs.placeOfSupply')}
              description={t('webDocs.placeOfSupplyHint')}
              data={GST_STATE_OPTIONS}
              searchable
              value={data.placeOfSupplyStateCode || null}
              disabled={!editable}
              onChange={(v) => patch((d) => (d.placeOfSupplyStateCode = v || undefined))}
            />
          )}
        </Stack>
      </Card>
      {blocks.length > 0 && (
        <Stack gap="md">
          {blocks.map((blk) => (
            <Card withBorder padding="md" key={blk.key}>
              <Stack gap="xs">
                <Text fw={600} size="sm">{blk.title}</Text>
                <SimpleGrid cols={2}>
                  {blk.fields.map((f) => (
                    <TextInput
                      key={f.key}
                      label={f.label}
                      value={data.blocks?.[blk.key]?.[f.key] ?? ''}
                      placeholder={f.defaultValue}
                      disabled={!editable}
                      onChange={({ currentTarget: { value: ev } }) =>
                        patch((d) => {
                          d.blocks = d.blocks || {};
                          d.blocks[blk.key] = { ...(d.blocks[blk.key] || {}), [f.key]: ev };
                        })
                      }
                    />
                  ))}
                </SimpleGrid>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </SimpleGrid>
  );
}

function HsnInput({ value, disabled, onPick, onChange, label }: {
  value: string;
  disabled: boolean;
  label: string;
  onChange: (v: string) => void;
  onPick: (code: string, ratePct: number | null) => void;
}) {
  const [debounced] = useDebouncedValue(value, 300);
  const q = useQuery({
    queryKey: ['hsn-search', debounced],
    queryFn: () => DocumentsService.searchHsn(debounced, 10),
    enabled: !disabled && debounced.trim().length >= 2,
    staleTime: 60_000,
  });
  const rows = q.data || [];
  return (
    <Autocomplete
      aria-label={label}
      size="xs"
      w={110}
      value={value}
      disabled={disabled}
      data={rows.map((r) => ({ value: r.code, label: `${r.code} – ${r.description.slice(0, 60)}${r.orgRatePct !== null ? ` (${r.orgRatePct}%)` : ''}` }))}
      comboboxProps={{ width: 380, position: 'bottom-start' }}
      onChange={(v) => {
        const hit = rows.find((r) => r.code === v);
        if (hit) onPick(hit.code, hit.orgRatePct);
        else onChange(v.replace(/\s/g, ''));
      }}
    />
  );
}

function ItemsSection({ data, cfg, editable, patch, t, lineNets }: SectionProps & { lineNets: number[] }) {
  const cols = cfg.columns || [];
  const showHsn = (cfg.hsnDigits || 0) > 0;
  const setItem = (i: number, fn: (it: ProformaItem) => void) => patch((d) => fn(d.items[i]));
  return (
    <Card withBorder padding="md">
      <Group justify="space-between" mb="xs">
        <Text fw={600} size="sm">{t('webDocs.items')}</Text>
        {editable && (
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPlus size={14} />}
            onClick={() =>
              patch((d) =>
                d.items.push({ id: newId(), description: '', qty: 1, unit: cfg.defaults.unit, rate: 0, taxRatePct: null, extra: {} }),
              )
            }
          >
            {t('webDocs.addItem')}
          </Button>
        )}
      </Group>
      <ScrollArea>
        <Table miw={900} verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>#</Table.Th>
              <Table.Th>{t('webDocs.description')}</Table.Th>
              {cols.map((c) => (
                <Table.Th key={c.key}>{c.label}</Table.Th>
              ))}
              {showHsn && <Table.Th>{cfg.hsnLabel || 'HSN'}</Table.Th>}
              <Table.Th>{t('webDocs.qty')}</Table.Th>
              <Table.Th>{t('webDocs.unit')}</Table.Th>
              <Table.Th>{t('webDocs.rate')} ({cfg.currency})</Table.Th>
              <Table.Th>{t('webDocs.discountPct')}</Table.Th>
              {cfg.taxMode !== 'none' && cfg.taxMode !== 'export_lut' && <Table.Th>{t('webDocs.gstPct')}</Table.Th>}
              <Table.Th style={{ textAlign: 'right' }}>{t('webDocs.amount')}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((it, i) => (
              <Table.Tr key={it.id || i}>
                <Table.Td>{i + 1}</Table.Td>
                <Table.Td>
                  <Group gap={4} wrap="nowrap" align="flex-start">
                    <Textarea size="xs" autosize minRows={1} miw={200} value={it.description} disabled={!editable} onChange={({ currentTarget: { value: ev } }) => setItem(i, (x) => (x.description = ev))} />
                    {editable && (
                      <ProductPickButton
                        t={t}
                        onPick={(p) =>
                          setItem(i, (x) => {
                            x.productId = p.id;
                            x.description = p.name;
                            if (p.unit) x.unit = p.unit;
                            if (p.basePrice !== undefined && p.basePrice !== null) x.rate = Number(p.basePrice) || 0;
                            const hsn = p.hsnCode || p.categoryHsnCode;
                            if (hsn) x.hsn = hsn;
                            const rate = p.taxRatePct ?? p.categoryTaxRatePct;
                            if (rate !== undefined && rate !== null && rate !== '') x.taxRatePct = Number(rate);
                          })
                        }
                      />
                    )}
                  </Group>
                </Table.Td>
                {cols.map((c) => (
                  <Table.Td key={c.key}>
                    {c.type === 'select' && c.options?.length ? (
                      <Select size="xs" w={130} data={c.options} value={it.extra?.[c.key] || null} disabled={!editable} onChange={(v) => setItem(i, (x) => (x.extra = { ...(x.extra || {}), [c.key]: v || '' }))} />
                    ) : (
                      <TextInput size="xs" w={130} value={it.extra?.[c.key] || ''} disabled={!editable} onChange={({ currentTarget: { value: ev } }) => setItem(i, (x) => (x.extra = { ...(x.extra || {}), [c.key]: ev }))} />
                    )}
                  </Table.Td>
                ))}
                {showHsn && (
                  <Table.Td>
                    <HsnInput
                      label={cfg.hsnLabel || 'HSN'}
                      value={it.hsn || ''}
                      disabled={!editable}
                      onChange={(v) => setItem(i, (x) => (x.hsn = v))}
                      onPick={(code, rate) =>
                        setItem(i, (x) => {
                          x.hsn = code;
                          if ((x.taxRatePct === null || x.taxRatePct === undefined) && rate !== null) x.taxRatePct = rate;
                        })
                      }
                    />
                  </Table.Td>
                )}
                <Table.Td>
                  <NumberInput size="xs" w={100} min={0} value={it.qty} disabled={!editable} onChange={(v) => setItem(i, (x) => (x.qty = Number(v) || 0))} />
                </Table.Td>
                <Table.Td>
                  <Autocomplete size="xs" w={90} data={cfg.units || []} value={it.unit} disabled={!editable} onChange={(v) => setItem(i, (x) => (x.unit = v))} />
                </Table.Td>
                <Table.Td>
                  <NumberInput size="xs" w={110} min={0} decimalScale={2} value={it.rate} disabled={!editable} onChange={(v) => setItem(i, (x) => (x.rate = Number(v) || 0))} />
                </Table.Td>
                <Table.Td>
                  <NumberInput size="xs" w={70} min={0} max={100} value={it.discountPct ?? ''} disabled={!editable} onChange={(v) => setItem(i, (x) => (x.discountPct = Number(v) || 0))} />
                </Table.Td>
                {cfg.taxMode !== 'none' && cfg.taxMode !== 'export_lut' && (
                  <Table.Td>
                    <NumberInput
                      size="xs"
                      w={70}
                      min={0}
                      max={100}
                      placeholder={t('webDocs.auto')}
                      value={it.taxRatePct ?? ''}
                      disabled={!editable}
                      onChange={(v) => setItem(i, (x) => (x.taxRatePct = v === '' || v === null ? null : Number(v)))}
                    />
                  </Table.Td>
                )}
                <Table.Td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatMoney(lineNets[i] ?? 0, cfg.currency)}</Table.Td>
                <Table.Td>
                  {editable && (
                    <ActionIcon variant="subtle" color="red" aria-label={t('app.remove')} onClick={() => patch((d) => d.items.splice(i, 1))}>
                      <IconTrash size={14} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      {data.items.length === 0 && <Text size="sm" c="dimmed" mt="xs">{t('webDocs.noItems')}</Text>}
    </Card>
  );
}

function TotalsCard({ t, currency, live, saved, dirty }: {
  t: AppT;
  currency: string;
  live: ReturnType<typeof computeTotals> | null;
  saved: ProformaTotals | null;
  dirty: boolean;
}) {
  if (!live) return null;
  const row = (label: string, v: number, bold = false) => (
    <Group justify="space-between" key={label}>
      <Text size="sm" fw={bold ? 700 : 400}>{label}</Text>
      <Text size="sm" fw={bold ? 700 : 400}>{formatMoney(v, currency)}</Text>
    </Group>
  );
  return (
    <Card withBorder padding="md">
      <Stack gap={4}>
        <Text fw={600} size="sm">{t('webDocs.totals')}</Text>
        {row(t('webDocs.goodsValue'), live.itemsNet)}
        {live.taxLines.length > 0 && row(t('webDocs.taxableValue'), live.taxableValue)}
        {live.taxLines.map((l) => row(l.label, l.amount))}
        {live.roundOff !== 0 && row(t('webDocs.roundOff'), live.roundOff)}
        <Divider my={4} />
        {row(t('webDocs.grandTotal'), live.grandTotal, true)}
        {!dirty && saved?.amountInWords && <Text size="xs" c="dimmed">{saved.amountInWords}</Text>}
        {!dirty && saved?.toleranceNote && <Text size="xs" c="dimmed">{saved.toleranceNote}</Text>}
      </Stack>
    </Card>
  );
}

function PaymentsCard({ pi, isAdmin, t, onChange }: { pi: Proforma; isAdmin: boolean; t: AppT; onChange: (p: Proforma) => void }) {
  const [amount, setAmount] = useState<number | ''>('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [mode, setMode] = useState('bank');
  const [reference, setReference] = useState('');
  const add = useMutation({
    mutationFn: () => DocumentsService.addPayment(pi.id, { amount: Number(amount), receivedOn: date, mode, reference: reference || undefined }),
    onSuccess: (p) => {
      setAmount('');
      setReference('');
      onChange(p);
    },
    onError: (e) => notifications.show({ color: 'red', message: errorText(e, t).message }),
  });
  const del = useMutation({
    mutationFn: (paymentId: string) => DocumentsService.deletePayment(pi.id, paymentId),
    onSuccess: onChange,
    onError: (e) => notifications.show({ color: 'red', message: errorText(e, t).message }),
  });
  const canAdd = !['cancelled', 'revised'].includes(pi.status);
  return (
    <Card withBorder padding="md">
      <Group justify="space-between" mb="xs">
        <Text fw={600} size="sm">{t('webDocs.payments')}</Text>
        <Group gap="md">
          <Text size="sm">{t('webDocs.received')}: <b>{formatMoney(pi.receivedTotal, pi.currency)}</b></Text>
          <Text size="sm">{t('webDocs.balance')}: <b>{formatMoney(pi.balance, pi.currency)}</b></Text>
          <Text size="sm" c="dimmed">{t('webDocs.advanceDue')}: {formatMoney(pi.advanceDue, pi.currency)}</Text>
        </Group>
      </Group>
      {pi.payments.length > 0 && (
        <Table verticalSpacing={4} mb="sm">
          <Table.Tbody>
            {pi.payments.map((p) => (
              <Table.Tr key={p.id}>
                <Table.Td>{formatDay(p.receivedOn)}</Table.Td>
                <Table.Td>{formatMoney(p.amount, pi.currency)}</Table.Td>
                <Table.Td>{p.mode.toUpperCase()}</Table.Td>
                <Table.Td>{p.reference || ''}</Table.Td>
                <Table.Td>
                  {isAdmin && (
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={t('app.delete')}
                      onClick={() => void askConfirm(t('webDocs.deletePaymentConfirm'), { danger: true }).then((ok) => ok && del.mutate(p.id))}
                    >
                      <IconTrash size={14} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {canAdd && (
        <Group align="flex-end" gap="xs">
          <NumberInput size="xs" label={t('webDocs.amount')} min={0} value={amount} onChange={(v) => setAmount(v === '' ? '' : Number(v))} w={140} />
          <TextInput size="xs" type="date" label={t('app.date')} value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          <Select size="xs" label={t('webDocs.mode')} data={PAYMENT_MODES.map((m) => ({ value: m, label: m.toUpperCase() }))} value={mode} onChange={(v) => setMode(v || 'bank')} w={110} allowDeselect={false} />
          <TextInput size="xs" label={t('webDocs.reference')} value={reference} onChange={(e) => setReference(e.currentTarget.value)} />
          <Button size="xs" disabled={!amount} loading={add.isPending} onClick={() => add.mutate()}>
            {t('webDocs.addPayment')}
          </Button>
        </Group>
      )}
    </Card>
  );
}

function PackingSection({
  data,
  cfg,
  editable,
  patch,
  t,
  proformaId,
  beforeImport,
  onImported,
}: SectionProps & { proformaId: string; beforeImport: () => Promise<unknown>; onImported: (p: Proforma) => void }) {
  const pk = packingUnitsFor(data.packingUnits, cfg.packing);
  const sourceMode = cfg.packing?.source?.mode || 'manual';
  const canPull = sourceMode !== 'manual' && !!cfg.packing?.source?.formId;
  const [pullOpen, setPullOpen] = useState(false);
  const rows = data.packingRows || [];
  const summary = packingSummary(rows, pk);
  const dp = packingAreaFix(pk).decimals;
  const header = data.packingHeader || {};
  const headerKeys = Array.from(new Set([...DEFAULT_PACKING_HEADER, ...Object.keys(header)]));
  const setRow = (i: number, fn: (r: PackingRow) => void) => patch((d) => fn((d.packingRows = d.packingRows || [])[i]));
  const addRow = () =>
    patch((d) => {
      const last = (d.packingRows || []).at(-1);
      (d.packingRows = d.packingRows || []).push({ id: newId(), lot: last?.lot || '', length: 0, width: 0, pieces: 1, less: [], extra: {} });
    });
  const presetKey = unitPresetKey(data.packingUnits || cfg.packing);
  const setUnits = (u: PackingUnits | null) => patch((d) => (d.packingUnits = u));
  // Changing units keeps the real sizes (numbers converted, e.g. inch → cm) unless switched off.
  const [convertUnits, setConvertUnits] = useState(true);
  const switchUnits = (u: PackingUnits) =>
    patch((d) => {
      if (convertUnits && d.packingRows?.length) d.packingRows = convertPackingRows(d.packingRows, pk.lengthUnit, u.lengthUnit);
      d.packingUnits = u;
    });
  return (
    <Stack gap="md">
      <Card withBorder padding="md">
        <Stack gap="xs">
          <Text fw={600} size="sm">{t('webDocs.consignee')}</Text>
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <TextInput label={t('webDocs.buyerName')} value={data.buyer.name || ''} disabled={!editable} onChange={({ currentTarget: { value: ev } }) => patch((d) => (d.buyer.name = ev))} />
            <TextInput label={t('webDocs.address')} value={data.buyer.address || ''} disabled={!editable} onChange={({ currentTarget: { value: ev } }) => patch((d) => (d.buyer.address = ev))} />
          </SimpleGrid>
          <SimpleGrid cols={{ base: 2, md: 4 }}>
            {headerKeys.map((k) => (
              <TextInput
                key={k}
                label={k}
                value={header[k] || ''}
                disabled={!editable}
                onChange={({ currentTarget: { value: ev } }) => patch((d) => (d.packingHeader = { ...(d.packingHeader || {}), [k]: ev }))}
              />
            ))}
          </SimpleGrid>
        </Stack>
      </Card>
      <Card withBorder padding="md">
        <Text fw={600} size="sm" mb="xs">{t('webDocs.lotSummary')}</Text>
        <Table verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webDocs.lot')}</Table.Th>
              <Table.Th>{t('webDocs.pieces')}</Table.Th>
              <Table.Th>{t('webDocs.gross')} {pk.areaUnit}</Table.Th>
              <Table.Th>{t('webDocs.less')} {pk.areaUnit}</Table.Th>
              <Table.Th>{t('webDocs.net')} {pk.areaUnit}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {summary.lots.map((l) => (
              <Table.Tr key={l.lot}>
                <Table.Td>{l.lot}</Table.Td>
                <Table.Td>{l.pieces}</Table.Td>
                <Table.Td>{l.gross.toFixed(dp)}</Table.Td>
                <Table.Td>{l.less.toFixed(dp)}</Table.Td>
                <Table.Td>{l.net.toFixed(dp)}</Table.Td>
              </Table.Tr>
            ))}
            <Table.Tr>
              <Table.Td fw={700}>{t('webDocs.total')}</Table.Td>
              <Table.Td fw={700}>{summary.pieces}</Table.Td>
              <Table.Td fw={700}>{summary.gross.toFixed(dp)}</Table.Td>
              <Table.Td fw={700}>{summary.less.toFixed(dp)}</Table.Td>
              <Table.Td fw={700}>{summary.net.toFixed(dp)}</Table.Td>
            </Table.Tr>
          </Table.Tbody>
        </Table>
      </Card>
      <Card withBorder padding="md">
        <Group justify="space-between" mb="xs">
          <Text fw={600} size="sm">
            {t('webDocs.pieceRows')} ({pk.lengthUnit} → {pk.areaUnit})
          </Text>
          <Group gap="xs">
            {editable && canPull && (
              <Button size="xs" variant="light" leftSection={<IconBuildingFactory2 size={14} />} onClick={() => setPullOpen(true)}>
                {t('webDocs.pullProduction')}
              </Button>
            )}
            {editable && sourceMode !== 'chain' && (
              <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={addRow}>
                {t('webDocs.addRow')}
              </Button>
            )}
          </Group>
        </Group>
        <Group gap="xs" mb="xs" align="flex-end" wrap="wrap">
          <Select
            size="xs"
            label={t('webDocs.units')}
            w={200}
            disabled={!editable}
            allowDeselect={false}
            value={presetKey}
            data={[
              ...PACKING_UNIT_PRESETS.map((p) => ({ value: p.key, label: `${p.lengthUnit} → ${p.areaUnit}` })),
              { value: 'custom', label: t('webDocs.unitsCustom') },
            ]}
            onChange={(v) => {
              if (!v) return;
              if (v === 'custom') setUnits({ lengthUnit: pk.lengthUnit, areaUnit: pk.areaUnit, divisor: pk.divisor });
              else {
                const p = PACKING_UNIT_PRESETS.find((x) => x.key === v)!;
                switchUnits({ lengthUnit: p.lengthUnit, areaUnit: p.areaUnit, divisor: p.divisor });
              }
            }}
          />
          {editable && rows.length > 0 && (
            <Checkbox
              size="xs"
              mb={6}
              label={t('webDocs.unitsConvert')}
              checked={convertUnits}
              onChange={(e) => setConvertUnits(e.currentTarget.checked)}
            />
          )}
          {presetKey === 'custom' && (
            <>
              <TextInput
                size="xs"
                w={90}
                label={t('webDocs.unitLength')}
                disabled={!editable}
                value={pk.lengthUnit}
                onChange={({ currentTarget: { value: ev } }) => setUnits({ lengthUnit: ev, areaUnit: pk.areaUnit, divisor: pk.divisor })}
              />
              <TextInput
                size="xs"
                w={90}
                label={t('webDocs.unitArea')}
                disabled={!editable}
                value={pk.areaUnit}
                onChange={({ currentTarget: { value: ev } }) => setUnits({ lengthUnit: pk.lengthUnit, areaUnit: ev, divisor: pk.divisor })}
              />
              <NumberInput
                size="xs"
                w={120}
                label={t('webDocs.unitDivisor')}
                min={0}
                decimalScale={8}
                disabled={!editable}
                value={pk.divisor}
                onChange={(v) => Number(v) > 0 && setUnits({ lengthUnit: pk.lengthUnit, areaUnit: pk.areaUnit, divisor: Number(v) })}
              />
            </>
          )}
          <Text size="xs" c="dimmed">
            {t('webDocs.unitsHint', { l: pk.lengthUnit, a: pk.areaUnit, d: pk.divisor })}
          </Text>
        </Group>
        <ScrollArea>
          <Table miw={800} verticalSpacing={2}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>#</Table.Th>
                <Table.Th>{t('webDocs.lot')}</Table.Th>
                {pk.columns.map((c) => (
                  <Table.Th key={c.key}>{c.label}</Table.Th>
                ))}
                <Table.Th>{t('webDocs.pcs')}</Table.Th>
                <Table.Th>L</Table.Th>
                <Table.Th>W</Table.Th>
                {Array.from({ length: pk.lessCuts }, (_, k) => (
                  <Table.Th key={k}>{t('webDocs.less')} {k + 1} (L×W)</Table.Th>
                ))}
                <Table.Th>{t('webDocs.net')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r, i) => {
                const a = packingRowArea(r, pk);
                return (
                  <Table.Tr key={r.id || i}>
                    <Table.Td>{i + 1}</Table.Td>
                    <Table.Td>
                      <TextInput size="xs" w={100} value={r.lot} disabled={!editable} onChange={({ currentTarget: { value: ev } }) => setRow(i, (x) => (x.lot = ev))} />
                    </Table.Td>
                    {pk.columns.map((c) => (
                      <Table.Td key={c.key}>
                        <TextInput size="xs" w={100} value={r.extra?.[c.key] || ''} disabled={!editable} onChange={({ currentTarget: { value: ev } }) => setRow(i, (x) => (x.extra = { ...(x.extra || {}), [c.key]: ev }))} />
                      </Table.Td>
                    ))}
                    <Table.Td>
                      <NumberInput size="xs" w={65} min={1} value={rowPieces(r)} disabled={!editable} onChange={(v) => setRow(i, (x) => (x.pieces = Math.max(1, Math.round(Number(v) || 1))))} />
                    </Table.Td>
                    <Table.Td>
                      <NumberInput size="xs" w={75} min={0} value={r.length} disabled={!editable} onChange={(v) => setRow(i, (x) => (x.length = Number(v) || 0))} />
                    </Table.Td>
                    <Table.Td>
                      <NumberInput size="xs" w={75} min={0} value={r.width} disabled={!editable} onChange={(v) => setRow(i, (x) => (x.width = Number(v) || 0))} />
                    </Table.Td>
                    {Array.from({ length: pk.lessCuts }, (_, k) => (
                      <Table.Td key={k}>
                        <Group gap={2} wrap="nowrap">
                          {(['length', 'width'] as const).map((dim) => (
                            <NumberInput
                              key={dim}
                              size="xs"
                              w={55}
                              min={0}
                              hideControls
                              value={r.less?.[k]?.[dim] || ''}
                              disabled={!editable}
                              onChange={(v) =>
                                setRow(i, (x) => {
                                  x.less = x.less || [];
                                  while (x.less.length <= k) x.less.push({ length: 0, width: 0 });
                                  x.less[k][dim] = Number(v) || 0;
                                })
                              }
                            />
                          ))}
                        </Group>
                      </Table.Td>
                    ))}
                    <Table.Td>{a.net.toFixed(dp)}</Table.Td>
                    <Table.Td>
                      {editable && (
                        <ActionIcon variant="subtle" color="red" aria-label={t('app.remove')} onClick={() => patch((d) => d.packingRows!.splice(i, 1))}>
                          <IconTrash size={14} />
                        </ActionIcon>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Card>
      {pullOpen && (
        <PackingPullModal
          proformaId={proformaId}
          t={t}
          onClose={() => setPullOpen(false)}
          onImport={async (ids) => {
            await beforeImport();
            const next = await DocumentsService.packingImport(proformaId, ids);
            onImported(next);
            setPullOpen(false);
          }}
        />
      )}
    </Stack>
  );
}

type ProductHit = {
  id: string;
  name: string;
  unit?: string | null;
  basePrice?: string | number | null;
  hsnCode?: string | null;
  categoryHsnCode?: string | null;
  taxRatePct?: string | number | null;
  categoryTaxRatePct?: string | number | null;
};

/** Item line: pick a catalogue product (fills name, unit, rate, HSN, GST %). Free text still works. */
function ProductPickButton({ t, onPick }: { t: AppT; onPick: (p: ProductHit) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q.trim(), 300);
  const listQ = useQuery({
    queryKey: ['pi-product-pick', dq],
    queryFn: () =>
      api.get<{ items?: ProductHit[] }>('/products', { limit: 15, isActive: true, ...(dq ? { search: dq } : {}) }),
    enabled: open,
    placeholderData: (prev) => prev,
  });
  return (
    <Popover opened={open} onChange={setOpen} width={320} position="bottom-start" withinPortal>
      <Popover.Target>
        <ActionIcon variant="subtle" size="sm" aria-label={t('webDocs.pickProduct')} onClick={() => setOpen((o) => !o)}>
          <IconBox size={14} />
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap={4}>
          <TextInput
            size="xs"
            autoFocus
            leftSection={<IconSearch size={12} />}
            placeholder={t('webDocs.pickProduct')}
            value={q}
            onChange={({ currentTarget: { value: ev } }) => setQ(ev)}
          />
          <ScrollArea.Autosize mah={260}>
            {listQ.isFetching && !listQ.data ? (
              <Loader size="xs" />
            ) : (
              (listQ.data?.items || []).map((p) => (
                <Button
                  key={p.id}
                  variant="subtle"
                  size="compact-xs"
                  fullWidth
                  justify="space-between"
                  onClick={() => {
                    onPick(p);
                    setOpen(false);
                  }}
                  rightSection={
                    p.basePrice ? (
                      <Text size="xs" c="dimmed">
                        {p.basePrice}
                        {p.unit ? `/${p.unit}` : ''}
                      </Text>
                    ) : null
                  }
                >
                  <Text size="xs" truncate maw={200}>
                    {p.name}
                  </Text>
                </Button>
              ))
            )}
          </ScrollArea.Autosize>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Pick production entries (cutting / slab forms) whose rows go into this packing list. */
function PackingPullModal({
  proformaId,
  t,
  onClose,
  onImport,
}: {
  proformaId: string;
  t: AppT;
  onClose: () => void;
  onImport: (submissionIds: string[]) => Promise<void>;
}) {
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q.trim(), 300);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const srcQ = useQuery({
    queryKey: ['packing-source', proformaId, dq],
    queryFn: () => DocumentsService.packingSource(proformaId, dq || undefined),
  });
  // One line per entry (repeat-group rows of one entry are added together).
  const entries = useMemo(() => {
    const m = new Map<string, PackingSourceItem[]>();
    for (const it of srcQ.data?.items || []) m.set(it.submissionId, [...(m.get(it.submissionId) || []), it]);
    return [...m.entries()];
  }, [srcQ.data]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <Modal opened onClose={onClose} size="xl" title={t('webDocs.pullTitle', { form: srcQ.data?.formName || '' })}>
      <Stack gap="sm">
        <TextInput
          leftSection={<IconSearch size={14} />}
          placeholder={t('webDocs.pullSearch')}
          value={q}
          onChange={({ currentTarget: { value: ev } }) => setQ(ev)}
        />
        {srcQ.isLoading ? (
          <Loader size="sm" />
        ) : !entries.length ? (
          <Text size="sm" c="dimmed">
            {t('webDocs.pullEmpty')}
          </Text>
        ) : (
          <ScrollArea h={380}>
            <Table verticalSpacing={4} highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th />
                  <Table.Th>{t('webDocs.lot')}</Table.Th>
                  <Table.Th>{t('webDocs.pcs')}</Table.Th>
                  <Table.Th>L × W</Table.Th>
                  <Table.Th>{t('app.date')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {entries.map(([sid, items]) => (
                  <Table.Tr key={sid} onClick={() => toggle(sid)} style={{ cursor: 'pointer' }}>
                    <Table.Td>
                      <Checkbox checked={picked.includes(sid)} onChange={() => toggle(sid)} aria-label={items[0].lot} />
                    </Table.Td>
                    <Table.Td>{[...new Set(items.map((x) => x.lot || '—'))].join(', ')}</Table.Td>
                    <Table.Td>{items.reduce((n, x) => n + (x.pieces || 1), 0)}</Table.Td>
                    <Table.Td>
                      {items.length === 1 ? `${items[0].length} × ${items[0].width}` : t('webDocs.pullRows', { n: items.length })}
                    </Table.Td>
                    <Table.Td>{formatDay(items[0].date)}</Table.Td>
                    <Table.Td>
                      {items[0].used && (
                        <Badge size="xs" variant="light" color="gray">
                          {t('webDocs.pullUsed')}
                        </Badge>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button
            disabled={!picked.length}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onImport(picked);
              } catch (e) {
                notifications.show({ color: 'red', message: errorText(e, t).message });
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('webDocs.pullAdd', { n: picked.length })}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
