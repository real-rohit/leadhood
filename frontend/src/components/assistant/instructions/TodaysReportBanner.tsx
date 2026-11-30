'use client';

import { Alert, Group, Stack, Text } from '@mantine/core';
import { IconReport } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { DirectiveAdmin } from '@/services/assistant.service';

/** "Today's report" built live from the `report` jsonb of the viewer's own open rows (no request). */
export function TodaysReportBanner({ directives, viewerUserId }: { directives: DirectiveAdmin[]; viewerUserId?: string | null }) {
  const { t, locale } = useT();
  const today = new Date().toDateString();
  const mine = directives.filter(
    (d) =>
      d.report?.at &&
      new Date(d.report.at).toDateString() === today &&
      (!viewerUserId || d.createdBy === viewerUserId) &&
      (d.statusView ?? d.status) !== 'archived',
  );
  if (!mine.length) return null;
  const done = mine.filter((d) => (d.statusView ?? d.status) === 'done').length;
  const latest = mine.map((d) => d.report!.at).sort().pop()!;
  return (
    <Alert color="info" variant="light" icon={<IconReport size={16} />} radius="lg" title={`${t('webAgent.instructions.todaysReport')} · ${new Date(latest).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}`}>
      <Stack gap={4}>
        <Text size="xs" c="dimmed">
          {t('webAgent.instructions.reportSummary', { done, open: mine.length - done })}
        </Text>
        {mine.slice(0, 5).map((d) => (
          <Group key={d.id} gap={6} wrap="nowrap" align="flex-start">
            <Text size="xs" fw={600} lineClamp={1} style={{ flex: '0 0 40%' }}>
              {d.text}
            </Text>
            <Text size="xs" c="dimmed" lineClamp={2}>
              {d.report!.lines.slice(0, 2).join(' · ') || t('webAgent.instructions.touchedOf', { touched: d.progress?.done ?? 0, total: d.progress?.total ?? 0 })}
            </Text>
          </Group>
        ))}
      </Stack>
    </Alert>
  );
}
