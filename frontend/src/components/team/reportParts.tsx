'use client';

/** Report building blocks moved from the old Agent Reports page (KPI cards, busy-hours chart, channel bars, log filters). */
import React from 'react';
import { Box, Card, Group, Stack, Text, ThemeIcon, Tooltip } from '@mantine/core';
import type { AgentLogEventCounts, ChannelTouches } from '@/services/agent-reports.service';
import { formatIstDateKey, reportingTimeZone, timeZoneShortLabel } from '@/utils/reporting-timezone';
import { useT, type AppKey, type AppT } from '@/i18n/app';

export const EVENT_DEFINITIONS: Record<string, AppKey> = {
  personal_ack: 'webSales.agentReports.evDef_personal_ack',
  agent_replied: 'webSales.agentReports.evDef_agent_replied',
  guide_and_resume: 'webSales.agentReports.evDef_guide_and_resume',
  ai_resumed: 'webSales.agentReports.evDef_ai_resumed',
  system_task_churn: 'webSales.agentReports.evDef_system_task_churn',
  auto_closed: 'webSales.agentReports.evDef_auto_closed',
  task_completed: 'webSales.agentReports.evDef_task_completed',
  message_sent: 'webSales.agentReports.evDef_message_sent',
  update: 'webSales.agentReports.evDef_update',
};

export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes == null || minutes < 0) return '—';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (hours < 48) return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function formatPct(v: number | null | undefined): string {
  if (v == null) return '—';
  return `${v}%`;
}

const EMPTY_CHANNEL_TOUCHES: ChannelTouches = {
  whatsapp: 0,
  instagram: 0,
  messenger: 0,
  other: 0,
};

const EMPTY_PEAK_HOURS = Array(24).fill(0);

