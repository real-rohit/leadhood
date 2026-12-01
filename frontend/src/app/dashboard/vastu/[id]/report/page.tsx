'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Center, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { IconArrowLeft, IconPrinter } from '@tabler/icons-react';
import { VastuService } from '@/services/vastu.service';
import { useT } from '@/i18n/app';
import { computeResults } from '@/components/vastu/lib';
import { hydrate } from '@/components/vastu/editor/useVastuProject';
import { VastuReportBody } from '@/components/vastu/report/VastuReportBody';
import '@/components/vastu/report/vastu-report.css';

/** Printable A4 vastu report of one project ("Print / Save as PDF" uses the browser's print). */
export default function VastuReportPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale } = useT();
  // Own query key: the editor's cached copy is the one it opened with, not the latest autosave.
  const query = useQuery({ queryKey: ['vastu', 'report', id], queryFn: () => VastuService.get(id), staleTime: 0 });
  const state = useMemo(() => (query.data ? hydrate(query.data) : null), [query.data]);
  const results = useMemo(() => (state ? computeResults(state) : null), [state]);

  if (query.isLoading) return <Center p="xl"><Loader /></Center>;
  if (query.isError || !query.data || !state) {
    return <Center p="xl"><Alert color="red">{(query.error as Error | null)?.message || t('webVastu.share.loadFailed')}</Alert></Center>;
  }

  return (
    <Box p="md">
      <Group justify="space-between" mb="md" className="vastu-report-noprint" maw="210mm" mx="auto">
        <Button component={Link} href={`/dashboard/vastu/${id}`} variant="subtle" leftSection={<IconArrowLeft size={16} />}>{t('webVastu.report.back')}</Button>
        <Button leftSection={<IconPrinter size={16} />} onClick={() => window.print()}>{t('webVastu.report.print')}</Button>
      </Group>
      <Stack className="vastu-report" gap="lg">
        <Group justify="space-between" align="flex-end" className="vastu-report-head" wrap="nowrap">
          <Stack gap={2}>
            <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{t('webVastu.report.title')}</Text>
            <Title order={2}>{query.data.name}</Title>
          </Stack>
          <Stack gap={0} align="flex-end">
            <Text size="xs" c="dimmed">{t('webVastu.report.date')}</Text>
            <Text fw={600}>{new Date().toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
          </Stack>
        </Group>
        <VastuReportBody state={state} results={results} />
        <Text size="xs" c="dimmed" ta="center" className="vastu-report-foot">{t('webVastu.report.madeWith')}</Text>
      </Stack>
    </Box>
  );
}
