'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Center,
  Group,
  Loader,
  Pagination,
  SegmentedControl,
  Table,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import {
  IconArrowsSort,
  IconChevronDown,
  IconChevronUp,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import {
  OpsFormsService,
  type OpsForm,
  type OpsFormSubmission,
} from '@/services/operations.service';
import {
  formatLookupStoredValue,
  formatNumberWithUnit,
  formatOwnerClock,
  formatAmPmDateTime,
  expandGridCells,
  isDisplayFieldType,
  isNumericFieldType,
  readStoredAnswer,
  type OpsFieldDefinition,
} from '@/components/operations/ops-field-types';
import { useT, type AppT } from '@/i18n/app';

function collectAnswerFields(fields: OpsFieldDefinition[]): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (f.type === 'group') {
        walk(f.fields ?? []);
        continue;
      }
      if (isDisplayFieldType(f.type)) continue;
      if (f.type === 'grid') {
        out.push(...expandGridCells(f)); // one column per cell
        continue;
      }
      out.push(f);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return out;
}

function formatCell(value: unknown, t: AppT): string {
  const pulled = formatLookupStoredValue(value, t);
  if (pulled) return pulled;
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? t('app.yes') : t('app.no');
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        item && typeof item === 'object' && 'fileName' in item
          ? String((item as { fileName?: string }).fileName)
          : String(item),
      )
      .join(', ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return formatOwnerClock(value) ?? String(value);
}

function toDay(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fromDaysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return toDay(d);
}

function formatSubmittedAt(iso: string) {
  return formatAmPmDateTime(iso);
}

function SortMark({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return <IconArrowsSort size={12} opacity={0.45} />;
  return dir === 'asc' ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />;
}

const PAGE_SIZE = 25;

export function OpsFormAnswersExplorer({
  form,
  days,
}: {
  form: OpsForm;
  days: number;
}) {
  const { t } = useT();
  const [page, setPage] = useState(1);
  const [period, setPeriod] = useState(String(days));
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const answerFields = useMemo(
    () => collectAnswerFields(form.fields ?? []),
    [form.fields],
  );

  useEffect(() => {
    setPage(1);
    setPeriod(String(days));
    setSortBy('createdAt');
    setSortDir('desc');
  }, [form.id, days]);

  const periodDays = period === 'all' ? null : Number(period);
  const from = periodDays ? fromDaysAgo(periodDays) : undefined;

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['ops-form-answers', form.id, page, from, sortBy, sortDir],
    queryFn: () =>
      OpsFormsService.listSubmissions(form.id, page, PAGE_SIZE, {
        from,
        sortBy,
        sortDir,
      }),
  });

  const toggleSort = (key: string) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'createdAt' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  const headerBtn = (key: string, label: string) => (
    <UnstyledButton onClick={() => toggleSort(key)} style={{ width: '100%' }}>
      <Group gap={4} wrap="nowrap">
        <Text size="xs" fw={700} lineClamp={1}>
          {label}
        </Text>
        <SortMark active={sortBy === key} dir={sortDir} />
      </Group>
    </UnstyledButton>
  );

  return (
    <div>
      <Group justify="space-between" mb="sm" wrap="wrap">
        <div>
          <Title order={5}>{t('webWork.opsUi.answers')}</Title>
          <Text size="xs" c="dimmed">
            {period === 'all'
              ? t('webWork.opsUi.submittedAllTime')
              : t('webWork.opsUi.submittedLastDays', { n: period })}
            {from ? ` · ${t('webWork.opsUi.fromToToday', { from })}` : ''}
          </Text>
        </div>
        <Group gap="xs" wrap="wrap">
          <SegmentedControl
            size="xs"
            value={period}
            onChange={(v) => {
              setPeriod(v);
              setPage(1);
            }}
            data={[
              { value: '7', label: t('webWork.opsUi.nDays', { n: 7 }) },
              { value: '30', label: t('webWork.opsUi.nDays', { n: 30 }) },
              { value: '90', label: t('webWork.opsUi.nDays', { n: 90 }) },
              { value: 'all', label: t('app.all') },
            ]}
          />
        </Group>
      </Group>

      {isError ? (
        <Text c="danger" size="sm">
          {t('webWork.opsUi.answersLoadFailed')}
          {(error as Error)?.message ? `: ${(error as Error).message}` : ''}
        </Text>
      ) : isLoading || !data ? (
        <Center h={160}>
          <Loader size="sm" />
        </Center>
      ) : (
        <>
          <Table.ScrollContainer minWidth={720}>
            <Table striped highlightOnHover withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={48}>#</Table.Th>
                  <Table.Th miw={140}>{headerBtn('submittedBy', t('webWork.forms.submittedBy'))}</Table.Th>
                  <Table.Th miw={160}>{headerBtn('createdAt', t('webWork.opsUi.submittedAtCol'))}</Table.Th>
                  {answerFields.map((f) => (
                    <Table.Th key={f.key} miw={140}>
                      {headerBtn(f.key, f.label || f.key)}
                    </Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.data.map((sub: OpsFormSubmission, idx: number) => (
                  <Table.Tr key={sub.id}>
                    <Table.Td>{(page - 1) * PAGE_SIZE + idx + 1}</Table.Td>
                    <Table.Td>
                      <Text size="sm">{sub.submitterName || t('app.unknown')}</Text>
                      <Text size="xs" c="dimmed">
                        {sub.submitterEmail}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{formatSubmittedAt(sub.createdAt)}</Text>
                    </Table.Td>
                    {answerFields.map((f) => {
                      const stored = readStoredAnswer(f, sub.payload, sub.formSnapshot);
                      return (
                      <Table.Td key={f.key} style={{ maxWidth: 280, whiteSpace: 'pre-wrap' }}>
                        <Text size="sm">
                          {isNumericFieldType(f.type)
                            ? formatNumberWithUnit(stored.value, stored.unitValue, f.unit)
                            : formatCell(stored.value, t)}
                        </Text>
                      </Table.Td>
                      );
                    })}
                  </Table.Tr>
                ))}
                {data.data.length === 0 && (
                  <Table.Tr>
                    <Table.Td colSpan={3 + answerFields.length}>
                      <Center py="lg">
                        <Text c="dimmed" size="sm">
                          {t('webWork.opsUi.noSubmissionsPeriod')}
                        </Text>
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                )}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <Group justify="space-between" mt="sm">
            <Text size="xs" c="dimmed">
              {t(data.total === 1 ? 'webWork.opsUi.oneSubmission' : 'webWork.opsUi.nSubmissions', { n: data.total })}
            </Text>
            {totalPages > 1 && (
              <Pagination size="sm" total={totalPages} value={page} onChange={setPage} />
            )}
          </Group>
        </>
      )}
    </div>
  );
}
