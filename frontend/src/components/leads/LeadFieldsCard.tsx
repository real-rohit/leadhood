'use client';

import React, { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertCircle,
  IconBuilding,
  IconCalendar,
  IconCoin,
  IconEdit,
  IconMapPin,
  IconPackage,
  IconRuler,
  IconTarget,
} from '@tabler/icons-react';
import { nativeDateProps } from '@/utils/native-date-input';
import { LeadFieldSourceMarker, LeadFieldsList } from '@/components/leads/LeadFieldsList';
import {
  LeadFieldValuesService,
  useLeadFields,
  type LeadFieldDef,
  type LeadFieldValue,
  type LeadQualification,
  type LeadQualificationKey,
} from '@/services/lead-fields.service';
import { useT, type AppKey } from '@/i18n/app';
import { LeadFieldConflicts } from '@/components/leads/LeadFieldConflicts';
import type { LeadFieldConflict } from '@/services/lead-fields.service';

export type LeadColumns = { name: string; phone: string | null; email: string | null; company: string | null };

interface LeadFieldsCardProps {
  leadId: string;
  /** GET /leads/:id → leadFields (every field with a value, org order). */
  leadFields: LeadFieldValue[];
  /** GET /leads/:id → qualification (role fields). */
  qualification: LeadQualification;
  /** The lead's own columns — the starting values for name/phone/email/company. */
  columns: LeadColumns;
  /** GET /leads/:id → fieldConflicts ("Form says X, chat says Y"). */
  fieldConflicts?: LeadFieldConflict[];
  /** Rendered under the details list (e.g. AI-noted decision makers). */
  children?: React.ReactNode;
}

const QUALIFICATION_TILES: Array<{
  key: LeadQualificationKey;
  label: AppKey;
  icon: React.ComponentType<{ size?: number; color?: string }>;
  color: string;
}> = [
  { key: 'quantity_sqft', label: 'webSales.leadDetail.qQuantity', icon: IconRuler, color: 'info' },
  { key: 'timeline', label: 'webSales.leadDetail.qTimeline', icon: IconCalendar, color: 'warning' },
  { key: 'budget', label: 'webSales.leadDetail.qBudget', icon: IconCoin, color: 'success' },
  { key: 'project_type', label: 'webSales.leadDetail.qProjectType', icon: IconBuilding, color: 'info' },
  { key: 'material_type', label: 'webSales.leadDetail.qMaterial', icon: IconPackage, color: 'primary' },
  { key: 'city', label: 'webSales.leadDetail.qCity', icon: IconMapPin, color: 'danger' },
];

/** A stored value as editor text: booleans → yes/no, dates → YYYY-MM-DD, lists → comma text. */
export function toDraft(field: LeadFieldDef, value: unknown, display?: string): string {
  if (value === null || value === undefined) return '';
  if (field.type === 'boolean') {
    if (typeof value === 'boolean') return value ? 'yes' : 'no';
    const s = String(value).trim().toLowerCase();
    return ['true', 'yes', 'y', '1'].includes(s) ? 'yes' : ['false', 'no', 'n', '0'].includes(s) ? 'no' : '';
  }
  if (field.type === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value.slice(0, 10);
  }
  if (typeof value === 'object') return display ?? (Array.isArray(value) ? value.join(', ') : JSON.stringify(value));
  return String(value);
}

/** Editor text back to the value the API stores for this field type; '' = clear. */
export function fromDraft(field: LeadFieldDef, draft: string): unknown {
  const s = draft.trim();
  if (!s) return null;
  if (field.type === 'boolean') return s === 'yes';
  if (field.type === 'number') {
    const n = Number(s);
    return Number.isFinite(n) ? n : s;
  }
  return s;
}

export function columnValue(field: LeadFieldDef, columns: LeadColumns): string | null | undefined {
  switch (field.storage) {
    case 'name':
      return columns.name;
    case 'phone':
      return columns.phone;
    case 'email':
      return columns.email;
    case 'company':
      return columns.company;
    default:
      return undefined;
  }
}

export function FieldInput({
  field,
  value,
  onChange,
}: {
  field: LeadFieldDef;
  value: string;
  onChange: (v: string) => void;
}) {
  const { t } = useT();
  const common = { label: field.label, description: field.description || undefined };
  switch (field.type) {
    case 'number':
      return (
        <NumberInput
          {...common}
          value={value === '' ? '' : Number.isFinite(Number(value)) ? Number(value) : value}
          onChange={(v) => onChange(v === '' || v === undefined ? '' : String(v))}
          thousandSeparator=","
        />
      );
    case 'boolean':
      return (
        <Select
          {...common}
          data={[
            { value: 'yes', label: t('app.yes') },
            { value: 'no', label: t('app.no') },
          ]}
          value={value || null}
          onChange={(v) => onChange(v || '')}
          clearable
          placeholder="—"
        />
      );
    case 'enum': {
      const options = field.options || [];
      const data = value && !options.includes(value) ? [...options, value] : options;
      return (
        <Select
          {...common}
          data={data}
          value={value || null}
          onChange={(v) => onChange(v || '')}
          clearable
          searchable
          placeholder="—"
        />
      );
    }
    case 'date':
      return <TextInput {...common} {...nativeDateProps('date')} value={value} onChange={(e) => onChange(e.currentTarget.value)} />;
    default:
      return <TextInput {...common} value={value} onChange={(e) => onChange(e.currentTarget.value)} />;
  }
}

/**
 * The lead's qualification row and "Lead details" (every Lead Fields value it has), with an
 * editor over the org's whole dictionary that saves only what the agent changed.
 */
