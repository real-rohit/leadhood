'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TeamService } from '@/services/team.service';
import {
  ActionIcon,
  Button,
  Card,
  Divider,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  MultiSelect,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEye, IconPlus, IconTrash } from '@tabler/icons-react';
import type {
  BankAccount,
  ChainOption,
  DocumentKind,
  DocumentTemplateConfig,
  PackingConfig,
  PackingSourceConfig,
  PaymentSyncConfig,
  TemplateBlock,
  TemplateCharge,
  TemplateColumn,
} from '@/services/documents.service';
import { useT, type AppT } from '@/i18n/app';
import { OpsFormsService, type OpsForm, type OpsFieldDefinition } from '@/services/operations.service';
import { api } from '@/utils/api';
import { PACKING_UNIT_PRESETS, unitPresetKey } from '@/components/proformas/proforma-calc';

/** Every answer key of an ops form, nested follow-ups and repeat groups included. */
function formFieldOptions(form: OpsForm | undefined, allForms: OpsForm[] = []) {
  const out: { value: string; label: string }[] = [];
  const walk = (fields: OpsFieldDefinition[] | undefined, prefix: string, depth = 0) => {
    for (const f of fields || []) {
      if (!f?.key || ['heading', 'description', 'divider'].includes(String(f.type))) continue;
      out.push({ value: f.key, label: `${prefix}${f.label || f.key} (${f.key})` });
      if (f.fields?.length) walk(f.fields, `${prefix}${f.label || f.key} › `, depth);
      // Subform rows live in another form: list its questions too (one row per item).
      const ref = (f as { referenceFormId?: string }).referenceFormId;
      if (String(f.type) === 'subform' && ref && depth < 1) {
        const child = allForms.find((x) => x.id === ref);
        if (child) walk(child.fields, `${prefix}${f.label || f.key} › `, depth + 1);
      }
    }
  };
  walk(form?.fields, '');
  return out;
}

function useOpsForms(enabled: boolean) {
  return useQuery({
    queryKey: ['ops-forms-for-pi'],
    queryFn: () => OpsFormsService.listForms(),
    enabled,
    staleTime: 60_000,
  });
}

