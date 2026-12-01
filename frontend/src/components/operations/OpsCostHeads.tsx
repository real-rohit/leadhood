'use client';

import React, { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OpsFormsService, type OpsForm } from '@/services/operations.service';
import type { OpsFieldDefinition } from '@/components/operations/ops-field-types';
import { useT } from '@/i18n/app';

function questions(
  fields: OpsFieldDefinition[] | undefined,
  types: string[],
  out: { value: string; label: string }[],
) {
  for (const field of fields ?? []) {
    if (field.fields?.length) questions(field.fields, types, out);
    if (types.includes(field.type)) out.push({ value: field.key, label: field.label || field.key });
  }
}

/**
 * Costs beyond material: the owner names cost types (labour, power, machine…) with a
 * dated rate, and ties form answers to them (a quantity, or start → stop time).
 * Every slip then books rate × quantity, tagged with the same cost levels as stock.
 */
export function OpsCostHeads({ forms }: { forms: OpsForm[] }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['ops-costing-status'], queryFn: () => OpsFormsService.costingStatus() });
  const on = !!status.data?.enabled;
  const heads = useQuery({
    queryKey: ['ops-cost-heads'],
    queryFn: () => OpsFormsService.listCostHeads(),
    enabled: on,
  });
  const mappings = useQuery({
    queryKey: ['ops-cost-mappings'],
    queryFn: () => OpsFormsService.listCostMappings(),
    enabled: on,
  });
  const units = useQuery({ queryKey: ['ops-units'], queryFn: () => OpsFormsService.listUnits() });

  const [name, setName] = useState('');
  const [unit, setUnit] = useState<string | null>('hour');
  const [rate, setRate] = useState<number | string>('');
  const [rateFor, setRateFor] = useState<string | null>(null);
  const [newRate, setNewRate] = useState<number | string>('');
  const [newFrom, setNewFrom] = useState('');
  const [mForm, setMForm] = useState<string | null>(null);
  const [mHead, setMHead] = useState<string | null>(null);
  const [mMode, setMMode] = useState<'field' | 'duration'>('field');
  const [mField, setMField] = useState<string | null>(null);
  const [mEnd, setMEnd] = useState<string | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['ops-costing-status'] });
    queryClient.invalidateQueries({ queryKey: ['ops-cost-heads'] });
    queryClient.invalidateQueries({ queryKey: ['ops-cost-mappings'] });
    queryClient.invalidateQueries({ queryKey: ['ops-cost-report'] });
  };
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) notifications.show({ color: 'success', message: ok });
      refresh();
      return true;
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
      return false;
    }
  };

  const form = forms.find((f) => f.id === mForm);
  const qtyOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    questions(form?.fields, mMode === 'field' ? ['number', 'integer', 'formula'] : ['datetime', 'time', 'date'], out);
    return out;
  }, [form, mMode]);
  const unitOptions = [
    ...new Set(['hour', 'minute', 'day', ...(units.data ?? []).map((u) => u.label)]),
  ].map((u) => ({ value: u, label: u }));

  return (
    <Card withBorder p="sm">
      <Group justify="space-between" mb={4}>
        <Text fw={600}>{t('webWork.opsUi.stHeadsTitle')}</Text>
        <Switch
          label={t('webWork.opsUi.stHeadsOn')}
          checked={on}
          readOnly
          disabled
        />
      </Group>
      {!on && (
        <Text size="xs" c="dimmed" mb={4}>
          {t('webSettings.modules.locked')}
        </Text>
      )}
      <Text size="xs" c="dimmed" mb="sm">
        {t('webWork.opsUi.stHeadsHint')}
      </Text>
      {!on ? null : (
        <Stack gap="md">
          <Table striped fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webWork.opsUi.stHeadName')}</Table.Th>
                <Table.Th>{t('webWork.opsUi.stRateNow')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(heads.data ?? [])
                .filter((h) => !h.deleted)
                .map((h) => (
                  <Table.Tr key={h.id}>
                    <Table.Td>
                      {h.name}
                      <Text size="xs" c="dimmed">
                        {h.rates.map((r) => `₹${r.rate} ${t('webWork.opsUi.stFromDate', { date: r.effectiveFrom })}`).join(' · ') || '—'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {h.currentRate != null ? `₹ ${h.currentRate} / ${h.unit}` : <Badge color="caution">{t('webWork.opsUi.stNoRate')}</Badge>}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap" justify="flex-end">
                        {rateFor === h.id ? (
                          <>
                            <NumberInput size="xs" w={100} value={newRate} onChange={setNewRate} min={0} prefix="₹ " />
                            <TextInput size="xs" type="date" value={newFrom} onChange={(e) => setNewFrom(e.currentTarget.value)} />
                            <Button
                              size="xs"
                              disabled={newRate === ''}
                              onClick={async () => {
                                if (
                                  await run(() =>
                                    OpsFormsService.setCostRate(h.id, {
                                      rate: Number(newRate),
                                      effectiveFrom: newFrom || undefined,
                                    }),
                                  )
                                ) {
                                  setRateFor(null);
                                  setNewRate('');
                                  setNewFrom('');
                                }
                              }}
                            >
                              {t('app.save')}
                            </Button>
                          </>
                        ) : (
                          <Button size="xs" variant="light" onClick={() => setRateFor(h.id)}>
                            {t('webWork.opsUi.stNewRate')}
                          </Button>
                        )}
                        <Button size="xs" variant="subtle" color="danger" onClick={() => run(() => OpsFormsService.deleteCostHead(h.id))}>
                          {t('app.remove')}
                        </Button>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
            </Table.Tbody>
          </Table>
          <Group align="flex-end" wrap="wrap">
            <TextInput label={t('webWork.opsUi.stHeadName')} placeholder={t('webWork.opsUi.stHeadNameHint')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
            <Select label={t('webWork.opsUi.stUnit')} data={unitOptions} value={unit} onChange={setUnit} searchable w={130} />
            <NumberInput label={t('webWork.opsUi.stRatePerUnit')} value={rate} onChange={setRate} min={0} prefix="₹ " w={140} />
            <Button
              disabled={!name.trim() || !unit}
              onClick={async () => {
                if (
                  await run(() =>
                    OpsFormsService.createCostHead({
                      name: name.trim(),
                      unit: unit!,
                      rate: rate === '' ? undefined : Number(rate),
                    }),
                  )
                ) {
                  setName('');
                  setRate('');
                }
              }}
            >
              {t('app.add')}
            </Button>
          </Group>

          <div>
            <Text fw={600} size="sm">
              {t('webWork.opsUi.stMapTitle')}
            </Text>
            <Text size="xs" c="dimmed" mb="xs">
              {t('webWork.opsUi.stMapHint')}
            </Text>
            <Stack gap={4}>
              {(mappings.data ?? []).map((m) => (
                <Group key={m.id} justify="space-between" wrap="nowrap">
                  <Text size="sm">
                    {m.formName} ·{' '}
                    {m.quantityMode === 'duration'
                      ? `${m.fieldLabel ?? m.fieldKey} → ${m.endFieldLabel ?? m.endFieldKey}`
                      : m.fieldLabel ?? m.fieldKey}{' '}
                    → <b>{m.headName}</b>
                  </Text>
                  <Button size="xs" variant="subtle" color="danger" onClick={() => run(() => OpsFormsService.deleteCostMapping(m.id))}>
                    {t('app.remove')}
                  </Button>
                </Group>
              ))}
            </Stack>
            <Group align="flex-end" wrap="wrap" mt="xs">
              <Select
                label={t('webWork.forms.colForm')}
                data={forms.map((f) => ({ value: f.id, label: f.name }))}
                value={mForm}
                onChange={(v) => {
                  setMForm(v);
                  setMField(null);
                  setMEnd(null);
                }}
                searchable
                w={200}
              />
              <SegmentedControl
                value={mMode}
                onChange={(v) => {
                  setMMode(v as 'field' | 'duration');
                  setMField(null);
                  setMEnd(null);
                }}
                data={[
                  { value: 'field', label: t('webWork.opsUi.stMapQty') },
                  { value: 'duration', label: t('webWork.opsUi.stMapTime') },
                ]}
              />
              <Select
                label={mMode === 'field' ? t('webWork.opsUi.stQuestion') : t('webWork.opsUi.stMapStart')}
                data={qtyOptions}
                value={mField}
                onChange={setMField}
                searchable
                w={190}
              />
              {mMode === 'duration' && (
                <Select label={t('webWork.opsUi.stMapStop')} data={qtyOptions} value={mEnd} onChange={setMEnd} searchable w={190} />
              )}
              <Select
                label={t('webWork.opsUi.stHeadName')}
                data={(heads.data ?? []).filter((h) => !h.deleted).map((h) => ({ value: h.id, label: `${h.name} (${h.unit})` }))}
                value={mHead}
                onChange={setMHead}
                w={180}
              />
              <Button
                disabled={!mForm || !mHead || !mField || (mMode === 'duration' && !mEnd)}
                onClick={async () => {
                  if (
                    await run(
                      () =>
                        OpsFormsService.saveCostMapping({
                          formId: mForm!,
                          headId: mHead!,
                          quantityMode: mMode,
                          fieldKey: mField!,
                          endFieldKey: mMode === 'duration' ? mEnd! : undefined,
                        }),
                      t('webWork.opsUi.stFieldLinked'),
                    )
                  ) {
                    setMField(null);
                    setMEnd(null);
                  }
                }}
              >
                {t('webWork.opsUi.stLink')}
              </Button>
            </Group>
          </div>
        </Stack>
      )}
    </Card>
  );
}
