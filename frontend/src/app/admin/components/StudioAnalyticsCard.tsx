'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, Group, Progress, SegmentedControl, SimpleGrid, Stack, Text } from '@mantine/core';
import { videoStudioService } from '@/services/video-studio.service';
import { ErrorBlock, LoadingBlock } from './ui';

const STAGE_LABEL: Record<string, string> = {
  created: 'Created',
  script: 'Script done',
  confirmed: 'Run confirmed',
  rendered: 'Video rendered',
  shared: 'Shared on WhatsApp',
};

function duration(ms: number | null): string {
  if (ms === null) return '—';
  const min = ms / 60000;
  if (min < 60) return `${Math.round(min)} min`;
  const h = min / 60;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} days`;
}

/**
 * Super Admin → Video Studio (PRD v2.1 FR-31): the funnel created → script → confirmed →
 * rendered → shared, time to the first video (p50 / p90), failures by error code and how far the
 * shown estimates were from what runs really cost. All organizations.
 */
export function StudioAnalyticsCard() {
  const [days, setDays] = useState('30');
  const q = useQuery({
    queryKey: ['admin', 'studio-analytics', days],
    queryFn: () => videoStudioService.analytics(Number(days)),
    staleTime: 60_000,
  });
  const d = q.data;
  const top = Math.max(1, d?.funnel[0]?.projects ?? 0);
  return (
    <Card padding="lg" data-testid="admin-studio-analytics">
      <Group justify="space-between" mb="sm">
        <div>
          <Text fw={600}>Video Studio</Text>
          <Text size="xs" c="dimmed">
            Funnel, time to first video, failures and estimate vs actual (all organizations)
          </Text>
        </div>
        <SegmentedControl
          size="xs"
          value={days}
          onChange={setDays}
          data={[
            { value: '7', label: '7 days' },
            { value: '30', label: '30 days' },
            { value: '90', label: '90 days' },
          ]}
        />
      </Group>
      {q.isLoading ? (
        <LoadingBlock h={160} />
      ) : q.isError || !d ? (
        <ErrorBlock error={q.error ?? new Error("Video Studio numbers could not be loaded.")} onRetry={() => void q.refetch()} />
      ) : (
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
          <Stack gap={6}>
            <Text size="sm" fw={600}>Funnel (videos)</Text>
            {d.funnel.map((f) => (
              <Stack key={f.stage} gap={2}>
                <Group justify="space-between">
                  <Text size="xs">{STAGE_LABEL[f.stage] ?? f.stage}</Text>
                  <Text size="xs" fw={600}>
                    {f.projects} · {Math.round((f.projects / top) * 100)}%
                  </Text>
                </Group>
                <Progress value={(f.projects / top) * 100} size="sm" />
              </Stack>
            ))}
          </Stack>
          <Stack gap="sm">
            <div>
              <Text size="sm" fw={600}>Time to first video</Text>
              <Text size="xs">
                p50 {duration(d.timeToFirstVideo.p50Ms)} · p90 {duration(d.timeToFirstVideo.p90Ms)} ({d.timeToFirstVideo.samples} videos)
              </Text>
            </div>
            <div>
              <Text size="sm" fw={600}>Estimate vs actual</Text>
              <Text size="xs">
                {d.estimateVsActual.runs} runs · shown {d.estimateVsActual.estimateCredits} cr · cost {d.estimateVsActual.actualCredits} cr · gap{' '}
                {d.estimateVsActual.gapPct === null ? '—' : `${d.estimateVsActual.gapPct}%`} (median{' '}
                {d.estimateVsActual.p50GapPct === null ? '—' : `${d.estimateVsActual.p50GapPct}%`})
              </Text>
              <Text size="xs" c="dimmed">
                Refunds: {d.refunds.count} · {d.refunds.credits} cr back
              </Text>
            </div>
            <div>
              <Text size="sm" fw={600}>Failures by error code</Text>
              {d.failuresByCode.length === 0 ? (
                <Text size="xs" c="dimmed">No failed runs.</Text>
              ) : (
                d.failuresByCode.map((f) => (
                  <Group key={f.errorCode} justify="space-between">
                    <Text size="xs" ff="monospace">{f.errorCode}</Text>
                    <Text size="xs" fw={600}>{f.count}</Text>
                  </Group>
                ))
              )}
            </div>
          </Stack>
        </SimpleGrid>
      )}
    </Card>
  );
}