export function LeadFieldsCard({ leadId, leadFields, qualification, columns, fieldConflicts, children }: LeadFieldsCardProps) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: dictionary, isLoading: dictionaryLoading } = useLeadFields();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const editableFields = useMemo(() => dictionary?.fields || [], [dictionary]);
  const labelByKey = useMemo(
    () => new Map(editableFields.map((f) => [f.key, f.label] as const)),
    [editableFields],
  );

  const initial = useMemo(() => {
    const byKey = new Map(leadFields.map((f) => [f.key, f] as const));
    const out: Record<string, string> = {};
    for (const field of editableFields) {
      const col = columnValue(field, columns);
      if (col !== undefined) {
        out[field.key] = col ?? '';
        continue;
      }
      const current = byKey.get(field.key);
      out[field.key] = current ? toDraft(field, current.value, current.display) : '';
    }
    return out;
  }, [editableFields, leadFields, columns]);

  const saveMutation = useMutation({
    mutationFn: (values: Record<string, unknown>) => LeadFieldValuesService.update(leadId, values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      setEditing(false);
      notifications.show({
        title: t('webSales.leadDetail.detailsSaved'),
        message: t('webSales.leadDetail.detailsSavedMsg'),
        color: 'primary',
      });
    },
    onError: (err: unknown) => {
      setSaveError(err instanceof Error && err.message ? err.message : t('webSales.leadDetail.detailsSaveFailed'));
    },
  });

  const openEditor = () => {
    setDraft(initial);
    setSaveError(null);
    setEditing(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const values: Record<string, unknown> = {};
    for (const field of editableFields) {
      const next = draft[field.key] ?? '';
      if (next.trim() === (initial[field.key] ?? '').trim()) continue;
      values[field.key] = fromDraft(field, next);
    }
    if (!Object.keys(values).length) {
      setEditing(false);
      return;
    }
    setSaveError(null);
    saveMutation.mutate(values);
  };

  const agentCount = leadFields.filter((f) => f.source === 'human').length;

  return (
    <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start">
          <Group gap="xs">
            <IconTarget size={18} color="var(--mantine-color-primary-6)" />
            <div>
              <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.leadDetails')}</Text>
              <Text size="xs" c="dimmed">
                {t('webSales.leadDetail.leadDetailsHint')}
              </Text>
            </div>
          </Group>
          <Group gap="xs">
            {agentCount > 0 && (
              <Badge color="primary" variant="light" size="xs">
                {t('webSales.leadDetail.nAgentConfirmed', { n: agentCount })}
              </Badge>
            )}
            {!editing ? (
              <Button
                size="xs"
                variant="light"
                color="primary"
                leftSection={<IconEdit size={14} />}
                onClick={openEditor}
                loading={dictionaryLoading}
                disabled={!editableFields.length && !dictionaryLoading}
              >
                {t('webSales.leadDetail.editDetails')}
              </Button>
            ) : (
              <Badge color="primary" variant="light" size="xs">{t('webSales.leadDetail.editing')}</Badge>
            )}
          </Group>
        </Group>

        <LeadFieldConflicts leadId={leadId} conflicts={fieldConflicts ?? []} />

        {editing ? (
          <form onSubmit={handleSave}>
            <Stack gap="md">
              {saveError && (
                <Alert color="danger" variant="light" icon={<IconAlertCircle size={16} />} title={t('app.notSaved')}>
                  {saveError}
                </Alert>
              )}
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                {editableFields.map((field) => (
                  <FieldInput
                    key={field.key}
                    field={field}
                    value={draft[field.key] ?? ''}
                    onChange={(v) => setDraft((prev) => ({ ...prev, [field.key]: v }))}
                  />
                ))}
              </SimpleGrid>
              <Text size="xs" c="dimmed">
                {t('webSales.leadDetail.clearHint')}
              </Text>
              <Group justify="flex-end">
                <Button
                  variant="outline"
                  color="neutral"
                  onClick={() => setEditing(false)}
                  disabled={saveMutation.isPending}
                >
                  {t('app.cancel')}
                </Button>
                <Button type="submit" color="primary" loading={saveMutation.isPending}>
                  {t('webSales.leadDetail.saveDetails')}
                </Button>
              </Group>
            </Stack>
          </form>
        ) : (
          <>
            <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="md">
              {QUALIFICATION_TILES.map(({ key, label, icon: Icon, color }) => {
                const q = qualification[key];
                return (
                  <Paper
                    key={key}
                    p="sm"
                    radius="md"
                    style={{ background: 'var(--color-bg-subtle)', border: '1px solid var(--color-border-default)' }}
                  >
                    <Group gap="xs" mb={4} wrap="nowrap" justify="space-between">
                      <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                        <Icon size={16} color={`var(--mantine-color-${color}-6)`} />
                        <Text size="10px" fw={700} c="dimmed" tt="uppercase" style={{ letterSpacing: '0.5px' }} truncate>
                          {(q?.key && labelByKey.get(q.key)) || t(label)}
                        </Text>
                      </Group>
                      {q && <LeadFieldSourceMarker source={q.from} />}
                    </Group>
                    <Text size="sm" fw={600} truncate title={q?.value || undefined}>
                      {q?.value || '—'}
                    </Text>
                  </Paper>
                );
              })}
            </SimpleGrid>

            {leadFields.length > 0 ? (
              <Paper p="sm" radius="md" style={{ background: 'var(--color-bg-subtle)', border: '1px solid var(--color-border-default)' }}>
                <LeadFieldsList fields={leadFields} />
              </Paper>
            ) : (
              <Text size="xs" c="dimmed" fs="italic">
                {t('webSales.leadDetail.nothingKnown')}
              </Text>
            )}
            {children}
          </>
        )}
      </Stack>
    </Card>
  );
}
