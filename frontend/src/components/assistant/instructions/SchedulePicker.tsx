'use client';

import { Chip, Group, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import { useT } from '@/i18n/app';
import type { DirectiveSchedule } from '@/services/assistant.service';

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

/** Short weekday names in the member's locale (Mon…Sun), ISO order. */
function weekdayLabel(iso: number, locale: string) {
  // 2024-01-01 is a Monday.
  return new Date(Date.UTC(2024, 0, iso)).toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' });
}

export type ScheduleValue = { schedule: DirectiveSchedule; scheduleTime: string; scheduleDays: number[] };

/** When: once · every day (time + weekdays) · until done (addendum A7). */
export function SchedulePicker({ value, onChange }: { value: ScheduleValue; onChange: (next: ScheduleValue) => void }) {
  const { t, locale } = useT();
  const set = (patch: Partial<ScheduleValue>) => onChange({ ...value, ...patch });
  return (
    <Stack gap={6}>
      <Text size="sm" fw={600}>
        {t('webAgent.instructions.when')}
      </Text>
      <SegmentedControl
        size="xs"
        w="fit-content"
        value={value.schedule}
        onChange={(v) => set({ schedule: v as DirectiveSchedule })}
        data={[
          { value: 'once', label: t('webAgent.instructions.schedule.once') },
          { value: 'daily', label: t('webAgent.instructions.schedule.daily') },
          { value: 'until_done', label: t('webAgent.instructions.schedule.until_done') },
        ]}
      />
      {value.schedule === 'daily' ? (
        <Group gap="md" align="flex-end" wrap="wrap">
          <TextInput
            type="time"
            size="xs"
            w={130}
            label={t('webAgent.instructions.schedule.time')}
            value={value.scheduleTime}
            onChange={(e) => set({ scheduleTime: e.currentTarget.value })}
          />
          <Stack gap={4}>
            <Text size="xs" fw={600}>
              {t('webAgent.instructions.days.label')}
            </Text>
            <Chip.Group
              multiple
              value={value.scheduleDays.map(String)}
              onChange={(v) => set({ scheduleDays: v.map(Number).sort((a, b) => a - b) })}
            >
              <Group gap={4}>
                {WEEKDAYS.map((d) => (
                  <Chip key={d} value={String(d)} size="xs" variant="light">
                    {weekdayLabel(d, locale)}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
          </Stack>
        </Group>
      ) : null}
    </Stack>
  );
}
