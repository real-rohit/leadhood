'use client';

/**
 * Phone app health pieces (from the old Agent Health page): the status dot, the Phone setup cell of
 * the People table and the full check list shown on an agent's page.
 */
import { Badge, Box, Group, Stack, Text, ThemeIcon, Tooltip } from '@mantine/core';
import { IconCheck, IconHelpCircle, IconX } from '@tabler/icons-react';
import { CHECK_LABELS, type AgentHealthRow, type HealthOverall } from '@/services/agent-health.service';
import { useT } from '@/i18n/app';

export function overallColor(o: HealthOverall | null | undefined): string {
  if (o === 'ok') return 'primary';
  if (o === 'warn') return 'caution';
  if (o === 'critical') return 'danger';
  return 'neutral';
}

export function StatusIcon({ status }: { status: string }) {
  if (status === 'pass') {
    return (
      <ThemeIcon size="sm" color="primary" variant="light" radius="xl">
        <IconCheck size={12} />
      </ThemeIcon>
    );
  }
  if (status === 'fail') {
    return (
      <ThemeIcon size="sm" color="danger" variant="light" radius="xl">
        <IconX size={12} />
      </ThemeIcon>
    );
  }
  return (
    <ThemeIcon size="sm" color="neutral" variant="light" radius="xl">
      <IconHelpCircle size={12} />
    </ThemeIcon>
  );
}

/** Green / amber / red dot for an agent's phone health. */
export function StatusDot({ health }: { health?: AgentHealthRow | null }) {
  const { t } = useT();
  const label = !health
    ? t('webTeamApp.noPhoneReport')
    : health.overall === 'ok'
      ? t('webSales.agentHealth.healthy')
      : health.overall === 'warn'
        ? t('webSales.agentHealth.warnings')
        : t('webSales.agentHealth.critical');
  return (
    <Tooltip label={label} withArrow>
      <Box
        component="span"
        aria-label={label}
        data-status={health?.overall ?? 'none'}
        style={{
          display: 'inline-block',
          width: 10,
          height: 10,
          borderRadius: '50%',
          flex: '0 0 auto',
          background: `var(--mantine-color-${overallColor(health?.overall)}-6)`,
        }}
      />
    </Tooltip>
  );
}

export function liveStatusColor(s: AgentHealthRow['meta']['liveStatus']): string {
  if (s === 'active') return 'primary';
  if (s === 'background') return 'caution';
  if (s === 'offline') return 'danger';
  return 'neutral';
}

export function useLiveStatusLabel() {
  const { t } = useT();
  return (s: AgentHealthRow['meta']['liveStatus']) =>
    s === 'active'
      ? t('webSales.agentHealth.active')
      : s === 'background'
        ? t('webSales.agentHealth.background')
        : s === 'away'
          ? t('webSales.calls.statusAway')
          : s === 'offline'
            ? t('webSales.calls.statusOffline')
            : t('webSales.calls.notReporting');
}

/** Whether this phone can record calls (Google Phone cannot). */
export function recordingsPossible(h: AgentHealthRow): boolean | null {
  const check = h.checks.find((c) => c.id === 'recordingSupported');
  if (check?.status === 'pass') return true;
  if (check?.status === 'fail') return false;
  if (h.meta.defaultDialer === 'com.google.android.dialer') return false;
  return null;
}

/** The first failing (or unknown) check's reason, or "All checks passed". */
export function topIssue(h: AgentHealthRow, allPassed: string): string {
  const fail = h.checks.find((c) => c.status === 'fail');
  const unknown = h.checks.find((c) => c.status === 'unknown');
  return fail?.reason || unknown?.reason || allPassed;
}

/** Compact "Phone setup" cell: login gate, app version, recordings possible, in-app state. */
export function PhoneSetupCell({ health }: { health?: AgentHealthRow | null }) {
  const { t } = useT();
  const liveLabel = useLiveStatusLabel();
  if (!health) {
    return (
      <Text size="xs" c="dimmed">
        {t('webTeamApp.noPhoneReport')}
      </Text>
    );
  }
  const rec = recordingsPossible(health);
  const app =
    health.meta.appVersion && health.meta.buildNumber != null
      ? `${health.meta.appVersion} (${health.meta.buildNumber})`
      : '—';
  return (
    <Stack gap={4}>
      <Group gap={4} wrap="wrap">
        {health.gateReady === false ? (
          <Badge size="xs" color="warning" variant="filled">
            {t('webSales.agentHealth.appLocked')}
          </Badge>
        ) : health.gateReady ? (
          <Badge size="xs" color="primary" variant="outline">
            {t('webSales.agentHealth.gateReady')}
          </Badge>
        ) : null}
        <Badge size="xs" variant="light" color={liveStatusColor(health.meta.liveStatus)}>
          {liveLabel(health.meta.liveStatus)}
        </Badge>
        <Badge size="xs" variant="light" color={rec === false ? 'danger' : rec ? 'primary' : 'neutral'}>
          {rec === false ? t('webTeamApp.cannotRecord') : rec ? t('webTeamApp.canRecord') : t('webTeamApp.recordingUnknown')}
        </Badge>
      </Group>
      <Text size="xs" c="dimmed">
        {t('webSales.agentHealth.app')}: {app}
        {health.meta.deviceLabel ? ` · ${health.meta.deviceLabel}` : ''}
      </Text>
    </Stack>
  );
}

/** Every phone check with its reason (the old Agent Health row's expanded part). */
export function HealthChecksList({ health }: { health: AgentHealthRow }) {
  const { t } = useT();
  return (
    <Stack gap={6}>
      {health.checks.map((check) => (
        <Group key={check.id} gap="sm" wrap="nowrap" align="flex-start">
          <StatusIcon status={check.status} />
          <div>
            <Text size="sm" fw={600}>
              {CHECK_LABELS[check.id] || check.id}
            </Text>
            {check.reason ? (
              <Text size="xs" c="dimmed">
                {check.reason}
              </Text>
            ) : (
              <Text size="xs" c="primary">
                {t('app.ok')}
              </Text>
            )}
          </div>
        </Group>
      ))}
    </Stack>
  );
}
