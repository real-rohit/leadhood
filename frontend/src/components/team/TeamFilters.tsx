'use client';

/** Agent + day range bar shared by the Team app's People and Calls tabs. */
import { Button, Group, SegmentedControl, Select } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { IconCalendar } from '@tabler/icons-react';
import '@mantine/dates/styles.css';
import { useT, type AppKey } from '@/i18n/app';
import { QUICK_RANGES, activeQuickRange, pickerDay, quickRange, type QuickRange, type TeamFilterState } from './teamRange';

const QUICK_LABEL: Record<QuickRange, AppKey> = {
  today: 'app.today',
  yesterday: 'app.yesterday',
  '7d': 'webSales.callReport.days7',
  '30d': 'webSales.callReport.days30',
};

/**
 * The day range on one line for a desktop window's title bar: quick ranges + one range picker,
 * no labels (WindowTools). The agent pick stays in the window body.
 */
export function TeamRangeCompact({
  value,
  onChange,
}: {
  value: TeamFilterState;
  onChange: (next: TeamFilterState) => void;
}) {
  const { t } = useT();
  const active = activeQuickRange(value.from, value.to);
  return (
    <Group gap={6} wrap="nowrap" data-testid="team-range-compact">
      <SegmentedControl
        size="xs"
        value={active ?? ''}
        onChange={(r) => onChange({ ...value, ...quickRange(r as QuickRange) })}
        data={QUICK_RANGES.map((r) => ({ value: r, label: t(QUICK_LABEL[r]) }))}
        aria-label={t('webSales.callReport.from')}
      />
      <DatePickerInput
        type="range"
        size="xs"
        leftSection={<IconCalendar size={14} />}
        value={[value.from, value.to]}
        onChange={(v) => {
          const [a, b] = v as [Date | string | null, Date | string | null];
          if (a && b) onChange({ ...value, from: pickerDay(new Date(a)), to: pickerDay(new Date(b)) });
        }}
        allowSingleDateInRange
        maxDate={new Date()}
        clearable={false}
        valueFormat="D MMM"
        w={170}
        aria-label={`${t('webSales.callReport.from')} – ${t('webSales.callReport.to')}`}
      />
    </Group>
  );
}

export function TeamFilters({
  value,
  onChange,
  agents,
  hideAgent = false,
}: {
  value: TeamFilterState;
  onChange: (next: TeamFilterState) => void;
  agents: Array<{ value: string; label: string }>;
  hideAgent?: boolean;
}) {
  const { t } = useT();
  const active = activeQuickRange(value.from, value.to);
  const today = new Date();
  return (
    <Group align="flex-end" gap="sm" wrap="wrap" data-testid="team-filters">
      {!hideAgent && (
        <Select
          label={t('webSales.callReport.agent')}
          placeholder={t('webSales.callReport.allAgents')}
          data={agents}
          value={value.agentId}
          onChange={(v) => onChange({ ...value, agentId: v })}
          clearable
          searchable
          w={220}
          aria-label={t('webSales.callReport.agent')}
        />
      )}
      <Button.Group>
        {QUICK_RANGES.map((r) => (
          <Button
            key={r}
            variant={active === r ? 'filled' : 'default'}
            onClick={() => onChange({ ...value, ...quickRange(r) })}
          >
            {t(QUICK_LABEL[r])}
          </Button>
        ))}
      </Button.Group>
      <DatePickerInput
        label={t('webSales.callReport.from')}
        leftSection={<IconCalendar size={16} />}
        value={value.from}
        onChange={(v) => v && onChange({ ...value, from: pickerDay(new Date(v)) })}
        maxDate={value.to || today}
        clearable={false}
        w={160}
      />
      <DatePickerInput
        label={t('webSales.callReport.to')}
        leftSection={<IconCalendar size={16} />}
        value={value.to}
        onChange={(v) => v && onChange({ ...value, to: pickerDay(new Date(v)) })}
        minDate={value.from}
        maxDate={today}
        clearable={false}
        w={160}
      />
    </Group>
  );
}
