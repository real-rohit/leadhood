'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Group, Pagination, ScrollArea, Select, SimpleGrid, Stack, Table, Text, TextInput, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconSearch } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

interface Dataset {
  key: string;
  label: string;
  site: string | null;
  columns: string[];
  rowCount: number;
  imported: number;
  lastUrl: string | null;
  updatedAt: string;
}

interface Rows {
  key: string;
  label: string;
  columns: string[];
  total: number;
  offset: number;
  rows: Array<Record<string, string> & { _leadId?: string; _detailAt?: string | null; _detailError?: string | null }>;
  /** Rows with a detail page link that is not read yet. */
  waitingForDetail?: number;
}

interface ImportResult {
  dryRun: boolean;
  toImport: number;
  withoutPhone: number;
  message?: string;
  result?: { summary?: { willCreate?: number; created?: number; duplicate?: number; invalid?: number } };
}

const PAGE = 50;
const LEAD_FIELDS = ['phone', 'name', 'company', 'city', 'state', 'email'] as const;

/** Guess which column fills a lead field from its name (the person can change it). */
function guess(field: string, columns: string[]): string | null {
  const words: Record<string, RegExp> = {
    phone: /phone|mobile|tel|contact_?no|whatsapp/i,
    name: /^name$|contact_?name|person|owner/i,
    company: /company|firm|contractor|business|supplier/i,
    city: /city|town|district/i,
    state: /state|province/i,
    email: /e-?mail/i,
  };
  return columns.find((c) => words[field]?.test(c)) ?? null;
}

