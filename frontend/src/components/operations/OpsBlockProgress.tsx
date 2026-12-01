'use client';

import React, { useMemo, useState } from 'react';
import { Badge, Center, Group, Loader, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { OpsFormsService } from '@/services/operations.service';
import { useT } from '@/i18n/app';

/** How many of the chain's info fields get their own column (the rest stay searchable). */
const INFO_COLUMNS = 3;

/**
 * Work progress: one row per start-form entry of the org's FMS chain, one column per
 * chain step. Every label (item word, number column, info columns, steps) comes from
 * the chain setup — nothing here is specific to one industry.
 */
export function OpsBlockProgress() {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [templateId, setTemplateId] = useState<string | null>(null);
  const progress = useQuery({
    queryKey: ['ops-block-progress', templateId],
    queryFn: () => OpsFormsService.blockProgress(templateId),
  });

  const data = progress.data;
  const infoColumns = (data?.infoFields ?? []).slice(0, INFO_COLUMNS);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.blocks ?? []).filter((row) => {
      if (!needle) return true;
      if ((row.subjectKey ?? row.blockNumber ?? '').toLowerCase().includes(needle)) return true;
      return Object.values(row.info ?? {}).some((v) => v.toLowerCase().includes(needle));
    });
  }, [data, q]);

  if (progress.isLoading) {
    return (
      <Center p="xl">
        <Loader size="sm" />
      </Center>
    );
  }
  if (progress.isError) {
    return (
      <Text p="md" c="danger" size="sm">
        {t('webWork.opsUi.blockWorkLoadFailed')}
      </Text>
    );
  }

  const steps = data?.steps ?? [];
  const chains = data?.chains ?? [];
  if (!data?.templateId) {
    return (
      <Text p="md" c="dimmed" size="sm">
        {t('webWork.opsUi.workNoChain')}
      </Text>
    );
  }

  const numberHeader =
    data.subjectLabel || data.subjectKeyLabel || t('webWork.opsUi.itemNumber');

  return (
    <Stack gap="sm" p="md">
      <Text size="sm" c="dimmed">
        {t('webWork.opsUi.blockWorkHint')}
      </Text>
      <Group gap="sm" align="flex-end" wrap="wrap">
        {chains.length > 1 ? (
          <Select
            label={t('webWork.opsUi.workChain')}
            data={chains.map((c) => ({ value: c.id, label: c.name }))}
            value={data.templateId}
            onChange={(v) => setTemplateId(v)}
            allowDeselect={false}
            w={240}
          />
        ) : null}
        <TextInput
          style={{ flex: 1, minWidth: 200 }}
          placeholder={t('webWork.opsUi.blockSearchHint')}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
        />
      </Group>
      <Table.ScrollContainer minWidth={860}>
        <Table striped highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{numberHeader}</Table.Th>
              {infoColumns.map((f) => (
                <Table.Th key={f.key}>{f.label}</Table.Th>
              ))}
              {steps.map((step) => (
                <Table.Th key={step.key}>{step.label}</Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((row) => (
              <Table.Tr key={row.id}>
                <Table.Td>{row.subjectKey || row.blockNumber || '—'}</Table.Td>
                {infoColumns.map((f) => (
                  <Table.Td key={f.key}>{row.info?.[f.key] || '—'}</Table.Td>
                ))}
                {steps.map((step) => (
                  <Table.Td key={step.key}>
                    <Badge color={row.work[step.key] ? 'success' : 'neutral'} variant="light">
                      {row.work[step.key] ? t('app.done') : t('webWork.opsUi.pending')}
                    </Badge>
                  </Table.Td>
                ))}
              </Table.Tr>
            ))}
            {!rows.length ? (
              <Table.Tr>
                <Table.Td colSpan={1 + infoColumns.length + steps.length}>
                  <Text size="sm" c="dimmed">
                    {t('webWork.opsUi.noBlocks')}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ) : null}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Stack>
  );
}