export function PeakHoursHeatmap({
  hours,
  title,
  activityByDay,
  onHourClick,
  onDayClick,
}: {
  hours?: number[];
  title?: string;
  activityByDay?: Record<string, number>;
  onHourClick?: (hour: number, count: number) => void;
  onDayClick?: (day: string, count: number) => void;
}) {
  const { t } = useT();
  const safeHours = hours?.length === 24 ? hours : EMPTY_PEAK_HOURS;
  const max = Math.max(...safeHours, 1);
  const dayEntries = Object.entries(activityByDay || {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const dayMax = Math.max(...dayEntries.map(([, c]) => c), 1);

  return (
    <Stack gap="sm">
      {title && (
        <div>
          <Text size="xs" fw={700} c="dimmed" tt="uppercase">{title}</Text>
          <Text size="10px" c="dimmed">
            {t('webSales.agentReports.allDaysCombined', { tz: timeZoneShortLabel(reportingTimeZone()) })}
          </Text>
        </div>
      )}
      <Group gap={3} wrap="nowrap" align="flex-end" style={{ overflowX: 'auto', paddingBottom: 4 }}>
        {safeHours.map((count, hour) => (
          <Tooltip key={hour} label={`${hour.toString().padStart(2, '0')}:00 ${timeZoneShortLabel(reportingTimeZone())} — ${t('webSales.agentReports.nEvents', { n: count })}`}>
            <Stack
              gap={2}
              align="center"
              style={{ minWidth: 18, cursor: onHourClick ? 'pointer' : undefined }}
              onClick={() => onHourClick?.(hour, count)}
            >
              <Text size="8px" fw={600} c={count > 0 ? 'primary.7' : 'dimmed'}>
                {count > 0 ? count : ''}
              </Text>
              <Box
                style={{
                  width: 12,
                  height: Math.max(4, (count / max) * 40),
                  backgroundColor:
                    count > 0 ? 'var(--mantine-color-primary-5)' : 'var(--mantine-color-neutral-3)',
                  borderRadius: 2,
                }}
              />
              <Text size="8px" c="dimmed">{hour % 6 === 0 ? hour : ''}</Text>
            </Stack>
          </Tooltip>
        ))}
      </Group>

      {dayEntries.length > 1 && (
        <Stack gap={4}>
          <Text size="xs" fw={700} c="dimmed" tt="uppercase">
            {t('webSales.agentReports.activityByDay', { tz: timeZoneShortLabel(reportingTimeZone()) })}
          </Text>
          <Group gap={4} wrap="nowrap" align="flex-end" style={{ overflowX: 'auto' }}>
            {dayEntries.map(([day, count]) => (
              <Tooltip key={day} label={`${formatIstDateKey(day, 'DD MMM YYYY')} — ${t('webSales.agentReports.nEvents', { n: count })}`}>
                <Stack
                  gap={2}
                  align="center"
                  style={{ minWidth: 28, cursor: onDayClick ? 'pointer' : undefined }}
                  onClick={() => onDayClick?.(day, count)}
                >
                  <Text size="8px" fw={600}>{count}</Text>
                  <Box
                    style={{
                      width: 18,
                      height: Math.max(4, (count / dayMax) * 36),
                      backgroundColor: 'var(--mantine-color-primary-5)',
                      borderRadius: 2,
                    }}
                  />
                  <Text size="8px" c="dimmed">{formatIstDateKey(day, 'DD')}</Text>
                </Stack>
              </Tooltip>
            ))}
          </Group>
        </Stack>
      )}
    </Stack>
  );
}

export function ChannelBars({
  touches,
  onChannelClick,
}: {
  touches?: ChannelTouches;
  onChannelClick?: (channel: keyof ChannelTouches, count: number) => void;
}) {
  const { t } = useT();
  const data = touches ?? EMPTY_CHANNEL_TOUCHES;
  const items = [
    { key: 'whatsapp', label: 'WhatsApp', color: 'var(--color-brand-whatsapp)' },
    { key: 'instagram', label: 'Instagram', color: 'var(--color-brand-instagram)' },
    { key: 'messenger', label: 'Messenger', color: 'var(--color-brand-messenger)' },
    { key: 'other', label: t('webSales.agentReports.other'), color: 'var(--mantine-color-neutral-5)' },
  ] as const;
  const total = items.reduce((s, i) => s + data[i.key], 0) || 1;
  return (
    <Stack gap="xs">
      {items.map((item) => (
        <div
          key={item.key}
          onClick={() => onChannelClick?.(item.key, data[item.key])}
          style={{ cursor: onChannelClick ? 'pointer' : undefined }}
        >
          <Group justify="space-between" mb={2}>
            <Text size="xs">{item.label}</Text>
            <Text size="xs" fw={600}>{data[item.key]}</Text>
          </Group>
          <Box
            style={{
              height: 8,
              borderRadius: 4,
              background: 'var(--mantine-color-neutral-2)',
              overflow: 'hidden',
            }}
          >
            <Box
              style={{
                width: `${(data[item.key] / total) * 100}%`,
                height: '100%',
                background: item.color,
              }}
            />
          </Box>
        </div>
      ))}
    </Stack>
  );
}

export function KpiCard({
  label,
  value,
  hint,
  color,
  icon,
  onClick,
}: {
  label: string;
  value: string | number;
  hint?: string;
  color: string;
  icon: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <Card
      shadow="xs"
      radius="md"
      withBorder
      onClick={onClick}
      style={{ cursor: onClick ? 'pointer' : undefined }}
    >
      <Group wrap="nowrap" justify="space-between" align="flex-start">
        <div>
          <Text size="xs" c="dimmed" tt="uppercase" fw={700}>{label}</Text>
          <Text
            size="xl"
            fw={800}
            mt={3}
            c={onClick ? 'primary.6' : undefined}
            td={onClick ? 'underline' : undefined}
            style={{ textUnderlineOffset: 3 }}
          >
            {typeof value === 'number' ? value.toLocaleString() : value}
          </Text>
          {hint && <Text size="10px" c="dimmed" mt={2}>{hint}</Text>}
        </div>
        <ThemeIcon size="lg" radius="md" variant="light" color={color}>
          {icon}
        </ThemeIcon>
      </Group>
    </Card>
  );
}

export const LOG_FILTER_OPTIONS: { value: string; labelKey: AppKey; countKey: keyof AgentLogEventCounts }[] = [
  { value: 'all', labelKey: 'webSales.agentReports.ev_all', countKey: 'all' },
  { value: 'personal_ack', labelKey: 'webSales.agentReports.ev_personal_ack', countKey: 'personal_ack' },
  { value: 'agent_replied', labelKey: 'webSales.agentReports.ev_agent_replied', countKey: 'agent_replied' },
  { value: 'guide_and_resume', labelKey: 'webSales.agentReports.ev_guide_and_resume', countKey: 'guide_and_resume' },
  { value: 'ai_resumed', labelKey: 'webSales.agentReports.ev_ai_resumed', countKey: 'ai_resumed' },
  { value: 'system_task_churn', labelKey: 'webSales.agentReports.ev_system_task_churn', countKey: 'system_task_churn' },
  { value: 'auto_closed', labelKey: 'webSales.agentReports.ev_auto_closed', countKey: 'auto_closed' },
  { value: 'task_completed', labelKey: 'webSales.agentReports.ev_task_completed', countKey: 'task_completed' },
  { value: 'message_sent', labelKey: 'webSales.agentReports.ev_message_sent', countKey: 'message_sent' },
  { value: 'update', labelKey: 'webSales.agentReports.ev_update', countKey: 'update' },
];

export function buildFilterOptions(t: AppT, counts: AgentLogEventCounts | null) {
  return LOG_FILTER_OPTIONS.map((opt) => ({
    value: opt.value,
    label: `${t(opt.labelKey)} (${counts ? counts[opt.countKey] : '—'})`,
  }));
}