/** Rows the extension read from list pages (list recipes): view, download, and turn rows with a phone into leads. */
export function CaptureDatasetsCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['capture-datasets'], queryFn: () => api.get<{ items: Dataset[] }>('/capture/datasets') });
  const [open, setOpen] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [preview, setPreview] = useState<ImportResult | null>(null);

  const rowsQ = useQuery({
    queryKey: ['capture-dataset', open, search, page],
    enabled: !!open,
    queryFn: () =>
      api.get<Rows>(
        `/capture/datasets/${encodeURIComponent(open!)}?offset=${(page - 1) * PAGE}&limit=${PAGE}${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`,
      ),
  });

  const fail = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['capture-datasets'] });
    qc.invalidateQueries({ queryKey: ['capture-dataset'] });
  };

  const remove = useMutation({
    mutationFn: (key: string) => api.delete(`/capture/datasets/${encodeURIComponent(key)}`),
    onSuccess: () => {
      setOpen(null);
      refresh();
    },
    onError: fail,
  });
  const download = useMutation({
    mutationFn: (key: string) => api.get<{ fileName: string; csv: string }>(`/capture/datasets/${encodeURIComponent(key)}/csv`),
    onSuccess: ({ fileName, csv }) => {
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: fail,
  });
  const runImport = useMutation({
    mutationFn: (body: { key: string; dryRun: boolean }) =>
      api.post<ImportResult>(`/capture/datasets/${encodeURIComponent(body.key)}/import`, {
        mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => !!v)),
        dryRun: body.dryRun,
      }),
    onSuccess: (r) => {
      setPreview(r);
      if (!r.dryRun) {
        refresh();
        notifications.show({ color: 'primary', message: t('webCaptureDatasets.imported', { n: r.result?.summary?.created ?? 0 }) });
      }
    },
    onError: fail,
  });

  const openSet = (d: Dataset) => {
    setOpen(open === d.key ? null : d.key);
    setSearch('');
    setPage(1);
    setPreview(null);
    setMapping(Object.fromEntries(LEAD_FIELDS.map((f) => [f, guess(f, d.columns)])));
  };

  const items = q.data?.items ?? [];
  const current = items.find((d) => d.key === open) ?? null;
  const data = rowsQ.data;
  const columnOptions = (current?.columns ?? []).map((c) => ({ value: c, label: c }));
  const waiting = data?.waitingForDetail ?? 0;
  const showDetail = waiting > 0 || (data?.rows ?? []).some((r) => !!r._detailAt || !!r._detailError);

  return (
    <Card withBorder radius="md" p="lg">
      <Title order={4}>{t('webCaptureDatasets.title')}</Title>
      <Text size="sm" c="dimmed" mb="sm">
        {t('webCaptureDatasets.intro')}
      </Text>

      {items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webCaptureDatasets.none')}
        </Text>
      ) : (
        <Stack gap="sm">
          {items.map((d) => (
            <Card key={d.key} withBorder radius="md" p="sm">
              <Group justify="space-between" wrap="nowrap">
                <Group gap="xs">
                  <Text fw={600} size="sm">
                    {d.label}
                  </Text>
                  <Badge variant="light">{t('webCaptureDatasets.rows', { n: d.rowCount })}</Badge>
                  {d.imported > 0 && (
                    <Badge variant="light" color="success">
                      {t('webCaptureDatasets.importedBadge', { n: d.imported })}
                    </Badge>
                  )}
                  <Text size="xs" c="dimmed">
                    {d.site ?? ''} · {new Date(d.updatedAt).toLocaleString()}
                  </Text>
                </Group>
                <Group gap="xs" wrap="nowrap">
                  <Button size="compact-xs" variant="light" onClick={() => openSet(d)}>
                    {open === d.key ? t('webCaptureDatasets.hide') : t('webCaptureDatasets.view')}
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="light"
                    leftSection={<IconDownload size={12} />}
                    loading={download.isPending && download.variables === d.key}
                    onClick={() => download.mutate(d.key)}
                  >
                    CSV
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="danger"
                    loading={remove.isPending}
                    onClick={async () => {
                      if (await askConfirm(t('webCaptureDatasets.confirmDelete', { name: d.label, n: d.rowCount }), { danger: true })) remove.mutate(d.key);
                    }}
                  >
                    {t('webCaptureDatasets.delete')}
                  </Button>
                </Group>
              </Group>

              {open === d.key && (
                <Stack gap="sm" mt="sm">
                  <Group gap="xs" wrap="nowrap">
                    <TextInput
                      size="xs"
                      style={{ flex: 1 }}
                      leftSection={<IconSearch size={14} />}
                      placeholder={t('webCaptureDatasets.search')}
                      value={search}
                      onChange={(e) => {
                        setSearch(e.currentTarget.value);
                        setPage(1);
                      }}
                    />
                    {waiting > 0 && (
                      <Tooltip label={t('webCaptureDatasets.waitingDetailHelp')} multiline w={260}>
                        <Badge variant="light" color="warning">
                          {t('webCaptureDatasets.waitingDetail', { n: waiting })}
                        </Badge>
                      </Tooltip>
                    )}
                  </Group>
                  <ScrollArea type="auto">
                    <Table striped withTableBorder fz="xs" miw={Math.max(600, ((data?.columns ?? d.columns).length + (showDetail ? 2 : 1)) * 140)}>
                      <Table.Thead>
                        <Table.Tr>
                          {(data?.columns ?? d.columns).map((c) => (
                            <Table.Th key={c}>{c}</Table.Th>
                          ))}
                          {showDetail && <Table.Th>{t('webCaptureDatasets.detail')}</Table.Th>}
                          <Table.Th>{t('webCaptureDatasets.lead')}</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {(data?.rows ?? []).map((r, i) => (
                          <Table.Tr key={`${page}-${i}`}>
                            {(data?.columns ?? d.columns).map((c) => (
                              <Table.Td key={c} miw={110} maw={280} style={{ overflowWrap: 'break-word' }}>
                                {/^https?:\/\//.test(r[c] ?? '') ? (
                                  <a href={r[c]} target="_blank" rel="noreferrer">
                                    {t('webCaptureDatasets.link')}
                                  </a>
                                ) : (
                                  r[c] ?? ''
                                )}
                              </Table.Td>
                            ))}
                            {showDetail && (
                              <Table.Td miw={110}>
                                {r._detailError ? (
                                  <Text size="xs" c="danger">
                                    {t('webCaptureDatasets.detailFailed', { error: r._detailError })}
                                  </Text>
                                ) : r._detailAt ? (
                                  new Date(r._detailAt).toLocaleString()
                                ) : (
                                  ''
                                )}
                              </Table.Td>
                            )}
                            <Table.Td>{r._leadId ? <a href={`/dashboard/leads/${r._leadId}`}>{t('webCaptureDatasets.open')}</a> : ''}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </ScrollArea>
                  {data && data.total > PAGE && (
                    <Group justify="space-between">
                      <Text size="xs" c="dimmed">
                        {t('webCaptureDatasets.showing', { from: data.offset + 1, to: data.offset + data.rows.length, total: data.total })}
                      </Text>
                      <Pagination size="sm" total={Math.ceil(data.total / PAGE)} value={page} onChange={setPage} />
                    </Group>
                  )}

                  <Text fw={600} size="sm" mt="xs">
                    {t('webCaptureDatasets.importTitle')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t('webCaptureDatasets.importHelp')}
                  </Text>
                  <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
                    {LEAD_FIELDS.map((f) => (
                      <Select
                        key={f}
                        size="xs"
                        label={t(`webCaptureDatasets.field.${f}` as AppKey)}
                        data={columnOptions}
                        value={mapping[f] ?? null}
                        clearable
                        onChange={(v) => {
                          setMapping((m) => ({ ...m, [f]: v }));
                          setPreview(null);
                        }}
                      />
                    ))}
                  </SimpleGrid>
                  <Group>
                    <Button
                      size="xs"
                      variant="light"
                      disabled={!mapping.phone}
                      loading={runImport.isPending && runImport.variables?.dryRun === true}
                      onClick={() => runImport.mutate({ key: d.key, dryRun: true })}
                    >
                      {t('webCaptureDatasets.preview')}
                    </Button>
                    <Button
                      size="xs"
                      disabled={!mapping.phone || !preview?.dryRun || preview.toImport === 0}
                      loading={runImport.isPending && runImport.variables?.dryRun === false}
                      onClick={() => runImport.mutate({ key: d.key, dryRun: false })}
                    >
                      {t('webCaptureDatasets.import', { n: preview?.dryRun ? preview.toImport : 0 })}
                    </Button>
                  </Group>
                  {!mapping.phone && (
                    <Text size="xs" c="dimmed">
                      {t('webCaptureDatasets.noPhoneColumn')}
                    </Text>
                  )}
                  {preview && (
                    <Text size="xs">
                      {preview.toImport === 0
                        ? t('webCaptureDatasets.nothingLine', { missing: preview.withoutPhone })
                        : preview.dryRun
                          ? t('webCaptureDatasets.previewLine', {
                              n: preview.toImport,
                              create: preview.result?.summary?.willCreate ?? 0,
                              dup: preview.result?.summary?.duplicate ?? 0,
                              missing: preview.withoutPhone,
                            })
                          : t('webCaptureDatasets.doneLine', {
                              create: preview.result?.summary?.created ?? 0,
                              dup: preview.result?.summary?.duplicate ?? 0,
                              missing: preview.withoutPhone,
                            })}
                    </Text>
                  )}
                </Stack>
              )}
            </Card>
          ))}
        </Stack>
      )}
    </Card>
  );
}
