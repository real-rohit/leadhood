'use client';

import React, { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import {
  OpsFormsService,
  type OpsForm,
  type OpsStockImportLine,
  type OpsStockItem,
  type OpsStockLinkSuggestion,
} from '@/services/operations.service';
import type { OpsFieldDefinition } from '@/components/operations/ops-field-types';
import { useT } from '@/i18n/app';
import { TaskEngineAdmin } from '@/services/task-engine.service';
import { formSource, formUses } from '@/components/operations/sourceLabel';
import { OpsStockOverview } from '@/components/operations/OpsStockOverview';
import { OpsStockCosting } from '@/components/operations/OpsStockCosting';
import { OpsCostLevels } from '@/components/operations/OpsCostLevels';
import { OpsCostHeads } from '@/components/operations/OpsCostHeads';
import { OpsStockOrders } from '@/components/operations/OpsStockOrders';
import { OpsStockLocations } from '@/components/operations/OpsStockLocations';

function lineKey(line: OpsStockImportLine) {
  return `${line.submissionId}:${line.slot}`;
}

function numberFields(fields: OpsFieldDefinition[] | undefined, out: { value: string; label: string }[]) {
  for (const field of fields ?? []) {
    if (field.fields?.length) numberFields(field.fields, out);
    if (
      field.type === 'number' ||
      field.type === 'integer' ||
      field.type === 'text' ||
      field.type === 'formula'
    ) {
      out.push({ value: field.key, label: field.label || field.key });
    }
  }
}

export function OpsStockDesk({ forms }: { forms: OpsForm[] }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<string | null>('kg');
  const [unitCode, setUnitCode] = useState('');
  const [unitFamily, setUnitFamily] = useState<string | null>('weight');
  const [linkForm, setLinkForm] = useState<string | null>(null);
  const [linkField, setLinkField] = useState<string | null>(null);
  const [linkItem, setLinkItem] = useState<string | null>(null);
  const [linkLoc, setLinkLoc] = useState<string | null>(null);
  const locations = useQuery({ queryKey: ['ops-stock-locations'], queryFn: () => OpsFormsService.stockLocations() });
  const locOptions = (locations.data ?? [])
    .filter((l) => !l.archivedAt)
    .map((l) => ({ value: l.id, label: l.isDefault ? `${l.name} (${t('webWork.opsUi.stDefaultTag')})` : l.name }));
  const defaultLoc = (locations.data ?? []).find((l) => l.isDefault && !l.archivedAt)?.name;
  // Which chain step uses each form, so form pickers say where it belongs.
  const { data: chains } = useQuery({ queryKey: ['task-engine-templates'], queryFn: () => TaskEngineAdmin.templates(), staleTime: 60_000 });
  const uses = useMemo(() => formUses(chains), [chains]);
  const formOptions = forms.map((f) => ({ value: f.id, label: formSource(f, uses.get(f.id)) }));
  const questionLabel = (formId: string, key: string) => {
    const out: { value: string; label: string }[] = [];
    numberFields(forms.find((f) => f.id === formId)?.fields, out);
    return out.find((o) => o.value === key)?.label ?? key;
  };
  const [editing, setEditing] = useState<OpsStockItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [editRate, setEditRate] = useState<number | string>('');
  const [sourceForm, setSourceForm] = useState<string | null>(null);
  const [lineItem, setLineItem] = useState<Record<string, string | null>>({});
  const [lineOn, setLineOn] = useState<Record<string, boolean>>({});

  const units = useQuery({
    queryKey: ['ops-units'],
    queryFn: () => OpsFormsService.listUnits(),
  });
  const items = useQuery({
    queryKey: ['ops-stock-items'],
    queryFn: () => OpsFormsService.listStockItems(),
  });
  const links = useQuery({
    queryKey: ['ops-stock-links'],
    queryFn: () => OpsFormsService.listStockLinks(),
  });
  const suggestions = useQuery({
    queryKey: ['ops-stock-link-suggestions'],
    queryFn: () => OpsFormsService.stockLinkSuggestions(),
  });
  const acceptSuggestion = async (row: OpsStockLinkSuggestion) => {
    try {
      await OpsFormsService.linkStockField({ formId: row.formId, fieldKey: row.fieldKey, itemId: row.itemId });
      notifications.show({ color: 'success', message: t('webWork.opsUi.stFieldLinked') });
      refresh();
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
    }
  };

  const preview = useQuery({
    queryKey: ['ops-stock-import', sourceForm],
    queryFn: () => OpsFormsService.previewStockImport(sourceForm!),
    enabled: !!sourceForm,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['ops-stock-items'] });
    queryClient.invalidateQueries({ queryKey: ['ops-units'] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-links'] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-overview'] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-link-suggestions'] });
  };

  const createItem = useMutation({
    mutationFn: () => OpsFormsService.createStockItem(name, unit || 'kg'),
    onSuccess: () => {
      setName('');
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });

  const link = useMutation({
    mutationFn: () =>
      OpsFormsService.linkStockField({
        formId: linkForm!,
        fieldKey: linkField!,
        itemId: linkItem!,
        locationId: linkLoc,
      }),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'success', message: t('webWork.opsUi.stFieldLinked') });
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });

  const itemOptions = (items.data ?? []).map((item) => ({
    value: item.id,
    label: `${item.name} (${item.unit})`,
  }));
  const fieldOptions = useMemo(() => {
    const form = forms.find((f) => f.id === linkForm);
    const out: { value: string; label: string }[] = [];
    numberFields(form?.fields, out);
    return out;
  }, [forms, linkForm]);

  const families = ['weight', 'length', 'area', 'volume', 'count'] as const;
  const familyLabel: Record<string, string> = {
    weight: t('webWork.opsUi.stWeight'),
    length: t('webWork.opsUi.stLength'),
    area: t('webWork.opsUi.stArea'),
    volume: t('webWork.opsUi.stVolume'),
    count: t('webWork.opsUi.stCount'),
  };

  return (
    <Stack gap="lg" p="md">
      <Tabs defaultValue="overview" keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="overview">{t('webWork.opsUi.stOverview')}</Tabs.Tab>
          <Tabs.Tab value="costing">{t('webWork.opsUi.stCosting')}</Tabs.Tab>
          <Tabs.Tab value="orders">{t('webWork.opsUi.stOrdersTab')}</Tabs.Tab>
          <Tabs.Tab value="containers">{t('webWork.opsUi.stSetup')}</Tabs.Tab>
          <Tabs.Tab value="units">{t('webWork.opsUi.stUnits')}</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="overview" pt="md">
          <OpsStockOverview />
        </Tabs.Panel>

        <Tabs.Panel value="costing" pt="md">
          <OpsStockCosting />
        </Tabs.Panel>

        <Tabs.Panel value="orders" pt="md">
          <OpsStockOrders />
        </Tabs.Panel>

        <Tabs.Panel value="units" pt="md">
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              {t('webWork.opsUi.stUnitsHint')}
            </Text>
            {families.map((family) => {
              const rows = (units.data ?? []).filter((row) => row.family === family);
              if (!rows.length) return null;
              return (
                <div key={family}>
                  <Text size="xs" tt="uppercase" c="dimmed" mb={6}>
                    {familyLabel[family] ?? family}
                  </Text>
                  <Group gap={6}>
                    {rows.map((row) => (
                      <Badge
                        key={row.id}
                        variant="light"
                        size="lg"
                        rightSection={
                          <span
                            style={{ cursor: 'pointer' }}
                            onClick={async () => {
                              try {
                                await OpsFormsService.deleteUnit(row.id);
                                refresh();
                              } catch (err) {
                                notifications.show({ color: 'danger', message: (err as Error).message });
                              }
                            }}
                          >
                            ×
                          </span>
                        }
                      >
                        {row.label}
                      </Badge>
                    ))}
                  </Group>
                </div>
              );
            })}
            <Group align="flex-end">
              <TextInput label={t('webWork.opsUi.stNewUnit')} placeholder="reel" value={unitCode} onChange={(e) => setUnitCode(e.currentTarget.value)} />
              <Select
                label={t('webWork.opsUi.stFamily')}
                data={[
                  ...families.map((f) => ({ value: f, label: familyLabel[f] })),
                ]}
                value={unitFamily}
                onChange={setUnitFamily}
                w={140}
              />
              <Button
                disabled={!unitCode.trim()}
                onClick={async () => {
                  try {
                    await OpsFormsService.createUnit({
                      code: unitCode.trim(),
                      label: unitCode.trim(),
                      family: unitFamily || 'other',
                    });
                    setUnitCode('');
                    refresh();
                  } catch (err) {
                    notifications.show({ color: 'danger', message: (err as Error).message });
                  }
                }}
              >
                {t('app.add')}
              </Button>
            </Group>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="containers" pt="md">
      <Stack gap="lg">
      <Text size="sm" c="dimmed">
        {t('webWork.opsUi.stContainersHint')}
      </Text>

      {(suggestions.data ?? []).length > 0 && (
        <Card withBorder p="sm" bg="var(--mantine-color-primary-light)">
          <Text fw={600} size="sm">
            {t('webWork.opsUi.stSuggestTitle', { n: suggestions.data!.length })}
          </Text>
          <Text size="xs" c="dimmed" mb="xs">
            {t('webWork.opsUi.stSuggestHint')}
          </Text>
          <Stack gap={6}>
            {suggestions.data!.map((row) => (
              <Group key={`${row.formId}:${row.fieldKey}`} justify="space-between" wrap="nowrap">
                <div>
                  <Text size="sm">
                    {row.formName} · {row.fieldLabel} → <b>{row.itemName}</b>
                  </Text>
                  <Text size="xs" c="dimmed">
                    {row.reason}
                  </Text>
                </div>
                <Button size="xs" variant="light" onClick={() => acceptSuggestion(row)}>
                  {t('webWork.opsUi.stLink')}
                </Button>
              </Group>
            ))}
          </Stack>
        </Card>
      )}

      <OpsCostLevels forms={forms} />
      <OpsCostHeads forms={forms} />
      <OpsStockLocations />

      <Group align="flex-end">
        <TextInput label={t('webWork.opsUi.stNewItem')} placeholder={t('webWork.opsUi.stNewItemHint')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <Select
          label={t('webWork.opsUi.stUnit')}
          data={(units.data ?? []).map((row) => ({ value: row.label, label: row.label }))}
          value={unit}
          onChange={setUnit}
          w={120}
          searchable
        />
        <Button onClick={() => createItem.mutate()} disabled={!name.trim()}>
          {t('app.add')}
        </Button>
      </Group>

      <Table striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webWork.opsUi.stItem')}</Table.Th>
            <Table.Th>{t('webWork.opsUi.stRemaining')}</Table.Th>
            <Table.Th>{t('webWork.opsUi.stAvgRate')}</Table.Th>
            <Table.Th>{t('webWork.opsUi.stLastIn')}</Table.Th>
            <Table.Th>{t('webWork.opsUi.stLastOut')}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {(items.data ?? []).map((item) => (
            <Table.Tr key={item.id}>
              <Table.Td>
                {item.name}
                {(item.aliases ?? []).length > 0 && (
                  <Text size="xs" c="dimmed">
                    {(item.aliases ?? []).join(' · ')}
                  </Text>
                )}
              </Table.Td>
              <Table.Td>
                {Number(item.onHand).toFixed(3)} {item.unit}
              </Table.Td>
              <Table.Td>₹ {item.avgRate}</Table.Td>
              <Table.Td>
                {item.lastInQty
                  ? `${item.lastInQty} ${item.unit} @ ₹${item.lastInRate}`
                  : '—'}
              </Table.Td>
              <Table.Td>
                {item.lastOutLabel
                  ? item.lastOutLabel
                  : item.lastOutQty
                    ? `${Number(item.lastOutQty).toFixed(3)} ${item.unit}`
                    : '—'}
              </Table.Td>
              <Table.Td>
                <Group gap={6} wrap="nowrap">
                  <Button
                    size="xs"
                    variant="light"
                    onClick={() => {
                      setEditing(item);
                      setEditName(item.name);
                      setEditUnit(item.unit);
                      setEditRate(Number(item.avgRate));
                    }}
                  >
                    {t('app.edit')}
                  </Button>
                  <Button
                    size="xs"
                    color="danger"
                    variant="light"
                    onClick={async () => {
                      await OpsFormsService.deleteStockItem(item.id);
                      refresh();
                    }}
                  >
                    {t('app.remove')}
                  </Button>
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>

      <Modal opened={!!editing} onClose={() => setEditing(null)} title={t('webWork.opsUi.stEditItem')}>
        <Stack>
          <TextInput label={t('webWork.opsUi.stItem')} value={editName} onChange={(e) => setEditName(e.currentTarget.value)} />
          <Select
            label={t('webWork.opsUi.stUnit')}
            data={(units.data ?? []).map((row) => ({ value: row.label, label: row.label }))}
            value={editUnit}
            onChange={(v) => setEditUnit(v || '')}
            searchable
          />
          <NumberInput label={t('webWork.opsUi.stAvgRate')} value={editRate} onChange={setEditRate} decimalScale={2} prefix="₹ " />
          <Button
            disabled={!editName.trim()}
            onClick={async () => {
              if (!editing) return;
              try {
                await OpsFormsService.updateStockItem(editing.id, {
                  name: editName.trim(),
                  unit: editUnit.trim() || 'kg',
                  avgRate: Number(editRate) || 0,
                });
                setEditing(null);
                refresh();
              } catch (err) {
                notifications.show({ color: 'danger', message: (err as Error).message });
              }
            }}
          >
            {t('app.save')}
          </Button>
        </Stack>
      </Modal>

      <div>
        <Text fw={600}>{t('webWork.opsUi.stFillTitle')}</Text>
        <Text size="xs" c="dimmed">
          {t('webWork.opsUi.stFillHint')}
        </Text>
      </div>
      <Select
        label={t('webWork.forms.colForm')}
        data={formOptions}
        nothingFoundMessage={t('webWork.opsUi.stNoForms')}
        value={sourceForm}
        onChange={(v) => {
          setSourceForm(v);
          setLineItem({});
          setLineOn({});
        }}
        searchable
        w={360}
      />
      {preview.isFetching && (
        <Text size="sm" c="dimmed">
          {t('webWork.opsUi.stLoadingLines')}
        </Text>
      )}
      {preview.isError && (
        <Text size="sm" c="danger">
          {t('webWork.opsUi.stLinesFailed', { reason: (preview.error as Error).message })}
        </Text>
      )}
      {(preview.data?.lines ?? []).length > 0 && (
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th />
              <Table.Th>{t('webWork.opsUi.stNameOnInvoice')}</Table.Th>
              <Table.Th>{t('webWork.opsUi.stQty')}</Table.Th>
              <Table.Th>{t('webWork.opsUi.stContainer')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(preview.data?.lines ?? []).map((line) => {
              const key = lineKey(line);
              const chosen = lineItem[key] ?? line.suggestedItemId;
              return (
                <Table.Tr key={key}>
                  <Table.Td>
                    <Checkbox
                      checked={lineOn[key] ?? !line.alreadyImported}
                      disabled={line.alreadyImported}
                      onChange={(e) => {
                        const checked = e.currentTarget?.checked ?? e.target.checked;
                        setLineOn((prev) => ({ ...prev, [key]: checked }));
                      }}
                    />
                  </Table.Td>
                  <Table.Td>
                    {line.itemName}
                    <Text size="xs" c="dimmed">
                      {line.context || '—'}
                      {line.alreadyImported ? ` · ${t('webWork.opsUi.stAlreadyImported')}` : ''}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {line.qty} {line.unit} @ ₹{line.rate}
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" wrap="nowrap">
                      <Select
                        data={itemOptions}
                        value={chosen}
                        onChange={(v) => setLineItem((prev) => ({ ...prev, [key]: v }))}
                        searchable
                        disabled={line.alreadyImported}
                        placeholder={t('webWork.opsUi.stContainer')}
                      />
                      {line.alreadyImported && (
                        <Button
                          size="xs"
                          color="danger"
                          variant="light"
                          onClick={async () => {
                            try {
                              await OpsFormsService.undoStockImport({
                                submissionId: line.submissionId,
                                slot: line.slot,
                              });
                              notifications.show({ color: 'success', message: t('webWork.opsUi.stLineRemoved') });
                              refresh();
                              await queryClient.invalidateQueries({ queryKey: ['ops-stock-import', sourceForm] });
                            } catch (err) {
                              notifications.show({ color: 'danger', message: (err as Error).message });
                            }
                          }}
                        >
                          {t('webWork.opsUi.stTakeOut')}
                        </Button>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}
      {sourceForm && preview.isSuccess && (preview.data?.lines ?? []).length === 0 && (
        <Text size="sm" c="dimmed">
          {t('webWork.opsUi.stNoLines')}
        </Text>
      )}
      <Button
        disabled={!sourceForm}
        onClick={async () => {
          const lines = (preview.data?.lines ?? []).filter((line) => {
            const key = lineKey(line);
            const on = lineOn[key] ?? !line.alreadyImported;
            const itemId = lineItem[key] ?? line.suggestedItemId;
            return on && !line.alreadyImported && !!itemId;
          });
          if (!lines.length) {
            notifications.show({ color: 'caution', message: t('webWork.opsUi.stPickContainer') });
            return;
          }
          try {
            const res = await OpsFormsService.importStockLines({
              formId: sourceForm!,
              lines: lines.map((line) => ({
                submissionId: line.submissionId,
                slot: line.slot,
                itemId: (lineItem[lineKey(line)] ?? line.suggestedItemId)!,
                qty: line.qty,
                unit: line.unit,
                rate: line.rate,
                itemName: line.itemName,
              })),
            });
            notifications.show({ color: 'success', message: t('webWork.opsUi.stLinesAdded', { n: res.filled }) });
            refresh();
            await queryClient.invalidateQueries({ queryKey: ['ops-stock-import', sourceForm] });
          } catch (err) {
            notifications.show({ color: 'danger', message: (err as Error).message });
          }
        }}
      >
        {t('webWork.opsUi.stAddLines')}
      </Button>

      <div>
        <Text fw={600}>{t('webWork.opsUi.stDrawTitle')}</Text>
        <Text size="xs" c="dimmed">
          {t('webWork.opsUi.stDrawHint')}
        </Text>
      </div>
      <Group align="flex-end">
        <Select
          label={t('webWork.forms.colForm')}
          data={formOptions}
        nothingFoundMessage={t('webWork.opsUi.stNoForms')}
          value={linkForm}
          onChange={(v) => {
            setLinkForm(v);
            setLinkField(null);
          }}
          w={200}
          searchable
        />
        <Select
          label={t('webWork.opsUi.stQuestion')}
          description={t('webWork.opsUi.stQuestionHelp')}
          placeholder={linkForm ? undefined : t('webWork.opsUi.stPickFormFirst')}
          disabled={!linkForm}
          data={fieldOptions}
          value={linkField}
          onChange={setLinkField}
          w={240}
          searchable
          nothingFoundMessage={t('webWork.opsUi.stNoNumberQ')}
        />
        <Select label={t('webWork.opsUi.stItem')} data={itemOptions} value={linkItem} onChange={setLinkItem} w={200} searchable nothingFoundMessage={t('webWork.opsUi.stNoItems')} />
        {locOptions.length > 1 && (
          <Select
            label={t('webWork.opsUi.stLocation')}
            data={locOptions}
            value={linkLoc}
            onChange={setLinkLoc}
            placeholder={defaultLoc ?? t('webWork.opsUi.stDefaultLocation')}
            clearable
            w={160}
          />
        )}
        <Button
          onClick={() => link.mutate()}
          disabled={!linkForm || !linkField || !linkItem}
        >
          {t('webWork.opsUi.stLink')}
        </Button>
      </Group>

      {(links.data ?? []).length > 0 && (
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webWork.opsUi.stLinked')}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(links.data ?? []).map((row) => (
              <Table.Tr key={row.id}>
                <Table.Td>
                  {row.formName} · {questionLabel(row.formId, row.fieldKey)} → {row.itemName}
                  {row.locationId ? ` @ ${locOptions.find((l) => l.value === row.locationId)?.label ?? ''}` : ''}
                </Table.Td>
                <Table.Td>
                  <Button
                    size="xs"
                    color="danger"
                    variant="light"
                    onClick={async () => {
                      await OpsFormsService.unlinkStock(row.id);
                      refresh();
                    }}
                  >
                    {t('app.remove')}
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      </Stack>
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
