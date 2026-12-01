'use client';

import { Group, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import api from '@/utils/api';
import { useT, type AppT } from '@/i18n/app';

/** Status "good" green from the design system's fixed status palette. */
const SPEED_COLOR = 'var(--color-action-primary)';

type TimelinePoint = { t: string; count: number };
type ChartPoint = { t: string; label: string; perMinute: number };

function SpeedTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload?: ChartPoint }[];
}) {
  const { t } = useT();
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div
      style={{
        background: 'var(--mantine-color-body)',
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 6,
        padding: '4px 8px',
      }}
    >
      <Text size="xs" fw={600}>
        {t('webMore.broadcasts.perMin', { n: point.perMinute })}
      </Text>
      <Text size="xs" c="dimmed">
        {point.label}
      </Text>
    </div>
  );
}

function formatRemaining(minutes: number, t: AppT): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  if (minutes < 1) return t('webMore.broadcasts.aboutAMinute');
  if (minutes < 60) return t('webMore.broadcasts.aboutNMin', { n: Math.round(minutes) });
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return t('webMore.broadcasts.aboutHM', { h: hours, m: mins });
}

/**
 * Live send-speed graph for one running broadcast, covering its whole run —
 * reconstructed server-side from `sentAt` (see sendTimeline()), not sampled
 * from when this page happened to be opened.
 */
export function BroadcastSpeedGraph({
  broadcastId,
  pending,
}: {
  broadcastId: string;
  pending: number;
}) {
  const { t } = useT();
  const { data, dataUpdatedAt } = useQuery<TimelinePoint[]>({
    queryKey: ['broadcast-timeline', broadcastId],
    queryFn: () => api.get(`/v1/broadcasts/${broadcastId}/timeline`),
    // Refreshed by the broadcasts page on `broadcast_event`; no polling.
  });

  const points: ChartPoint[] = (data || []).map((p) => ({
    t: p.t,
    label: new Date(p.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    perMinute: p.count,
  }));

  if (points.length < 2) return null;

  // The most recent bucket is the current, still-filling minute — excluded
  // from the rate average so a just-started minute doesn't look like a
  // slowdown (and so the ETA below isn't thrown off by a partial sample).
  const lastBucketMs = new Date(points[points.length - 1].t).getTime();
  const isLastBucketPartial = dataUpdatedAt - lastBucketMs < 60_000;
  const completeBuckets = isLastBucketPartial ? points.slice(0, -1) : points;
  const recent = completeBuckets.slice(-5);
  const avgRate = recent.length
    ? recent.reduce((sum, p) => sum + p.perMinute, 0) / recent.length
    : points[points.length - 1].perMinute;
  const remainingLabel = formatRemaining(avgRate > 0 ? pending / avgRate : NaN, t);

  return (
    <div>
      <Group justify="space-between" mb={2}>
        <Text size="xs" c="dimmed">
          {t('webMore.broadcasts.sendSpeed')}
          {remainingLabel ? ` · ${remainingLabel}` : ''}
        </Text>
        <Text size="xs" fw={700} c="primary">
          {t('webMore.broadcasts.perMin', { n: Math.round(avgRate).toLocaleString() })}
        </Text>
      </Group>
      <div style={{ width: '100%', height: 44 }}>
        <ResponsiveContainer>
          <AreaChart data={points} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
            <YAxis hide domain={[0, (max: number) => Math.max(max, 1)]} />
            <Tooltip content={<SpeedTooltip />} cursor={{ stroke: 'var(--mantine-color-default-border)' }} />
            <Area
              type="monotone"
              dataKey="perMinute"
              stroke={SPEED_COLOR}
              strokeWidth={2}
              fill={SPEED_COLOR}
              fillOpacity={0.1}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
