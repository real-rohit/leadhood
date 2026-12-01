'use client';

import React, { useState } from 'react';
import {
  Anchor,
  Breadcrumbs,
  Button,
  Card,
  Center,
  Group,
  Loader,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { OpsFormsService, OpsMastersService, type OpsCostReport } from '@/services/operations.service';
import { useT } from '@/i18n/app';

const money = (n: number) => `₹ ${Math.round(n).toLocaleString('en-IN')}`;

function monthStart() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A level is "item", "form", … or "key:<cost level label>" / "field:<question key>". */
type Step = { by: string; key: string; label: string };

function splitLevel(level: string) {
  const i = level.indexOf(':');
  return i < 0 ? { groupBy: level, groupField: undefined } : { groupBy: level.slice(0, i), groupField: level.slice(i + 1) };
}

function downloadCsv(report: OpsCostReport, heading: string, path: Step[]) {
  const esc = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ...(path.length ? [esc(path.map((p) => p.label).join(' > '))] : []),
    [heading, 'Amount', 'Wastage', 'Share %', 'Qty', 'Unit', 'Slips', 'Moves'].map(esc).join(','),
    ...report.rows.map((r) =>
      [
        r.label,
        r.amount,
        r.waste,
        report.total ? ((r.amount / report.total) * 100).toFixed(1) : '0',
        r.qty,
        r.unit,
        r.slips,
        r.moves,
      ]
        .map(esc)
        .join(','),
    ),
    [esc('Total'), esc(report.total), esc(report.waste)].join(','),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `stock-${report.mode}-${report.groupBy}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Cost at any level the owner picks: cost levels he set (Block, Order, Customer…),
 * step, worker, item, vendor, month. Click a row to open it and group the inside
 * by the next level.
 */
export function OpsStockCosting() {
  const { t } = useT();
  const [mode, setMode] = useState<'used' | 'bought'>('used');
  const [level, setLevel] = useState<string>('item');
  const [path, setPath] = useState<Step[]>([]);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [blockQ, setBlockQ] = useState('');
  const [searched, setSearched] = useState('');

  const keys = useQuery({ queryKey: ['ops-cost-keys'], queryFn: () => OpsFormsService.listCostKeys() });
  const fields = useQuery({ queryKey: ['ops-cost-fields'], queryFn: () => OpsFormsService.stockCostFields() });
  const { groupBy, groupField } = splitLevel(level);
  const ready = !['key', 'field', 'master'].includes(groupBy) || !!groupField;
  const report = useQuery({
    queryKey: ['ops-cost-report', mode, level, path, from, to],
    queryFn: () =>
      OpsFormsService.stockCostReport({
        mode,
        groupBy,
        groupField,
        from: from || undefined,
        to: to || undefined,
        path: path.map((p) => ({ by: p.by, key: p.key })),
      }),
    enabled: ready,
  });
  const masters = useQuery({ queryKey: ['ops-masters'], queryFn: () => OpsMastersService.list() });
  const allForms = useQuery({ queryKey: ['ops-forms-for-masters'], queryFn: () => OpsFormsService.listForms() });
  const cost = useQuery({
    queryKey: ['ops-block-cost', searched],
    queryFn: () => OpsFormsService.blockCost(searched),
    enabled: searched.length >= 2,
  });

  const levelLabels = [...new Set((keys.data ?? []).map((k) => k.label))];
  // "Block › Quality › Category": a cost level, the master it picked, and a detail of that master item.
  const masterLevels = (() => {
    const masterById = new Map((masters.data?.data ?? []).map((m) => [m.id, m]));
    const formById = new Map((allForms.data ?? []).map((f) => [f.id, f]));
    const out: { value: string; label: string }[] = [];
    for (const k of keys.data ?? []) {
      for (const q of formById.get(k.formId)?.fields ?? []) {
        const m = q.type === 'lookup' && q.referenceFormId ? masterById.get(q.referenceFormId) : undefined;
        if (!m) continue;
        const details = (formById.get(m.id)?.fields ?? []).filter(
          (d) => d.key && d.key !== m.nameKey && d.key !== 'also_called' && ['select', 'text'].includes(d.type),
        );
        for (const d of details) {
          out.push({
            value: `master:${k.label}|${q.key}|${d.key}`,
            label: `${k.label} › ${q.label || q.key} › ${d.label || d.key}`,
          });
        }
        out.push({ value: `master:${k.label}|${q.key}|`, label: `${k.label} › ${q.label || q.key}` });
      }
    }
    return out;
  })();
  const used = new Set(path.map((p) => p.by));
  const levelOptions = [
    ...levelLabels.map((l) => ({ value: `key:${l}`, label: l })),
    ...masterLevels,
    ...(mode === 'used' ? [{ value: 'head', label: t('webWork.opsUi.stByHead') }] : []),
    { value: 'form', label: t('webWork.opsUi.stByStep') },
    { value: 'worker', label: t('webWork.opsUi.stByWorker') },
    { value: 'item', label: t('webWork.opsUi.stByItem') },
    { value: 'vendor', label: t('webWork.opsUi.stByVendor') },
    { value: 'kind', label: t('webWork.opsUi.stByKind') },
    { value: 'month', label: t('webWork.opsUi.stByMonth') },
    ...(fields.data ?? []).map((f) => ({ value: `field:${f.key}`, label: `${t('webWork.opsUi.stByQuestion')}: ${f.label}` })),
  ].filter((o) => !used.has(o.value));
  const heading = levelOptions.find((o) => o.value === level)?.label ?? level;
  const data = report.data;
  const top = data?.rows[0];

  const open = (row: { key: string; label: string }) => {
    const nextPath = [...path, { by: level, key: row.key, label: `${heading}: ${row.label}` }];
    setPath(nextPath);
    const taken = new Set(nextPath.map((p) => p.by));
    const next = levelOptions.map((o) => o.value).find((v) => !taken.has(v) && !v.startsWith('field:'));
    if (next) setLevel(next);
  };

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {t('webWork.opsUi.stCostHint2')}
      </Text>
      <Group align="flex-end" wrap="wrap">
        <SegmentedControl
          value={mode}
          onChange={(v) => {
            setMode(v as 'used' | 'bought');
            setPath([]);
          }}
          data={[
            { value: 'used', label: t('webWork.opsUi.stModeUsed') },
            { value: 'bought', label: t('webWork.opsUi.stModeBought') },
          ]}
        />
        <TextInput type="date" label={t('webWork.opsUi.stFrom')} value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label={t('webWork.opsUi.stTo')} value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        <Select
          label={t('webWork.opsUi.stGroupBy')}
          data={levelOptions}
          value={level}
          onChange={(v) => setLevel(v || 'item')}
          searchable
          w={240}
        />
        <Button variant="light" disabled={!data?.rows.length} onClick={() => data && downloadCsv(data, heading, path)}>
          {t('webWork.opsUi.stExportCsv')}
        </Button>
      </Group>
      {levelLabels.length === 0 && (
        <Text size="xs" c="dimmed">
          {t('webWork.opsUi.stNoLevelsYet')}
        </Text>
      )}

      {path.length > 0 && (
        <Breadcrumbs>
          <Anchor size="sm" onClick={() => setPath([])}>
            {t('webWork.opsUi.stAll')}
          </Anchor>
          {path.map((p, i) => (
            <Anchor key={i} size="sm" onClick={() => setPath(path.slice(0, i + 1))}>
              {p.label}
            </Anchor>
          ))}
        </Breadcrumbs>
      )}

      {!ready ? null : report.isLoading ? (
        <Center h={120}>
          <Loader />
        </Center>
      ) : report.isError ? (
        <Text c="danger">{(report.error as Error).message}</Text>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4 }}>
            <Card withBorder p="sm">
              <Text size="xs" c="dimmed" tt="uppercase">
                {mode === 'used'
                  ? (data?.other ?? 0) > 0
                    ? t('webWork.opsUi.stTotalCost')
                    : t('webWork.opsUi.stMaterialCost')
                  : t('webWork.opsUi.stModeBought')}
              </Text>
              <Text size="xl" fw={700}>
                {money(data?.total ?? 0)}
              </Text>
              {mode === 'used' && (data?.other ?? 0) > 0 && (
                <Text size="xs" c="dimmed">
                  {t('webWork.opsUi.stSplit', { material: money(data?.material ?? 0), other: money(data?.other ?? 0) })}
                </Text>
              )}
            </Card>
            {mode === 'used' && (
              <Card withBorder p="sm">
                <Text size="xs" c="dimmed" tt="uppercase">
                  {t('webWork.opsUi.stWastage')}
                </Text>
                <Text size="xl" fw={700} c={(data?.waste ?? 0) > 0 ? 'caution' : undefined}>
                  {money(data?.waste ?? 0)}
                </Text>
                {(data?.total ?? 0) > 0 && (
                  <Text size="xs" c="dimmed">
                    {(((data?.waste ?? 0) / data!.total) * 100).toFixed(1)}%
                  </Text>
                )}
              </Card>
            )}
            <Card withBorder p="sm">
              <Text size="xs" c="dimmed" tt="uppercase">
                {t('webWork.opsUi.stGroups', { what: heading })}
              </Text>
              <Text size="xl" fw={700}>
                {data?.rows.length ?? 0}
              </Text>
            </Card>
            <Card withBorder p="sm">
              <Text size="xs" c="dimmed" tt="uppercase">
                {t('webWork.opsUi.stBiggest')}
              </Text>
              <Text size="lg" fw={700} truncate>
                {top ? top.label : '—'}
              </Text>
              {top && (
                <Text size="xs" c="dimmed">
                  {money(top.amount)}
                </Text>
              )}
            </Card>
          </SimpleGrid>
          {(data?.rows ?? []).length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('webWork.opsUi.stNoCostRange')}
            </Text>
          ) : (
            <Table striped highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{heading}</Table.Th>
                  <Table.Th>{t('webWork.opsUi.stAmount')}</Table.Th>
                  <Table.Th>{t('webWork.opsUi.stShare')}</Table.Th>
                  <Table.Th>{t('webWork.opsUi.stQty')}</Table.Th>
                  {mode === 'used' && <Table.Th>{t('webWork.opsUi.stWastage')}</Table.Th>}
                  <Table.Th>{t('webWork.opsUi.stSlips')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data!.rows.map((r) => {
                  const share = data!.total ? (r.amount / data!.total) * 100 : 0;
                  return (
                    <Table.Tr key={r.key} style={{ cursor: 'pointer' }} onClick={() => open(r)}>
                      <Table.Td>
                        <Text size="sm" fw={500}>
                          {r.label}
                        </Text>
                      </Table.Td>
                      <Table.Td>{money(r.amount)}</Table.Td>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          <div style={{ width: 80, height: 6, background: 'var(--mantine-color-gray-2)', borderRadius: 3 }}>
                            <div
                              style={{
                                width: `${Math.max(0, Math.min(100, share))}%`,
                                height: 6,
                                background: 'var(--mantine-color-primary-6)',
                                borderRadius: 3,
                              }}
                            />
                          </div>
                          <Text size="xs">{share.toFixed(1)}%</Text>
                        </Group>
                      </Table.Td>
                      <Table.Td>{r.qty != null ? `${r.qty.toLocaleString('en-IN')} ${r.unit}` : '—'}</Table.Td>
                      {mode === 'used' && <Table.Td>{r.waste > 0 ? money(r.waste) : '—'}</Table.Td>}
                      <Table.Td>{r.slips}</Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          )}
          {(data?.rows ?? []).length > 0 && (
            <Text size="xs" c="dimmed">
              {t('webWork.opsUi.stClickToOpen')}
            </Text>
          )}
        </>
      )}

      <Card withBorder p="sm">
        <Group align="flex-end">
          <TextInput
            label={t('webWork.opsUi.stCostByBlock')}
            placeholder="8/2378"
            value={blockQ}
            onChange={(e) => setBlockQ(e.currentTarget.value)}
          />
          <Button onClick={() => setSearched(blockQ.trim())}>{t('webWork.opsUi.stFind')}</Button>
        </Group>
        {searched && (
          <div style={{ marginTop: 8 }}>
            <Text size="sm" fw={600}>
              {t('webWork.opsUi.stTotal', { amount: cost.data?.total ?? 0 })}
            </Text>
            {(cost.data?.lines ?? []).map((line, i) => (
              <Text key={i} size="xs">
                {line.formName} · {line.itemName} {line.qty} {line.unit} × ₹{line.rate} = ₹{line.amount}
              </Text>
            ))}
            {cost.data && cost.data.lines.length === 0 && (
              <Text size="xs" c="dimmed">
                {t('webWork.opsUi.stNoCost')}
              </Text>
            )}
          </div>
        )}
      </Card>
    </Stack>
  );
}
