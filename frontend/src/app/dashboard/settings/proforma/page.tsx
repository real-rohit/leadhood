'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Autocomplete,
  Badge,
  Button,
  Card,
  FileInput,
  Group,
  Image,
  Menu,
  NumberInput,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconCheck,
  IconChevronDown,
  IconEdit,
  IconFileInvoice,
  IconPlus,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-react';
import {
  DocumentsService,
  type BankAccount,
  type DocumentSettings,
  type DocumentTemplate,
  type TemplatePreset,
} from '@/services/documents.service';
import { TemplateEditor, type TemplateDraft } from '@/components/document-settings/TemplateEditor';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useT, type AppKey, type AppT } from '@/i18n/app';

const card = { background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' };
const errMsg = (err: any, t: AppT) => {
  const d = err?.response?.data;
  const list = Array.isArray(d?.errors) ? `: ${d.errors.join(', ')}` : '';
  return (Array.isArray(d?.message) ? d.message.join(', ') : d?.message || err?.message || t('app.tryAgain')) + list;
};

const EMPTY_BANK: BankAccount = { label: '', accountName: '', bankName: '', accountNumber: '' };

function SellerProfile({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['documents', 'settings'], queryFn: DocumentsService.settings });
  const [firms, setFirms] = useState<DocumentSettings[] | null>(null);
  const [defaultFirmId, setDefaultFirmId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    setFirms(data.firms);
    setDefaultFirmId(data.defaultFirmId);
    setSelected((cur) => (cur && data.firms.some((f) => f.id === cur) ? cur : data.defaultFirmId || data.firms[0]?.id || null));
  }, [data]);

  const save = useMutation({
    mutationFn: (list: DocumentSettings[]) =>
      DocumentsService.updateSettings({
        defaultFirmId,
        firms: list.map((v) => ({
          // New firms get their id from the server.
          ...(v.id.startsWith('new-') ? {} : { id: v.id }),
          code: v.code || '',
          companyName: v.companyName,
          address: v.address,
          gstin: v.gstin || '',
          stateCode: v.stateCode || '',
          phone: v.phone || '',
          email: v.email || '',
          website: v.website || '',
          identifiers: v.identifiers.filter((i) => i.label.trim()),
          bankAccounts: v.bankAccounts,
        })),
      }),
    onSuccess: (res) => {
      qc.setQueryData(['documents', 'settings'], res);
      // A firm added just now: select it by its new id.
      if (selected?.startsWith('new-')) setSelected(res.firms[res.firms.length - 1]?.id || null);
      notifications.show({ color: 'green', message: t('app.saved') });
    },
    onError: (err) => notifications.show({ color: 'red', message: errMsg(err, t) }),
  });
  const upload = useMutation({
    mutationFn: ({ kind, file }: { kind: 'logo' | 'signature'; file: File }) => DocumentsService.uploadImage(kind, file, form!.id),
    onSuccess: (res) => {
      qc.setQueryData(['documents', 'settings'], res);
      notifications.show({ color: 'green', message: t('webDocsSettings.imageSaved') });
    },
    onError: (err) => notifications.show({ color: 'red', message: errMsg(err, t) }),
  });

  const form = firms?.find((f) => f.id === selected) || null;
  if (isLoading || !firms || !form) return <Skeleton h={300} radius="md" />;
  const set = (patch: Partial<DocumentSettings>) =>
    setFirms(firms.map((f) => (f.id === form.id ? { ...f, ...patch } : f)));
  const addFirm = () => {
    const id = `new-${Date.now()}`;
    setFirms([...firms, { id, companyName: '', address: '', identifiers: [], bankAccounts: [] }]);
    setSelected(id);
  };
  const removeFirm = async () => {
    if (firms.length < 2 || !(await askConfirm(t('webDocsSettings.firmRemoveConfirm', { name: form.companyName || '—' }), { danger: true }))) return;
    const rest = firms.filter((f) => f.id !== form.id);
    setFirms(rest);
    if (defaultFirmId === form.id) setDefaultFirmId(rest[0].id);
    setSelected(rest[0].id);
  };
  const isNew = form.id.startsWith('new-');
  const savedFirm = data?.firms.find((f) => f.id === form.id);
  const setBank = (i: number, patch: Partial<BankAccount>) =>
    set({ bankAccounts: form.bankAccounts.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const ro = !canEdit;

  return (
    <Card padding="lg" radius="md" style={card}>
      <Stack gap="md">
        <Group justify="space-between">
          <div>
            <Text fw={700}>{t('webDocsSettings.sellerTitle')}</Text>
            <Text size="xs" c="dimmed">
              {t('webDocsSettings.sellerHint')}
            </Text>
          </div>
          {form.companyName && form.address ? (
            <Badge color="green" variant="light">
              {t('webDocsSettings.ready')}
            </Badge>
          ) : (
            <Badge color="orange" variant="light">
              {t('webDocsSettings.notReady')}
            </Badge>
          )}
        </Group>

        {/* One org can sell under several firms (own GSTIN, bank, logo, PI numbers). */}
        <Group gap="xs" wrap="wrap">
          <Select
            value={form.id}
            onChange={(v) => v && setSelected(v)}
            allowDeselect={false}
            w={340}
            data={firms.map((f) => ({
              value: f.id,
              label: `${f.companyName || t('webDocsSettings.firmNew')}${f.id === defaultFirmId ? ' ★' : ''}`,
            }))}
          />
          {!ro && (
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={addFirm}>
              {t('webDocsSettings.firmAdd')}
            </Button>
          )}
          {!ro && form.id !== defaultFirmId && (
            <Button size="xs" variant="subtle" onClick={() => setDefaultFirmId(form.id)}>
              {t('webDocsSettings.firmMakeDefault')}
            </Button>
          )}
          {!ro && firms.length > 1 && (
            <Button size="xs" variant="subtle" color="red" leftSection={<IconTrash size={14} />} onClick={removeFirm}>
              {t('webDocsSettings.firmRemove')}
            </Button>
          )}
        </Group>
        <Text size="xs" c="dimmed">
          {t('webDocsSettings.firmsHint')}
        </Text>

        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput
            label={t('webDocsSettings.firmCode')}
            description={t('webDocsSettings.firmCodeHint', { FIRM: '{FIRM}' })}
            value={form.code || ''}
            disabled={ro}
            maxLength={12}
            onChange={(e) => set({ code: e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })}
          />
          <div />
          <TextInput
            label={t('webDocsSettings.companyName')}
            value={form.companyName}
            disabled={ro}
            required
            onChange={(e) => set({ companyName: e.currentTarget.value })}
          />
          <TextInput
            label={t('webDocsSettings.gstin')}
            value={form.gstin || ''}
            disabled={ro}
            onChange={(e) => set({ gstin: e.currentTarget.value.toUpperCase() })}
            rightSection={
              savedFirm?.gstinCheck && savedFirm.gstin === form.gstin ? (
                savedFirm.gstinCheck.valid ? (
                  <IconCheck size={16} color="var(--mantine-color-green-6)" />
                ) : (
                  <IconX size={16} color="var(--mantine-color-red-6)" />
                )
              ) : null
            }
            description={
              savedFirm?.gstinCheck && savedFirm.gstin === form.gstin && !savedFirm.gstinCheck.valid
                ? t('webDocsSettings.gstinInvalid')
                : undefined
            }
          />
          <Textarea
            label={t('webDocsSettings.address')}
            value={form.address}
            disabled={ro}
            required
            autosize
            minRows={2}
            onChange={(e) => set({ address: e.currentTarget.value })}
          />
          <TextInput
            label={t('webDocsSettings.stateCode')}
            description={t('webDocsSettings.stateCodeHint')}
            value={form.stateCode || ''}
            disabled={ro}
            maxLength={2}
            onChange={(e) => set({ stateCode: e.currentTarget.value.replace(/\D/g, '') })}
          />
          <TextInput label={t('app.phone')} value={form.phone || ''} disabled={ro} onChange={(e) => set({ phone: e.currentTarget.value })} />
          <TextInput label={t('webDocsSettings.email')} value={form.email || ''} disabled={ro} onChange={(e) => set({ email: e.currentTarget.value })} />
          <TextInput label={t('webDocsSettings.website')} value={form.website || ''} disabled={ro} onChange={(e) => set({ website: e.currentTarget.value })} />
        </SimpleGrid>

        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {t('webDocsSettings.identifiers')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webDocsSettings.identifiersHint')}
          </Text>
          {form.identifiers.map((idf, i) => (
            <Group key={i} gap="xs" wrap="nowrap">
              <TextInput
                placeholder={t('webDocsSettings.idLabel')}
                value={idf.label}
                disabled={ro}
                onChange={(e) =>
                  set({ identifiers: form.identifiers.map((x, j) => (j === i ? { ...x, label: e.currentTarget.value } : x)) })
                }
                style={{ flex: 1 }}
              />
              <TextInput
                placeholder={t('webDocsSettings.idValue')}
                value={idf.value}
                disabled={ro}
                onChange={(e) =>
                  set({ identifiers: form.identifiers.map((x, j) => (j === i ? { ...x, value: e.currentTarget.value } : x)) })
                }
                style={{ flex: 2 }}
              />
              {!ro && (
                <ActionIcon variant="subtle" color="red" onClick={() => set({ identifiers: form.identifiers.filter((_, j) => j !== i) })}>
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>
          ))}
          {!ro && (
            <Button
              variant="light"
              size="xs"
              w="fit-content"
              leftSection={<IconPlus size={14} />}
              onClick={() => set({ identifiers: [...form.identifiers, { label: '', value: '' }] })}
            >
              {t('webDocsSettings.addIdentifier')}
            </Button>
          )}
        </Stack>

        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {t('webDocsSettings.banks')}
          </Text>
          {form.bankAccounts.map((b, i) => (
            <Card key={b.id || i} padding="sm" radius="md" style={card}>
              <Group justify="space-between" mb="xs">
                <TextInput
                  placeholder={t('webDocsSettings.bankLabel')}
                  value={b.label}
                  disabled={ro}
                  onChange={(e) => setBank(i, { label: e.currentTarget.value })}
                  fw={600}
                />
                {!ro && (
                  <ActionIcon variant="subtle" color="red" onClick={() => set({ bankAccounts: form.bankAccounts.filter((_, j) => j !== i) })}>
                    <IconTrash size={16} />
                  </ActionIcon>
                )}
              </Group>
              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                <TextInput label={t('webDocsSettings.accountName')} value={b.accountName} disabled={ro} onChange={(e) => setBank(i, { accountName: e.currentTarget.value })} />
                <TextInput label={t('webDocsSettings.bankName')} value={b.bankName} disabled={ro} onChange={(e) => setBank(i, { bankName: e.currentTarget.value })} />
                <TextInput label={t('webDocsSettings.accountNumber')} value={b.accountNumber} disabled={ro} onChange={(e) => setBank(i, { accountNumber: e.currentTarget.value })} />
                <TextInput label="IFSC" value={b.ifsc || ''} disabled={ro} onChange={(e) => setBank(i, { ifsc: e.currentTarget.value.toUpperCase() })} />
                <TextInput label="SWIFT" value={b.swift || ''} disabled={ro} onChange={(e) => setBank(i, { swift: e.currentTarget.value.toUpperCase() })} />
                <TextInput label={t('webDocsSettings.branch')} value={b.branch || ''} disabled={ro} onChange={(e) => setBank(i, { branch: e.currentTarget.value })} />
                <TextInput label={t('webDocsSettings.adCode')} value={b.adCode || ''} disabled={ro} onChange={(e) => setBank(i, { adCode: e.currentTarget.value })} />
                <TextInput label={t('webDocsSettings.intermediary')} value={b.intermediaryBank || ''} disabled={ro} onChange={(e) => setBank(i, { intermediaryBank: e.currentTarget.value })} />
                <TextInput
                  label={t('webDocsSettings.bankCurrency')}
                  placeholder="INR / USD"
                  value={b.currency || ''}
                  disabled={ro}
                  maxLength={8}
                  onChange={(e) => setBank(i, { currency: e.currentTarget.value.toUpperCase() })}
                />
                <TextInput
                  label={t('webDocsSettings.upiId')}
                  description={t('webDocsSettings.upiIdHelp')}
                  placeholder="name@okhdfcbank"
                  value={b.upiId || ''}
                  disabled={ro}
                  maxLength={80}
                  onChange={(e) => setBank(i, { upiId: e.currentTarget.value.trim().toLowerCase() })}
                />
              </SimpleGrid>
            </Card>
          ))}
          {!ro && (
            <Button
              variant="light"
              size="xs"
              w="fit-content"
              leftSection={<IconPlus size={14} />}
              onClick={() => set({ bankAccounts: [...form.bankAccounts, { ...EMPTY_BANK }] })}
            >
              {t('webDocsSettings.addBank')}
            </Button>
          )}
        </Stack>

        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Stack gap={6}>
            <Text size="sm" fw={600}>
              {t('webDocsSettings.logo')}
            </Text>
            {form.logoUrl && <Image src={form.logoUrl} alt="" h={56} w="auto" fit="contain" />}
            {!ro && !isNew && (
              <FileInput
                accept="image/png,image/jpeg,image/webp"
                placeholder={t('webDocsSettings.uploadImage')}
                leftSection={<IconUpload size={14} />}
                onChange={(f) => f && upload.mutate({ kind: 'logo', file: f })}
                disabled={upload.isPending}
              />
            )}
          </Stack>
          <Stack gap={6}>
            <Text size="sm" fw={600}>
              {t('webDocsSettings.signature')}
            </Text>
            <Text size="xs" c="dimmed">
              {form.signatureKey ? t('webDocsSettings.signatureSet') : t('webDocsSettings.signatureNone')}
            </Text>
            {!ro && !isNew && (
              <FileInput
                accept="image/png,image/jpeg,image/webp"
                placeholder={t('webDocsSettings.uploadImage')}
                leftSection={<IconUpload size={14} />}
                onChange={(f) => f && upload.mutate({ kind: 'signature', file: f })}
                disabled={upload.isPending}
              />
            )}
          </Stack>
        </SimpleGrid>

        {!ro && (
          <Group justify="flex-end">
            <Button loading={save.isPending} onClick={() => save.mutate(firms)}>
              {t('app.save')}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}

function Templates({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const templatesQ = useQuery({ queryKey: ['documents', 'templates'], queryFn: () => DocumentsService.templates() });
  const presetsQ = useQuery({ queryKey: ['documents', 'presets'], queryFn: DocumentsService.presets });
  const settingsQ = useQuery({ queryKey: ['documents', 'settings'], queryFn: DocumentsService.settings });
  const chainsQ = useQuery({ queryKey: ['documents', 'chains'], queryFn: DocumentsService.chains, enabled: canEdit });
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['documents', 'templates'] });
  const save = useMutation({
    mutationFn: (d: TemplateDraft) =>
      d.id
        ? DocumentsService.updateTemplate(d.id, { name: d.name, config: d.config, isDefault: d.isDefault || undefined })
        : DocumentsService.createTemplate({ name: d.name, config: d.config, isDefault: d.isDefault, preset: d.kind === 'packing_list' ? 'packing_list' : undefined }),
    onSuccess: () => {
      invalidate();
      setDraft(null);
      notifications.show({ color: 'green', message: t('app.saved') });
    },
    onError: (err) => notifications.show({ color: 'red', message: errMsg(err, t) }),
  });
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => DocumentsService.updateTemplate(id, { isActive }),
    onSuccess: invalidate,
    onError: (err) => notifications.show({ color: 'red', message: errMsg(err, t) }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => DocumentsService.deleteTemplate(id),
    onSuccess: (res) => {
      invalidate();
      notifications.show({ color: 'green', message: res.archived ? t('webDocsSettings.archived') : t('webDocsSettings.deleted') });
    },
    onError: (err) => notifications.show({ color: 'red', message: errMsg(err, t) }),
  });

  const startFromPreset = (p: TemplatePreset) =>
    setDraft({ name: p.name, kind: p.kind, isDefault: false, config: structuredClone(p.config) });
  const open = (tpl: DocumentTemplate) =>
    setDraft({ id: tpl.id, name: tpl.name, kind: tpl.kind, isDefault: tpl.isDefault, config: structuredClone(tpl.config) });
  const confirmDelete = async (tpl: DocumentTemplate) => {
    if (await askConfirm(t('webDocsSettings.deleteConfirm', { name: tpl.name }), { danger: true })) remove.mutate(tpl.id);
  };

  const templates = templatesQ.data || [];
  return (
    <Card padding="lg" radius="md" style={card}>
      <Stack gap="md">
        <Group justify="space-between">
          <div>
            <Text fw={700}>{t('webDocsSettings.templatesTitle')}</Text>
            <Text size="xs" c="dimmed">
              {t('webDocsSettings.templatesHint')}
            </Text>
          </div>
          {canEdit && (
            <Menu position="bottom-end">
              <Menu.Target>
                <Button leftSection={<IconPlus size={16} />} rightSection={<IconChevronDown size={14} />}>
                  {t('webDocsSettings.newTemplate')}
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>{t('webDocsSettings.startFrom')}</Menu.Label>
                {(presetsQ.data || []).map((p) => (
                  <Menu.Item key={p.key} onClick={() => startFromPreset(p)}>
                    {p.name}
                  </Menu.Item>
                ))}
              </Menu.Dropdown>
            </Menu>
          )}
        </Group>
        {templatesQ.isLoading ? (
          <Skeleton h={80} />
        ) : !templates.length ? (
          <Alert color="orange" variant="light">
            {t('webDocsSettings.noTemplates')}
          </Alert>
        ) : (
          <Table.ScrollContainer minWidth={560} type="native">
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('app.name')}</Table.Th>
                  <Table.Th>{t('webDocsSettings.kind')}</Table.Th>
                  <Table.Th>{t('webDocsSettings.numberPattern')}</Table.Th>
                  <Table.Th>{t('webDocsSettings.active')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {templates.map((tpl) => (
                  <Table.Tr key={tpl.id}>
                    <Table.Td>
                      <Group gap={6}>
                        <Text size="sm" fw={600}>
                          {tpl.name}
                        </Text>
                        {tpl.isDefault && (
                          <Badge size="xs" variant="light">
                            {t('webDocsSettings.default')}
                          </Badge>
                        )}
                      </Group>
                      <Text size="xs" c="dimmed">
                        {tpl.config.currency} · {t(TAX_MODE_KEY[tpl.config.taxMode] ?? 'webDocsSettings.taxNone')}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{tpl.kind === 'packing_list' ? t('webDocsSettings.kindPacking') : t('webDocsSettings.kindProforma')}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" ff="monospace">
                        {tpl.config.numberPattern}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Switch
                        checked={tpl.isActive}
                        disabled={!canEdit}
                        onChange={(e) => toggle.mutate({ id: tpl.id, isActive: e.currentTarget.checked })}
                      />
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} justify="flex-end" wrap="nowrap">
                        <ActionIcon variant="subtle" onClick={() => open(tpl)}>
                          <IconEdit size={16} />
                        </ActionIcon>
                        {canEdit && (
                          <ActionIcon variant="subtle" color="red" onClick={() => confirmDelete(tpl)}>
                            <IconTrash size={16} />
                          </ActionIcon>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>
      <TemplateEditor
        opened={!!draft}
        draft={draft}
        readOnly={!canEdit}
        banks={(settingsQ.data?.firms || []).flatMap((f) =>
          f.bankAccounts.map((b) => ({ ...b, label: `${f.companyName || f.code || ''} · ${b.label}` })),
        )}
        firms={(settingsQ.data?.firms || []).map((f) => ({ id: f.id, name: f.companyName || f.code || f.id }))}
        chains={chainsQ.data?.chains || []}
        tokens={chainsQ.data?.tokens || []}
        saving={save.isPending}
        onClose={() => setDraft(null)}
        onSave={(d) => save.mutate(d)}
      />
    </Card>
  );
}

function HsnRates({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const ratesQ = useQuery({ queryKey: ['documents', 'hsn-rates'], queryFn: DocumentsService.hsnRates });
  const masterQ = useQuery({ queryKey: ['documents', 'hsn-master'], queryFn: DocumentsService.hsnMasterStatus });
  const [code, setCode] = useState('');
  const [rate, setRate] = useState<number | string>(18);
  const [from, setFrom] = useState('');
  const [note, setNote] = useState('');
  const [q] = useDebouncedValue(code, 300);
  const searchQ = useQuery({
    queryKey: ['documents', 'hsn-search', q],
    queryFn: () => DocumentsService.searchHsn(q, 15),
    enabled: q.trim().length >= 2,
  });
  const options = useMemo(
    () =>
      (searchQ.data || []).map((r) => ({
        value: r.code,
        label: `${r.code} – ${r.description.slice(0, 90)}`,
      })),
    [searchQ.data],
  );

  const save = useMutation({
    mutationFn: () =>
      DocumentsService.setHsnRate({
        code: code.replace(/\D/g, ''),
        taxRatePct: Number(rate),
        effectiveFrom: from || undefined,
        note: note || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents', 'hsn-rates'] });
      setCode('');
      setNote('');
      notifications.show({ color: 'green', message: t('app.saved') });
    },
    onError: (err) => notifications.show({ color: 'red', message: errMsg(err, t) }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => DocumentsService.deleteHsnRate(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents', 'hsn-rates'] }),
    onError: (err) => notifications.show({ color: 'red', message: errMsg(err, t) }),
  });
  return (
    <Card padding="lg" radius="md" style={card}>
      <Stack gap="md">
        <div>
          <Text fw={700}>{t('webDocsSettings.hsnTitle')}</Text>
          <Text size="xs" c="dimmed">
            {t('webDocsSettings.hsnHint')}
          </Text>
        </div>
        <Alert variant="light" color="blue">
          {t('webDocsSettings.hsnRateWarning')}
        </Alert>
        <Text size="xs" c="dimmed">
          {masterQ.data?.count
            ? t('webDocsSettings.hsnDirectory', { n: masterQ.data.count })
            : t('webDocsSettings.hsnDirectoryEmpty')}
        </Text>
        {!!masterQ.data?.lastUpdatedAt && (
          <Text size="xs" c="dimmed">
            {t('webDocsSettings.hsnUpdated', {
              date: new Date(masterQ.data.lastUpdatedAt).toLocaleDateString('en-IN'),
              days: masterQ.data.refreshDays,
            })}
          </Text>
        )}
        {canEdit && (
          <Group align="flex-end" gap="xs" wrap="wrap">
            <Autocomplete
              label={t('webDocsSettings.hsnCode')}
              placeholder={t('webDocsSettings.hsnSearch')}
              value={code}
              onChange={setCode}
              data={options}
              filter={({ options: o }) => o}
              style={{ flex: 2, minWidth: 220 }}
            />
            <NumberInput label={t('webDocsSettings.gstPct')} value={rate} onChange={setRate} min={0} max={100} suffix="%" w={110} />
            <TextInput
              label={t('webDocsSettings.effectiveFrom')}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.currentTarget.value)}
              w={160}
            />
            <TextInput label={t('app.notes')} value={note} onChange={(e) => setNote(e.currentTarget.value)} style={{ flex: 1, minWidth: 140 }} />
            <Button
              loading={save.isPending}
              disabled={!/^\d{2,8}$/.test(code.replace(/\D/g, '').slice(0, 8)) || rate === ''}
              onClick={() => save.mutate()}
            >
              {t('app.save')}
            </Button>
          </Group>
        )}

        {ratesQ.isLoading ? (
          <Skeleton h={60} />
        ) : !(ratesQ.data || []).length ? (
          <Text size="sm" c="dimmed">
            {t('webDocsSettings.noRates')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={560} type="native">
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webDocsSettings.hsnCode')}</Table.Th>
                  <Table.Th>{t('webDocsSettings.description')}</Table.Th>
                  <Table.Th>{t('webDocsSettings.gstPct')}</Table.Th>
                  <Table.Th>{t('webDocsSettings.effectiveFrom')}</Table.Th>
                  <Table.Th>{t('app.notes')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(ratesQ.data || []).map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td ff="monospace">{r.code}</Table.Td>
                    <Table.Td>
                      <Text size="xs" lineClamp={2}>
                        {r.description || '—'}
                      </Text>
                    </Table.Td>
                    <Table.Td>{Number(r.taxRatePct)}%</Table.Td>
                    <Table.Td>{r.effectiveFrom}</Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.note || ''}</Text>
                    </Table.Td>
                    <Table.Td>
                      {canEdit && (
                        <Group gap={4} justify="flex-end" wrap="nowrap">
                          <ActionIcon
                            variant="subtle"
                            onClick={() => {
                              setCode(r.code);
                              setRate(Number(r.taxRatePct));
                              setFrom(r.effectiveFrom);
                              setNote(r.note || '');
                            }}
                          >
                            <IconEdit size={16} />
                          </ActionIcon>
                          <ActionIcon variant="subtle" color="red" onClick={() => remove.mutate(r.id)}>
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Group>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>
    </Card>
  );
}

export default function ProformaSettingsPage() {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission(Permission.MANAGE_SETTINGS);
  return (
    <Stack gap="lg" maw={1080}>
      <Group gap="sm">
        <IconFileInvoice size={26} />
        <div>
          <Title order={3}>{t('webDocsSettings.nav')}</Title>
          <Text size="sm" c="dimmed">
            {t('webDocsSettings.pageHint')}
          </Text>
        </div>
      </Group>
      {!canEdit && (
        <Alert variant="light" color="gray">
          {t('webDocsSettings.readOnly')}
        </Alert>
      )}
      <SellerProfile canEdit={canEdit} />
      <Templates canEdit={canEdit} />
      <HsnRates canEdit={canEdit} />
    </Stack>
  );
}

/** Tax mode in words (same labels as the template editor), not the stored value (india_gst). */
const TAX_MODE_KEY: Record<string, AppKey> = {
  india_gst: 'webDocsSettings.taxIndiaGst',
  export_lut: 'webDocsSettings.taxExportLut',
  export_igst: 'webDocsSettings.taxExportIgst',
  simple: 'webDocsSettings.taxSimple',
  none: 'webDocsSettings.taxNone',
};
