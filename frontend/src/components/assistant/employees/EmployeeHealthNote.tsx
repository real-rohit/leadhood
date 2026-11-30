'use client';

import Link from 'next/link';
import { Button, Group, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconAlertTriangle } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { agoLabel } from '@/components/assistant/brain/brainFormat';
import { AiEmployeesService, EMPLOYEE_KEYS, type AiEmployee } from '@/services/ai-employees.service';
import { AiEmployeesV2Service, V2_KEYS } from '@/services/ai-employees-v2.service';
import type { EmployeeHealth, HealthFix } from './employeeHealth';

export const AI_EMPLOYEES_HREF = '/dashboard/settings/organization/ai-employees';

const REASON: Record<EmployeeHealth['kind'], AppKey> = {
  paused: 'webEmployees.health.paused',
  stopped: 'webEmployees.health.stopped',
  waiting: 'webEmployees.health.waiting',
  budget: 'webEmployees.health.budget',
  credits: 'webEmployees.health.credits',
  failed: 'webEmployees.health.failed',
  capped: 'webEmployees.health.capped',
  idle: 'webEmployees.health.idle',
};
const FIX: Record<HealthFix, AppKey> = {
  resume: 'webEmployees.health.fix.resume',
  resume_all: 'webEmployees.health.fix.resume',
  approve: 'webEmployees.health.fix.approve',
  budget: 'webEmployees.health.fix.budget',
  open_runs: 'webEmployees.health.fix.openRuns',
  run_now: 'webEmployees.health.fix.runNow',
};

/** The one line that says why it is not working (also the dock tooltip text). */
export function useHealthLine(health: EmployeeHealth | null): string | null {
  const { t, locale } = useT();
  if (!health) return null;
  return t(REASON[health.kind], { n: health.holds ?? 0, when: health.at ? agoLabel(health.at, locale, t) : t('webEmployees.health.never'), error: health.error || '-' });
}

/**
 * "Not working: <why>" with its one-click fix. Resume / Resume after Stop all run here; the other
 * fixes call back into the screen (open Approvals, the budget form, the runs) or, without a
 * callback, open Settings → AI Employees.
 */
export function EmployeeHealthNote({
  employee,
  health,
  onFix,
  compact = false,
}: {
  employee: AiEmployee;
  health: EmployeeHealth | null;
  onFix?: Partial<Record<Exclude<HealthFix, 'resume' | 'resume_all'>, () => void>>;
  compact?: boolean;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const line = useHealthLine(health);
  const resume = useMutation({
    mutationFn: async (): Promise<void> => {
      if (health?.fix === 'resume_all') await AiEmployeesV2Service.resumeAll(employee.id);
      else await AiEmployeesService.resume(employee.id);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.list });
      void qc.invalidateQueries({ queryKey: V2_KEYS.summaries });
      notifications.show({ color: 'success', message: t('webEmployees.health.resumed', { name: employee.name }) });
    },
    onError: (err) => notifications.show({ color: 'danger', message: t('webEmployees.failed', { reason: err instanceof Error ? err.message : String(err) }) }),
  });
  if (!health || !line) return null;
  const fix = health.fix;
  const local = fix === 'resume' || fix === 'resume_all';
  const cb = local ? undefined : onFix?.[fix];
  const label = t(FIX[fix]);
  return (
    <Group gap={8} wrap="nowrap" align="center" className={`vq-emp-health${compact ? ' is-compact' : ''}`} data-health={health.kind} data-testid={`employee-health-${employee.id}`}>
      <IconAlertTriangle size={16} color="var(--mantine-color-warning-text)" style={{ flex: 'none' }} aria-hidden />
      <Text size="sm" c="var(--mantine-color-warning-text)" style={{ flex: 1, minWidth: 0 }} lineClamp={2} title={line}>
        <Text span fw={600} inherit>
          {t('webEmployees.health.notWorking')}
        </Text>{' '}
        {line}
      </Text>
      {local ? (
        <Button size="compact-xs" variant="light" color="warning" loading={resume.isPending} onClick={() => resume.mutate()}>
          {label}
        </Button>
      ) : cb ? (
        <Button size="compact-xs" variant="light" color="warning" onClick={cb}>
          {label}
        </Button>
      ) : (
        <Button size="compact-xs" variant="light" color="warning" component={Link} href={AI_EMPLOYEES_HREF}>
          {label}
        </Button>
      )}
    </Group>
  );
}