/** Packing rows: by hand, pulled from a production form, or both. */
function PackingSourceEditor({
  value,
  columns,
  onChange,
  readOnly,
  t,
}: {
  value: PackingSourceConfig | undefined;
  columns: TemplateColumn[];
  onChange: (v: PackingSourceConfig) => void;
  readOnly: boolean;
  t: AppT;
}) {
  const src: PackingSourceConfig = value || { mode: 'manual' };
  const formsQ = useOpsForms(src.mode !== 'manual');
  const forms = (formsQ.data || []).filter((f) => f.status === 'published');
  const form = forms.find((f) => f.id === src.formId);
  const fieldData = formFieldOptions(form, formsQ.data || []);
  const set = (patch: Partial<PackingSourceConfig>) => onChange({ ...src, ...patch });
  const fieldSelect = (label: string, key: keyof PackingSourceConfig, hint?: string) => (
    <Select
      label={label}
      description={hint}
      clearable
      searchable
      disabled={readOnly || !form}
      value={(src[key] as string) || null}
      onChange={(v) => set({ [key]: v || null } as Partial<PackingSourceConfig>)}
      data={fieldData}
    />
  );
  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        {t('webDocsSettings.packSource')}
      </Text>
      <SegmentedControl
        disabled={readOnly}
        value={src.mode}
        onChange={(v) => set({ mode: v as PackingSourceConfig['mode'] })}
        data={[
          { value: 'manual', label: t('webDocsSettings.packSourceManual') },
          { value: 'chain', label: t('webDocsSettings.packSourceChain') },
          { value: 'both', label: t('webDocsSettings.packSourceBoth') },
        ]}
      />
      <Text size="xs" c="dimmed">
        {t('webDocsSettings.packSourceHint')}
      </Text>
      {src.mode !== 'manual' && (
        <>
          <Select
            label={t('webDocsSettings.packForm')}
            searchable
            disabled={readOnly}
            value={src.formId || null}
            onChange={(v) => set({ formId: v || null })}
            data={forms.map((f) => ({ value: f.id, label: f.name }))}
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            {fieldSelect(t('webDocsSettings.packLotField'), 'lotField')}
            {fieldSelect(t('webDocsSettings.packPiecesField'), 'piecesField', t('webDocsSettings.packPiecesHint'))}
            {fieldSelect(t('webDocsSettings.packLengthField'), 'lengthField')}
            {fieldSelect(t('webDocsSettings.packWidthField'), 'widthField')}
            {fieldSelect(t('webDocsSettings.packRowsKey'), 'rowsKey', t('webDocsSettings.packRowsKeyHint'))}
            {fieldSelect(t('webDocsSettings.packLessLengthField'), 'lessLengthField')}
            {fieldSelect(t('webDocsSettings.packLessWidthField'), 'lessWidthField')}
            {fieldSelect(t('webDocsSettings.packUnitField'), 'unitField', t('webDocsSettings.packUnitFieldHint'))}
          </SimpleGrid>
          <Switch
            label={t('webDocsSettings.packAutoCreate')}
            description={t('webDocsSettings.packAutoCreateHint')}
            checked={!!src.autoCreate}
            disabled={readOnly || !form}
            onChange={(e) => set({ autoCreate: e.currentTarget.checked })}
          />
          {src.autoCreate && fieldSelect(t('webDocsSettings.packPiField'), 'piField', t('webDocsSettings.packPiFieldHint'))}
          {columns.length > 0 && (
            <Stack gap={4}>
              <Text size="xs" fw={600}>
                {t('webDocsSettings.packColumnMap')}
              </Text>
              {columns.map((c) => (
                <Group key={c.key} gap="xs" wrap="nowrap">
                  <Text size="sm" style={{ flex: 1 }}>
                    {c.label}
                  </Text>
                  <Select
                    size="xs"
                    style={{ flex: 1 }}
                    clearable
                    searchable
                    disabled={readOnly || !form}
                    value={src.columnMap?.[c.key] || null}
                    data={fieldData}
                    onChange={(v) => {
                      const map = { ...(src.columnMap || {}) };
                      if (v) map[c.key] = v;
                      else delete map[c.key];
                      set({ columnMap: map });
                    }}
                  />
                </Group>
              ))}
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}

/** Lead stage moves, validity reminder, and the FMS payment form link. */
function AutomationEditor({
  cfg,
  setCfg,
  readOnly,
  t,
}: {
  cfg: DocumentTemplateConfig;
  setCfg: (p: Partial<DocumentTemplateConfig>) => void;
  readOnly: boolean;
  t: AppT;
}) {
  const stagesQ = useQuery<{ id: string; name: string }[]>({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages'),
  });
  const stageData = (stagesQ.data || []).map((s) => ({ value: s.id, label: s.name }));
  const sync: PaymentSyncConfig = cfg.paymentSync || {};
  const formsQ = useOpsForms(true);
  const forms = (formsQ.data || []).filter((f) => f.status === 'published');
  const form = forms.find((f) => f.id === sync.formId);
  const fieldData = formFieldOptions(form);
  const statusField = (function find(fields: OpsFieldDefinition[] | undefined): OpsFieldDefinition | undefined {
    for (const f of fields || []) {
      if (f.key === sync.statusField) return f;
      const inner = find(f.fields);
      if (inner) return inner;
    }
    return undefined;
  })(form?.fields);
  const setSync = (patch: Partial<PaymentSyncConfig>) => setCfg({ paymentSync: { ...sync, ...patch } });
  const syncField = (label: string, key: keyof PaymentSyncConfig) => (
    <Select
      label={label}
      clearable
      searchable
      disabled={readOnly || !form}
      value={(sync[key] as string) || null}
      onChange={(v) => setSync({ [key]: v || null } as Partial<PaymentSyncConfig>)}
      data={fieldData}
    />
  );
  return (
    <Stack gap="sm">
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <Select
          label={t('webDocsSettings.onAcceptStage')}
          placeholder={t('webDocsSettings.stageNoMove')}
          clearable
          disabled={readOnly}
          value={cfg.onAcceptStageId || null}
          onChange={(v) => setCfg({ onAcceptStageId: v || null })}
          data={stageData}
        />
        <Select
          label={t('webDocsSettings.onPaidStage')}
          placeholder={t('webDocsSettings.stageNoMove')}
          clearable
          disabled={readOnly}
          value={cfg.onPaidStageId || null}
          onChange={(v) => setCfg({ onPaidStageId: v || null })}
          data={stageData}
        />
        <NumberInput
          label={t('webDocsSettings.reminderDays')}
          description={t('webDocsSettings.reminderDaysHint')}
          min={0}
          max={30}
          disabled={readOnly}
          value={cfg.reminderDaysBefore ?? 1}
          onChange={(v) => setCfg({ reminderDaysBefore: Math.max(0, Math.min(30, Math.round(Number(v) || 0))) })}
        />
      </SimpleGrid>
      <Divider />
      <Text size="sm" fw={600}>
        {t('webDocsSettings.paySync')}
      </Text>
      <Text size="xs" c="dimmed">
        {t('webDocsSettings.paySyncHint')}
      </Text>
      <Select
        label={t('webDocsSettings.paySyncForm')}
        placeholder={t('webDocsSettings.paySyncOff')}
        clearable
        searchable
        disabled={readOnly}
        value={sync.formId || null}
        onChange={(v) =>
          setCfg({
            paymentSync: v
              ? { formId: v, orderField: null, amountField: null, utrField: null, statusField: null, paidValue: null }
              : null,
          })
        }
        data={forms.map((f) => ({ value: f.id, label: f.name }))}
      />
      {form && (
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {syncField(t('webDocsSettings.paySyncOrder'), 'orderField')}
          {syncField(t('webDocsSettings.paySyncAmount'), 'amountField')}
          {syncField(t('webDocsSettings.paySyncUtr'), 'utrField')}
          {syncField(t('webDocsSettings.paySyncStatus'), 'statusField')}
          {statusField && (
            <Select
              label={t('webDocsSettings.paySyncPaid')}
              clearable
              disabled={readOnly}
              value={sync.paidValue || null}
              onChange={(v) => setSync({ paidValue: v || null })}
              data={(statusField.options || []).map((o) => ({ value: o, label: o }))}
            />
          )}
        </SimpleGrid>
      )}
    </Stack>
  );
}

const card = { background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' };

/** Same key rule as the backend: letters, digits, underscore. */
/** The number-pattern tokens shown as they are in the hint (t() would fill {FIRM} etc. as params). */
const NUMBER_TOKENS = { FIRM: '{FIRM}', FY: '{FY}', YYYY: '{YYYY}', MM: '{MM}' };

export const toKey = (label: string, fallback: string) =>
  (label || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || fallback;

function financialYear(d: Date) {
  const y = d.getFullYear();
  const start = d.getMonth() >= 3 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/** Live example of a number pattern, like the backend's formatDocumentNumber. */
export function exampleNumber(pattern: string, seq = 1, d = new Date(), firmCode = 'SRS') {
  return (pattern || '')
    .replace(/\{FIRM\}/g, firmCode)
    .replace(/\{FY\}/g, financialYear(d))
    .replace(/\{YYYY\}/g, String(d.getFullYear()))
    .replace(/\{YY\}/g, String(d.getFullYear()).slice(2))
    .replace(/\{MM\}/g, String(d.getMonth() + 1).padStart(2, '0'))
    .replace(/\{SEQ(?::(\d+))?\}/g, (_m, w) => String(seq).padStart(Number(w || 1), '0'));
}

const numOrNull = (v: string | number) => (v === '' || v === null || v === undefined ? null : Number(v));

function ColumnsEditor({
  value,
  onChange,
  readOnly,
}: {
  value: TemplateColumn[];
  onChange: (v: TemplateColumn[]) => void;
  readOnly: boolean;
}) {
  const { t } = useT();
  const set = (i: number, patch: Partial<TemplateColumn>) =>
    onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <Stack gap="xs">
      {value.map((c, i) => (
        <Group key={i} align="flex-end" wrap="nowrap" gap="xs">
          <TextInput
            label={i === 0 ? t('webDocsSettings.colLabel') : undefined}
            value={c.label}
            disabled={readOnly}
            onChange={(e) => set(i, { label: e.currentTarget.value, key: c.key || toKey(e.currentTarget.value, `col${i + 1}`) })}
            style={{ flex: 2 }}
          />
          <Select
            label={i === 0 ? t('webDocsSettings.colType') : undefined}
            data={[
              { value: 'text', label: t('webDocsSettings.typeText') },
              { value: 'number', label: t('webDocsSettings.typeNumber') },
              { value: 'select', label: t('webDocsSettings.typeSelect') },
            ]}
            value={c.type}
            disabled={readOnly}
            onChange={(v) => set(i, { type: (v as TemplateColumn['type']) || 'text' })}
            style={{ flex: 1 }}
            allowDeselect={false}
          />
          {c.type === 'select' && (
            <TagsInput
              label={i === 0 ? t('webDocsSettings.colOptions') : undefined}
              value={c.options || []}
              disabled={readOnly}
              onChange={(v) => set(i, { options: v })}
              style={{ flex: 2 }}
            />
          )}
          <Switch
            label={t('app.required')}
            checked={!!c.required}
            disabled={readOnly}
            onChange={(e) => set(i, { required: e.currentTarget.checked })}
            mb={8}
          />
          {!readOnly && (
            <ActionIcon variant="subtle" color="red" mb={4} onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <IconTrash size={16} />
            </ActionIcon>
          )}
        </Group>
      ))}
      {!readOnly && (
        <Button
          variant="light"
          size="xs"
          leftSection={<IconPlus size={14} />}
          onClick={() => onChange([...value, { key: '', label: '', type: 'text' }])}
          w="fit-content"
        >
          {t('webDocsSettings.addColumn')}
        </Button>
      )}
    </Stack>
  );
}

function BlocksEditor({
  value,
  onChange,
  readOnly,
}: {
  value: TemplateBlock[];
  onChange: (v: TemplateBlock[]) => void;
  readOnly: boolean;
}) {
  const { t } = useT();
  const set = (i: number, patch: Partial<TemplateBlock>) =>
    onChange(value.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  return (
    <Stack gap="sm">
      {value.map((b, i) => (
        <Card key={i} padding="sm" radius="md" style={card}>
          <Stack gap="xs">
            <Group align="flex-end" gap="xs">
              <Switch
                checked={b.enabled}
                disabled={readOnly}
                onChange={(e) => set(i, { enabled: e.currentTarget.checked })}
                mb={8}
              />
              <TextInput
                label={t('webDocsSettings.blockTitle')}
                value={b.title}
                disabled={readOnly}
                onChange={(e) => set(i, { title: e.currentTarget.value, key: b.key || toKey(e.currentTarget.value, `block${i + 1}`) })}
                style={{ flex: 1 }}
              />
              {!readOnly && (
                <ActionIcon variant="subtle" color="red" mb={4} onClick={() => onChange(value.filter((_, j) => j !== i))}>
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>
            {b.fields.map((f, fi) => (
              <Group key={fi} gap="xs" align="flex-end" wrap="nowrap" pl="xl">
                <TextInput
                  placeholder={t('webDocsSettings.fieldLabel')}
                  value={f.label}
                  disabled={readOnly}
                  onChange={(e) =>
                    set(i, {
                      fields: b.fields.map((x, k) =>
                        k === fi ? { ...x, label: e.currentTarget.value, key: x.key || toKey(e.currentTarget.value, `field${fi + 1}`) } : x,
                      ),
                    })
                  }
                  style={{ flex: 1 }}
                />
                <TextInput
                  placeholder={t('webDocsSettings.fieldDefault')}
                  value={f.defaultValue || ''}
                  disabled={readOnly}
                  onChange={(e) =>
                    set(i, { fields: b.fields.map((x, k) => (k === fi ? { ...x, defaultValue: e.currentTarget.value } : x)) })
                  }
                  style={{ flex: 1 }}
                />
                {!readOnly && (
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    mb={4}
                    onClick={() => set(i, { fields: b.fields.filter((_, k) => k !== fi) })}
                  >
                    <IconTrash size={14} />
                  </ActionIcon>
                )}
              </Group>
            ))}
            {!readOnly && (
              <Button
                variant="subtle"
                size="xs"
                ml="xl"
                leftSection={<IconPlus size={14} />}
                onClick={() => set(i, { fields: [...b.fields, { key: '', label: '' }] })}
                w="fit-content"
              >
                {t('webDocsSettings.addField')}
              </Button>
            )}
          </Stack>
        </Card>
      ))}
      {!readOnly && (
        <Button
          variant="light"
          size="xs"
          leftSection={<IconPlus size={14} />}
          onClick={() => onChange([...value, { key: '', title: '', enabled: true, fields: [] }])}
          w="fit-content"
        >
          {t('webDocsSettings.addBlock')}
        </Button>
      )}
    </Stack>
  );
}

function ChargesEditor({
  value,
  onChange,
  readOnly,
}: {
  value: TemplateCharge[];
  onChange: (v: TemplateCharge[]) => void;
  readOnly: boolean;
}) {
  const { t } = useT();
  const set = (i: number, patch: Partial<TemplateCharge>) =>
    onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <Stack gap="xs">
      {value.map((c, i) => (
        <Group key={i} gap="xs" align="flex-end" wrap="nowrap">
          <TextInput
            label={i === 0 ? t('webDocsSettings.chargeLabel') : undefined}
            value={c.label}
            disabled={readOnly}
            onChange={(e) => set(i, { label: e.currentTarget.value, key: c.key || toKey(e.currentTarget.value, `charge${i + 1}`) })}
            style={{ flex: 2 }}
          />
          <NumberInput
            label={i === 0 ? t('webDocsSettings.chargeDefault') : undefined}
            value={c.defaultAmount ?? ''}
            disabled={readOnly}
            min={0}
            onChange={(v) => set(i, { defaultAmount: v === '' ? undefined : Number(v) })}
            style={{ flex: 1 }}
          />
          <Switch
            label={t('webDocsSettings.chargeTaxable')}
            checked={c.taxable}
            disabled={readOnly}
            onChange={(e) => set(i, { taxable: e.currentTarget.checked })}
            mb={8}
          />
          {!readOnly && (
            <ActionIcon variant="subtle" color="red" mb={4} onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <IconTrash size={16} />
            </ActionIcon>
          )}
        </Group>
      ))}
      {!readOnly && (
        <Button
          variant="light"
          size="xs"
          leftSection={<IconPlus size={14} />}
          onClick={() => onChange([...value, { key: '', label: '', taxable: true }])}
          w="fit-content"
        >
          {t('webDocsSettings.addCharge')}
        </Button>
      )}
    </Stack>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Stack gap="xs">
      <Divider label={<Text fw={700} size="sm">{title}</Text>} labelPosition="left" />
      {hint && (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      )}
      {children}
    </Stack>
  );
}

export type TemplateDraft = {
  id?: string;
  name: string;
  kind: DocumentKind;
  isDefault: boolean;
  config: DocumentTemplateConfig;
};

export function TemplateEditor({
  opened,
  draft,
  readOnly,
  banks,
  firms = [],
  chains,
  tokens,
  saving,
  onClose,
  onSave,
}: {
  opened: boolean;
  draft: TemplateDraft | null;
  readOnly: boolean;
  banks: BankAccount[];
  /** The org's seller firms (a format can print under one by default). */
  firms?: { id: string; name: string }[];
  chains: ChainOption[];
  tokens: string[];
  saving: boolean;
  onClose: () => void;
  onSave: (d: TemplateDraft) => void;
}) {
  const teamQ = useQuery({ queryKey: ['team', 'users'], queryFn: TeamService.listUsers, enabled: opened });
  const { t } = useT();
  const [d, setD] = useState<TemplateDraft | null>(draft);
  useEffect(() => setD(draft), [draft]);
  const cfg = d?.config;
  const setCfg = (patch: Partial<DocumentTemplateConfig>) =>
    setD((x) => (x ? { ...x, config: { ...x.config, ...patch } } : x));
  const setDefaults = (patch: Partial<DocumentTemplateConfig['defaults']>) =>
    cfg && setCfg({ defaults: { ...cfg.defaults, ...patch } });
  const setPacking = (patch: Partial<PackingConfig>) =>
    cfg &&
    setCfg({
      packing: {
        ...(cfg.packing || { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] }),
        ...patch,
      },
    });
  const chain = useMemo(() => chains.find((c) => c.id === cfg?.acceptanceChainId), [chains, cfg?.acceptanceChainId]);
  const variables = Object.entries(cfg?.defaults.variables || {});
  // Sample document with the settings as they are now (not saved yet), same page the PDF prints.
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const showPreview = async () => {
    if (!d) return;
    setPreviewing(true);
    try {
      const r = await api.post<{ html: string }>('/proformas/format-preview', { kind: d.kind, name: d.name, config: d.config });
      setPreviewHtml(r.html);
    } catch (e: any) {
      notifications.show({ color: 'red', message: e?.message || String(e) });
    } finally {
      setPreviewing(false);
    }
  };

  if (!d || !cfg) return null;
  const isPacking = d.kind === 'packing_list';
  const tokenData = [
    { value: '', label: t('webDocsSettings.tokenAuto') },
    ...tokens.map((k) => ({ value: k, label: k })),
  ];

  return (
    <>
    <Modal
      opened={opened}
      onClose={onClose}
      size="xl"
      title={<Text fw={700}>{d.id ? t('webDocsSettings.editTemplate') : t('webDocsSettings.newTemplate')}</Text>}
    >
      <Stack gap="md">
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput
            label={t('webDocsSettings.templateName')}
            value={d.name}
            disabled={readOnly}
            onChange={(e) => setD({ ...d, name: e.currentTarget.value })}
            required
          />
          <Switch
            label={t(isPacking ? 'webDocsSettings.makeDefaultPacking' : 'webDocsSettings.makeDefault')}
            checked={d.isDefault}
            disabled={readOnly}
            onChange={(e) => setD({ ...d, isDefault: e.currentTarget.checked })}
            mt="xl"
          />
          <TextInput
            label={t('webDocsSettings.docTitle')}
            value={cfg.title}
            disabled={readOnly}
            onChange={(e) => setCfg({ title: e.currentTarget.value })}
          />
          <TextInput
            label={t('webDocsSettings.subtitle')}
            value={cfg.subtitle || ''}
            disabled={readOnly}
            onChange={(e) => setCfg({ subtitle: e.currentTarget.value })}
          />
        </SimpleGrid>

        {!isPacking && (
          <Section title={t('webDocsSettings.secTax')}>
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <Select
                label={t('webDocsSettings.taxMode')}
                allowDeselect={false}
                disabled={readOnly}
                value={cfg.taxMode}
                onChange={(v) => v && setCfg({ taxMode: v as DocumentTemplateConfig['taxMode'] })}
                data={[
                  { value: 'india_gst', label: t('webDocsSettings.taxIndiaGst') },
                  { value: 'export_lut', label: t('webDocsSettings.taxExportLut') },
                  { value: 'export_igst', label: t('webDocsSettings.taxExportIgst') },
                  { value: 'simple', label: t('webDocsSettings.taxSimple') },
                  { value: 'none', label: t('webDocsSettings.taxNone') },
                ]}
              />
              <TextInput
                label={t('webDocsSettings.currency')}
                value={cfg.currency}
                disabled={readOnly}
                onChange={(e) => setCfg({ currency: e.currentTarget.value.toUpperCase() })}
                maxLength={8}
              />
              <NumberInput
                label={t('webDocsSettings.defaultTax')}
                value={cfg.defaults.taxRatePct}
                disabled={readOnly}
                min={0}
                max={100}
                suffix="%"
                onChange={(v) => setDefaults({ taxRatePct: Number(v) || 0 })}
              />
              <Select
                label={t('webDocsSettings.hsnDigits')}
                allowDeselect={false}
                disabled={readOnly}
                value={String(cfg.hsnDigits)}
                onChange={(v) => setCfg({ hsnDigits: Number(v) })}
                data={[
                  { value: '0', label: t('webDocsSettings.hsnHidden') },
                  { value: '4', label: '4' },
                  { value: '6', label: '6' },
                  { value: '8', label: '8' },
                ]}
              />
              <TextInput
                label={t('webDocsSettings.hsnLabel')}
                value={cfg.hsnLabel}
                disabled={readOnly}
                onChange={(e) => setCfg({ hsnLabel: e.currentTarget.value })}
              />
              <Switch
                label={t('webDocsSettings.roundTotal')}
                checked={cfg.defaults.roundTotal}
                disabled={readOnly}
                onChange={(e) => setDefaults({ roundTotal: e.currentTarget.checked })}
                mt="xl"
              />
            </SimpleGrid>
          </Section>
        )}

        {!isPacking && (
          <Section title={t('webDocsSettings.secItems')} hint={t('webDocsSettings.secItemsHint')}>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TagsInput
                label={t('webDocsSettings.units')}
                value={cfg.units}
                disabled={readOnly}
                onChange={(v) => setCfg({ units: v })}
              />
              <TextInput
                label={t('webDocsSettings.defaultUnit')}
                value={cfg.defaults.unit}
                disabled={readOnly}
                onChange={(e) => setDefaults({ unit: e.currentTarget.value })}
              />
            </SimpleGrid>
            <Text size="sm" fw={600}>
              {t('webDocsSettings.columns')}
            </Text>
            <ColumnsEditor value={cfg.columns} onChange={(v) => setCfg({ columns: v })} readOnly={readOnly} />
          </Section>
        )}

        {isPacking && (
          <Section title={t('webDocsSettings.secPacking')} hint={t('webDocsSettings.secPackingHint')}>
            <Select
              label={t('webDocsSettings.unitPreset')}
              allowDeselect={false}
              disabled={readOnly}
              maw={260}
              value={unitPresetKey(cfg.packing)}
              data={[
                ...PACKING_UNIT_PRESETS.map((p) => ({ value: p.key, label: `${p.lengthUnit} → ${p.areaUnit} (÷ ${p.divisor})` })),
                { value: 'custom', label: t('webDocsSettings.unitCustom') },
              ]}
              onChange={(v) => {
                const p = PACKING_UNIT_PRESETS.find((x) => x.key === v);
                if (p) setPacking({ lengthUnit: p.lengthUnit, areaUnit: p.areaUnit, divisor: p.divisor });
              }}
            />
            <SimpleGrid cols={{ base: 2, sm: 4 }}>
              <TextInput
                label={t('webDocsSettings.lengthUnit')}
                value={cfg.packing?.lengthUnit || ''}
                disabled={readOnly}
                onChange={(e) => setPacking({ lengthUnit: e.currentTarget.value })}
              />
              <TextInput
                label={t('webDocsSettings.areaUnit')}
                value={cfg.packing?.areaUnit || ''}
                disabled={readOnly}
                onChange={(e) => setPacking({ areaUnit: e.currentTarget.value })}
              />
              <NumberInput
                label={t('webDocsSettings.divisor')}
                value={cfg.packing?.divisor ?? 144}
                disabled={readOnly}
                min={0.0001}
                onChange={(v) => setPacking({ divisor: Number(v) || 1 })}
              />
              <NumberInput
                label={t('webDocsSettings.lessCuts')}
                value={cfg.packing?.lessCuts ?? 3}
                disabled={readOnly}
                min={0}
                max={6}
                onChange={(v) => setPacking({ lessCuts: Math.round(Number(v) || 0) })}
              />
            </SimpleGrid>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Select
                label={t('webDocsSettings.rounding')}
                description={t('webDocsSettings.roundingHelp')}
                allowDeselect={false}
                disabled={readOnly}
                value={cfg.packing?.rounding || 'row'}
                data={[
                  { value: 'row', label: t('webDocsSettings.roundingRow') },
                  { value: 'total', label: t('webDocsSettings.roundingTotal') },
                  { value: 'truncate', label: t('webDocsSettings.roundingTruncate') },
                ]}
                onChange={(v) => setPacking({ rounding: (v as 'row' | 'total' | 'truncate') || 'row' })}
              />
              <NumberInput
                label={t('webDocsSettings.decimals')}
                value={cfg.packing?.decimals ?? 2}
                disabled={readOnly}
                min={0}
                max={3}
                onChange={(v) => setPacking({ decimals: Math.min(3, Math.max(0, Math.round(Number(v) || 0))) })}
              />
            </SimpleGrid>
            <Text size="sm" fw={600}>
              {t('webDocsSettings.packingColumns')}
            </Text>
            <ColumnsEditor
              value={cfg.packing?.columns || []}
              onChange={(v) => setPacking({ columns: v })}
              readOnly={readOnly}
            />
            <Divider />
            <PackingSourceEditor
              value={cfg.packing?.source}
              columns={cfg.packing?.columns || []}
              onChange={(v) => setPacking({ source: v })}
              readOnly={readOnly}
              t={t}
            />
          </Section>
        )}

        {!isPacking && (
          <Section title={t('webDocsSettings.secBlocks')} hint={t('webDocsSettings.secBlocksHint')}>
            <BlocksEditor value={cfg.blocks} onChange={(v) => setCfg({ blocks: v })} readOnly={readOnly} />
          </Section>
        )}

        {!isPacking && (
          <Section title={t('webDocsSettings.secCharges')} hint={t('webDocsSettings.secChargesHint')}>
            <ChargesEditor value={cfg.charges} onChange={(v) => setCfg({ charges: v })} readOnly={readOnly} />
          </Section>
        )}

        {!isPacking && (
          <Section title={t('webDocsSettings.secDefaults')}>
            <SimpleGrid cols={{ base: 2, sm: 4 }}>
              <NumberInput
                label={t('webDocsSettings.validityDays')}
                value={cfg.defaults.validityDays}
                disabled={readOnly}
                min={0}
                onChange={(v) => setDefaults({ validityDays: Number(v) || 0 })}
              />
              <NumberInput
                label={t('webDocsSettings.advancePct')}
                value={cfg.defaults.advancePct}
                disabled={readOnly}
                min={0}
                max={100}
                suffix="%"
                onChange={(v) => setDefaults({ advancePct: Number(v) || 0 })}
              />
              <NumberInput
                label={t('webDocsSettings.tolerancePct')}
                value={cfg.defaults.tolerancePct}
                disabled={readOnly}
                min={0}
                max={100}
                suffix="%"
                onChange={(v) => setDefaults({ tolerancePct: Number(v) || 0 })}
              />
              <NumberInput
                label={t('webDocsSettings.deliveryDays')}
                value={cfg.defaults.deliveryDays}
                disabled={readOnly}
                min={0}
                onChange={(v) => setDefaults({ deliveryDays: Number(v) || 0 })}
              />
            </SimpleGrid>
          </Section>
        )}

        {!isPacking && (
          <Section title={t('webDocsSettings.secTerms')} hint={t('webDocsSettings.termsHint')}>
            <Textarea
              value={cfg.terms}
              disabled={readOnly}
              autosize
              minRows={5}
              onChange={(e) => setCfg({ terms: e.currentTarget.value })}
            />
            <Text size="xs" c="dimmed">
              {['advancePct', 'tolerancePct', 'deliveryDays', 'validityDays', ...variables.map(([k]) => k)]
                .map((k) => `{{${k}}}`)
                .join('  ')}
            </Text>
            <Text size="sm" fw={600}>
              {t('webDocsSettings.variables')}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webDocsSettings.variablesHint')}
            </Text>
            {variables.map(([k, v], i) => (
              <Group key={i} gap="xs" wrap="nowrap" align="flex-end">
                <TextInput
                  placeholder={t('webDocsSettings.varName')}
                  value={k}
                  disabled={readOnly}
                  onChange={(e) => {
                    const next = variables.map(([kk, vv], j) => [j === i ? toKey(e.currentTarget.value, '') : kk, vv]);
                    setDefaults({ variables: Object.fromEntries(next) });
                  }}
                  style={{ flex: 1 }}
                />
                <TextInput
                  placeholder={t('webDocsSettings.varValue')}
                  value={v}
                  disabled={readOnly}
                  onChange={(e) => setDefaults({ variables: { ...cfg.defaults.variables, [k]: e.currentTarget.value } })}
                  style={{ flex: 2 }}
                />
                {!readOnly && (
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    mb={4}
                    onClick={() => setDefaults({ variables: Object.fromEntries(variables.filter((_, j) => j !== i)) })}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                )}
              </Group>
            ))}
            {!readOnly && (
              <Button
                variant="light"
                size="xs"
                leftSection={<IconPlus size={14} />}
                w="fit-content"
                onClick={() => setDefaults({ variables: { ...cfg.defaults.variables, [`var${variables.length + 1}`]: '' } })}
              >
                {t('webDocsSettings.addVariable')}
              </Button>
            )}
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TextInput
                label={t('webDocsSettings.termsVersion')}
                value={cfg.termsVersion}
                disabled={readOnly}
                onChange={(e) => setCfg({ termsVersion: e.currentTarget.value })}
              />
              <TextInput
                label={t('webDocsSettings.footerNote')}
                value={cfg.footerNote || ''}
                disabled={readOnly}
                onChange={(e) => setCfg({ footerNote: e.currentTarget.value })}
              />
            </SimpleGrid>
          </Section>
        )}

        <Section title={t('webDocsSettings.secNumber')} hint={t('webDocsSettings.numberHint', NUMBER_TOKENS)}>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              label={t('webDocsSettings.numberPattern')}
              value={cfg.numberPattern}
              disabled={readOnly}
              onChange={(e) => setCfg({ numberPattern: e.currentTarget.value })}
            />
            <Stack gap={2} justify="flex-end">
              <Text size="xs" c="dimmed">
                {t('webDocsSettings.numberExample')}
              </Text>
              <Text fw={700}>{exampleNumber(cfg.numberPattern)}</Text>
            </Stack>
          </SimpleGrid>
          {firms.length > 1 && (
            <Select
              label={t('webDocsSettings.firmPick')}
              description={t('webDocsSettings.firmPickHint')}
              placeholder={t('webDocsSettings.firmDefaultOption')}
              clearable
              disabled={readOnly}
              value={cfg.firmId || null}
              onChange={(v) => setCfg({ firmId: v || null })}
              data={firms.map((f) => ({ value: f.id, label: f.name }))}
              maw={420}
            />
          )}
          {!isPacking && (
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Select
                label={t('webDocsSettings.bankAccount')}
                placeholder={t('webDocsSettings.bankAuto')}
                clearable
                disabled={readOnly}
                value={cfg.bankAccountId || null}
                onChange={(v) => setCfg({ bankAccountId: v || null })}
                data={banks
                  .filter((b) => b.id)
                  .map((b) => ({ value: b.id!, label: `${b.label} – ${b.bankName} ${b.accountNumber.slice(-4)}` }))}
              />
              <Switch
                label={t('webDocsSettings.buyerAcceptance')}
                checked={cfg.showBuyerAcceptance}
                disabled={readOnly}
                onChange={(e) => setCfg({ showBuyerAcceptance: e.currentTarget.checked })}
                mt="xl"
              />
            </SimpleGrid>
          )}
        </Section>

        {!isPacking && (
          <Section title={t('webDocsSettings.secApproval')} hint={t('webDocsSettings.approvalHint')}>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <NumberInput
                label={t('webDocsSettings.maxDiscount')}
                placeholder={t('webDocsSettings.off')}
                value={cfg.approval.maxDiscountPct ?? ''}
                disabled={readOnly}
                min={0}
                max={100}
                suffix="%"
                onChange={(v) => setCfg({ approval: { ...cfg.approval, maxDiscountPct: numOrNull(v) } })}
              />
              <NumberInput
                label={t('webDocsSettings.belowList')}
                placeholder={t('webDocsSettings.off')}
                value={cfg.approval.belowListPricePct ?? ''}
                disabled={readOnly}
                min={0}
                max={100}
                suffix="%"
                onChange={(v) => setCfg({ approval: { ...cfg.approval, belowListPricePct: numOrNull(v) } })}
              />
            </SimpleGrid>
            <MultiSelect
              mt="sm"
              label={t('webDocsSettings.approvers')}
              description={t('webDocsSettings.approversHint')}
              placeholder={t('webDocsSettings.approversPlaceholder')}
              searchable
              clearable
              disabled={readOnly}
              value={cfg.approval.approverUserIds || []}
              onChange={(v) => setCfg({ approval: { ...cfg.approval, approverUserIds: v } })}
              data={(teamQ.data || [])
                .filter((u) => !['owner', 'admin'].includes(u.role))
                .map((u) => ({ value: u.id, label: `${u.name || u.email} · ${u.role}` }))}
            />
            <Switch
              mt="sm"
              label={t('webDocsSettings.managersApprove')}
              checked={cfg.approval.managersCanApprove !== false}
              disabled={readOnly}
              onChange={(e) => setCfg({ approval: { ...cfg.approval, managersCanApprove: e.currentTarget.checked } })}
            />
          </Section>
        )}

        {!isPacking && (
          <Section title={t('webDocsSettings.secChain')} hint={t('webDocsSettings.chainHint')}>
            <Select
              label={t('webDocsSettings.chain')}
              placeholder={t('webDocsSettings.noChain')}
              clearable
              disabled={readOnly}
              value={cfg.acceptanceChainId || null}
              onChange={(v) => setCfg({ acceptanceChainId: v || null, chainFieldMap: {} })}
              data={chains.map((c) => ({
                value: c.id,
                label: c.usable ? c.name : `${c.name} (${t('webDocsSettings.chainNotReady')})`,
                disabled: !c.usable,
              }))}
            />
            {chain?.startForm && (
              <Stack gap={6}>
                <Text size="sm" fw={600}>
                  {t('webDocsSettings.fieldMap', { form: chain.startForm.name })}
                </Text>
                {chain.startForm.fields.map((f) => (
                  <Group key={f.key} gap="xs" wrap="nowrap">
                    <Text size="sm" style={{ flex: 1 }}>
                      {f.label}
                      {f.required ? ' *' : ''}
                    </Text>
                    <Select
                      size="xs"
                      style={{ flex: 1 }}
                      disabled={readOnly}
                      value={cfg.chainFieldMap?.[f.key] || ''}
                      data={tokenData}
                      allowDeselect={false}
                      onChange={(v) => {
                        const map = { ...(cfg.chainFieldMap || {}) };
                        if (v) map[f.key] = v;
                        else delete map[f.key];
                        setCfg({ chainFieldMap: map });
                      }}
                    />
                  </Group>
                ))}
              </Stack>
            )}
          </Section>
        )}

        {!isPacking && (
          <Section title={t('webDocsSettings.secAutomation')} hint={t('webDocsSettings.secAutomationHint')}>
            <AutomationEditor cfg={cfg} setCfg={setCfg} readOnly={readOnly} t={t} />
          </Section>
        )}

        <Group justify="flex-end">
          <Button variant="light" mr="auto" leftSection={<IconEye size={16} />} loading={previewing} onClick={showPreview}>
            {t('webDocsSettings.previewFormat')}
          </Button>
          <Button variant="default" onClick={onClose}>
            {readOnly ? t('app.close') : t('app.cancel')}
          </Button>
          {!readOnly && (
            <Button loading={saving} disabled={!d.name.trim()} onClick={() => onSave(d)}>
              {t('app.save')}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
    <Modal opened={!!previewHtml} onClose={() => setPreviewHtml(null)} size="xl" title={t('webDocsSettings.previewTitle')}>
      <Text size="xs" c="dimmed" mb="xs">
        {t('webDocsSettings.previewHint')}
      </Text>
      {previewHtml && (
        <iframe
          title="format-preview"
          srcDoc={previewHtml}
          style={{ width: '100%', height: '75vh', border: '1px solid var(--color-border-default)', background: 'var(--color-bg-card)' }}
        />
      )}
    </Modal>
    </>
  );
}
