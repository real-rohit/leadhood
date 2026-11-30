'use client';

import React from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import type { QueryClient } from '@tanstack/react-query';
import { useTe } from '@/i18n/task-engine';
import type { PlanDayCount, PlanOverLimit } from '@/services/task-engine.service';
import { planDayLabel } from '../PlanClaim';

export const PLANNING_LISTS_KEY = ['task-engine-planning-lists'] as const;
export const planningListKey = (stepId: string) => ['task-engine-planning', stepId] as const;
export const PLANNING_CALENDAR_KEY = ['task-engine-planning-calendar'] as const;

/** "YYYY-MM-DD" + n days (calendar days, no time-zone shift). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/** Today on this device as "YYYY-MM-DD". */
export function localToday(): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** The Monday of the week holding `day`. */
export function weekStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

/** Refresh every planning screen after a change. */
export function refreshPlanning(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: PLANNING_LISTS_KEY });
  void queryClient.invalidateQueries({ queryKey: ['task-engine-planning'] });
  void queryClient.invalidateQueries({ queryKey: PLANNING_CALENDAR_KEY });
  void queryClient.invalidateQueries({ queryKey: ['task-engine-my-work'] });
}

/** "Over the daily limit — plan anyway?" */
export function OverLimitModal({
  ask,
  loading,
  onCancel,
  onConfirm,
}: {
  ask: PlanOverLimit | null;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t, locale } = useTe();
  return (
    <Modal opened={!!ask} onClose={onCancel} title={t('plan.overLimitTitle')} centered>
      {ask && (
        <Stack>
          <Text size="sm">
            {t('plan.overLimitText', {
              step: ask.stepName,
              date: planDayLabel(locale, ask.date),
              already: ask.already,
              limit: ask.limit,
              adding: ask.adding,
            })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
            <Button color="warning" loading={loading} onClick={onConfirm}>
              {t('plan.overLimitYes')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

/** Auto-plan preview: items per (step and) day, then "Yes, plan". */
export function SpreadPreviewModal({
  preview,
  loading,
  onCancel,
  onConfirm,
}: {
  preview: PlanDayCount[] | null;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t, locale } = useTe();
  return (
    <Modal opened={!!preview} onClose={onCancel} title={t('plan.previewTitle')} centered>
      {preview && (
        <Stack gap="xs">
          {preview.map((p) => (
            <Group key={`${p.stepName ?? ''}|${p.date}`} justify="space-between">
              <Text size="sm">
                {[p.stepName, planDayLabel(locale, p.date)].filter(Boolean).join(' · ')}
              </Text>
              <Text size="sm" fw={700}>
                {p.count}
              </Text>
            </Group>
          ))}
          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
            <Button loading={loading} onClick={onConfirm}>
              {t('plan.previewYes')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
