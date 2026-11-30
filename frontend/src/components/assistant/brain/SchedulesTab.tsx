'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Group, Skeleton, Stack, Switch, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import { AssistantService, BRAIN_KEYS, type ScheduleGroup, type ScheduleRow as ScheduleRowData } from '@/services/assistant.service';
import { agoLabel, whenLabel } from './brainFormat';

const GROUPS: ScheduleGroup[] = ['daily', 'nudges', 'assist', 'quiet'];
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One row: Switch (disabled with the reason from editableBy), next/last run, "Set by", override pill. */
export function ScheduleRow({ row, onToggle, busy }: { row: ScheduleRowData; onToggle: (on: boolean) => void; busy?: boolean }) {
  const { t, locale } = useT();
  const canToggle = row.editableBy !== 'none';
  const reason: AppKey | null = canToggle ? null : row.scope === 'org' ? 'webAgent.brain.schedules.orgOnly' : 'webAgent.brain.schedules.managerOnly';
  const checked = row.scope === 'both' && row.override ? row.effective : row.scope === 'member' ? row.on : row.on;
  const control = (
    <Switch
      size="sm"
      checked={checked}
      disabled={!canToggle || busy}
      onChange={(e) => onToggle(e.currentTarget.checked)}
      aria-label={row.label}
    />
  );
  return (
    <div className="vq-brain-sched-row" data-effective={row.effective ? 'true' : 'false'}>
      {reason ? (
        <Tooltip label={t(reason)} withArrow>
          <span>{control}</span>
        </Tooltip>
      ) : (
        control
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <Group gap={6} wrap="wrap">
          <Text size="sm" fw={500}>
            {row.label}
          </Text>
          {row.detail ? (
            <Text size="xs" c="dimmed">
              {row.detail}
            </Text>
          ) : null}
          {row.override && row.override.on === false ? (
            <Badge size="xs" variant="light" color="warning">
              {row.override.until ? t('webAgent.brain.schedules.offForYou', { date: whenLabel(row.override.until, locale) }) : t('webAgent.brain.schedules.effectiveOff')}
            </Badge>
          ) : null}
          {!row.on && row.scope !== 'member' ? (
            <Badge size="xs" variant="light" color="neutral">
              {t('webAgent.brain.schedules.effectiveOff')}
            </Badge>
          ) : null}
        </Group>
        <Group gap={10} wrap="wrap">
          {row.nextRunAt && row.effective ? (
            <Text size="xs" c="dimmed">
              {t('webAgent.brain.schedules.next', { time: whenLabel(row.nextRunAt, locale) })}
            </Text>
          ) : null}
          {row.lastRunAt ? (
            <Text size="xs" c="dimmed">
              {t('webAgent.brain.schedules.last', { time: whenLabel(row.lastRunAt, locale) })}
            </Text>
          ) : null}
          {row.setBy?.name ? (
            <Text size="xs" c="dimmed">
              {t('webAgent.brain.schedules.setBy', { name: row.setBy.name, ago: agoLabel(row.setBy.at, locale, t) })}
            </Text>
          ) : null}
          {reason === 'webAgent.brain.schedules.orgOnly' ? (
            <Anchor size="xs" href="/dashboard/settings/organization/ai">
              {t('webAgent.brain.schedules.openSettings')}
            </Anchor>
          ) : null}
        </Group>
      </div>
    </div>
  );
}

export function SchedulesTab({ userId }: { userId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: BRAIN_KEYS.schedules(userId), queryFn: () => AssistantService.brainSchedules(userId) });
  const toggle = useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) => AssistantService.toggleSchedule(userId, key, on),
    onSuccess: (data) => {
      qc.setQueryData(BRAIN_KEYS.schedules(userId), data);
      void qc.invalidateQueries({ queryKey: BRAIN_KEYS.map(userId) });
      void qc.invalidateQueries({ queryKey: BRAIN_KEYS.team });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errText(err) }),
  });
  if (q.isLoading) {
    return (
      <Stack gap={8}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} h={44} radius={10} />
        ))}
      </Stack>
    );
  }
  if (q.isError || !q.data) {
    return (
      <Alert color="danger" title={t('webAgent.common.errorTitle')}>
        {q.error ? errText(q.error) : t('webAgent.brain.loadError')}
      </Alert>
    );
  }
  return (
    <Stack gap={16} className="vq-brain-fade">
      {GROUPS.map((g) => {
        const rows = q.data!.rows.filter((r) => r.group === g);
        if (!rows.length) return null;
        return (
          <Stack key={g} gap={6} component="section" aria-labelledby={`brain-sched-${g}`}>
            <Text id={`brain-sched-${g}`} fw={600}>
              {t(`webAgent.brain.schedules.group.${g}` as AppKey)}
            </Text>
            {rows.map((r) => (
              <ScheduleRow key={r.key} row={r} busy={toggle.isPending} onToggle={(on) => toggle.mutate({ key: r.key, on })} />
            ))}
          </Stack>
        );
      })}
      <Text size="xs" c="dimmed">
        {q.data.timezone}
      </Text>
    </Stack>
  );
}
