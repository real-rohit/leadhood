'use client';

import {
  Button,
  NumberInput,
  Stack,
  Text,
  Title,
  Card,
  Group,
  Select,
  MultiSelect,
  TextInput,
  Switch,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { useState, useEffect } from 'react';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { timeZoneSelectData } from '@/utils/timezones';
import { useAuthStore } from '@/store/auth.store';
import { reportingTimeZone } from '@/utils/reporting-timezone';
import { useT } from '@/i18n/app';

type EscalationSlaSettings = {
  noAgentReplyMinutes: number;
  criticalCustomerMessages: number;
  resumeReminderHours: number;
  urgentReminderMinutes: number;
  staleReminderHours: number;
};

const DEFAULTS: EscalationSlaSettings = {
  noAgentReplyMinutes: 120,
  criticalCustomerMessages: 3,
  resumeReminderHours: 24,
  urgentReminderMinutes: 30,
  staleReminderHours: 48,
};

type BusinessHours = {
  timezone: string;
  start: string;
  end: string;
  days: number[];
};

const DEFAULT_HOURS: BusinessHours = {
  // Not configured yet → the org's timezone.
  timezone: reportingTimeZone(),
  start: '09:00',
  end: '18:00',
  days: [1, 2, 3, 4, 5],
};

const TIMEZONES = timeZoneSelectData();

export default function EscalationSlaSettingsPage() {
  const queryClient = useQueryClient();
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const [form, setForm] = useState<EscalationSlaSettings>(DEFAULTS);
  const [businessHours, setBusinessHours] = useState<BusinessHours>(DEFAULT_HOURS);
  const [agentWhatsAppEnabled, setAgentWhatsAppEnabled] = useState(true);

  const { data, isLoading } = useQuery({
    queryKey: ['organization-settings'],
    queryFn: () => api.get<Record<string, unknown>>('/organizations/settings'),
  });

  useEffect(() => {
    if (!data) return;
    const saved = (data.escalationSla || {}) as Partial<EscalationSlaSettings>;
    setForm({
      noAgentReplyMinutes:
        saved.noAgentReplyMinutes ?? DEFAULTS.noAgentReplyMinutes,
      criticalCustomerMessages:
        saved.criticalCustomerMessages ?? DEFAULTS.criticalCustomerMessages,
      resumeReminderHours:
        saved.resumeReminderHours ?? DEFAULTS.resumeReminderHours,
      urgentReminderMinutes:
        saved.urgentReminderMinutes ?? DEFAULTS.urgentReminderMinutes,
      staleReminderHours:
        saved.staleReminderHours ?? DEFAULTS.staleReminderHours,
    });
  }, [data?.escalationSla]);

  useEffect(() => {
    if (!data) return;
    const savedHours = (data.businessHours || {}) as Partial<BusinessHours>;
    setBusinessHours({
      // The org timezone (onboarding) is the source of truth; business hours follow it.
      timezone: (data.timezone as string | undefined) ?? savedHours.timezone ?? DEFAULT_HOURS.timezone,
      start: savedHours.start ?? DEFAULT_HOURS.start,
      end: savedHours.end ?? DEFAULT_HOURS.end,
      days: savedHours.days ?? DEFAULT_HOURS.days,
    });
  }, [data?.businessHours, data?.timezone]);

  useEffect(() => {
    if (!data) return;
    const notifyDefaults = (data.notificationDefaults || {}) as {
      agentWhatsAppEnabled?: boolean;
    };
    setAgentWhatsAppEnabled(notifyDefaults.agentWhatsAppEnabled !== false);
  }, [data?.notificationDefaults]);

  const saveMutation = useMutation({
    mutationFn: () =>
      api.patch('/organizations/settings', {
        escalationSla: form,
        businessHours,
        timezone: businessHours.timezone,
        notificationDefaults: {
          ...((data?.notificationDefaults as Record<string, unknown>) || {}),
          agentWhatsAppEnabled,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['organization-settings'] });
      // Profile carries the org timezone used by reports.
      void useAuthStore.getState().refreshProfile();
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.escalations.savedBody'),
        color: 'primary',
      });
    },
    onError: () => {
      notifications.show({
        title: t('app.notSaved'),
        message: t('app.tryAgain'),
        color: 'danger',
      });
    },
  });

  const toggleAgentWhatsAppMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      api.patch('/organizations/settings', {
        notificationDefaults: {
          ...((data?.notificationDefaults as Record<string, unknown>) || {}),
          agentWhatsAppEnabled: enabled,
        },
      }),
    onSuccess: (_res, enabled) => {
      queryClient.setQueryData(
        ['organization-settings'],
        (old: Record<string, unknown> | undefined) => ({
          ...(old || {}),
          notificationDefaults: {
            ...((old?.notificationDefaults as Record<string, unknown>) || {}),
            agentWhatsAppEnabled: enabled,
          },
        }),
      );
      notifications.show({
        title: enabled ? t('webSettings.escalations.pingsOn') : t('webSettings.escalations.pingsOff'),
        message: enabled
          ? t('webSettings.escalations.pingsOnBody')
          : t('webSettings.escalations.pingsOffBody'),
        color: 'primary',
      });
    },
    onError: () => {
      setAgentWhatsAppEnabled((prev) => !prev);
      notifications.show({
        title: t('webSettings.escalations.updateFailed'),
        message: t('app.tryAgain'),
        color: 'danger',
      });
    },
  });

  if (!hasPermission(Permission.MANAGE_SETTINGS)) {
    return <Text>{t('app.noPermission')}</Text>;
  }

  const setField = (key: keyof EscalationSlaSettings, value: number | string) => {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num) || num < 1) return;
    setForm((prev) => ({ ...prev, [key]: num }));
  };

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>{t('webSettings.escalations.title')}</Title>
        <Text c="dimmed" size="sm" mt={4}>
          {t('webSettings.escalations.subtitle')}
        </Text>
      </div>

      <Card withBorder padding="lg" radius="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div>
            <Text fw={600}>{t('webSettings.escalations.agentWa')}</Text>
            <Text c="dimmed" size="sm" mt={4}>
              {t('webSettings.escalations.agentWaHelp')}
            </Text>
          </div>
          <Switch
            checked={agentWhatsAppEnabled}
            onChange={(event) => {
              const enabled = event.currentTarget.checked;
              setAgentWhatsAppEnabled(enabled);
              toggleAgentWhatsAppMutation.mutate(enabled);
            }}
            label={agentWhatsAppEnabled ? t('webSettings.escalations.on') : t('webSettings.escalations.off')}
            disabled={isLoading || toggleAgentWhatsAppMutation.isPending}
            mt={4}
          />
        </Group>
      </Card>

      <Card withBorder padding="lg" radius="md">
        <Text fw={600} mb="md">
          {t('webSettings.escalations.monitorFlags')}
        </Text>
        <Stack gap="md">
          <NumberInput
            label={t('webSettings.escalations.noReply')}
            description={t('webSettings.escalations.noReplyHelp')}
            value={form.noAgentReplyMinutes}
            onChange={(v) => setField('noAgentReplyMinutes', v)}
            min={15}
            max={10080}
            disabled={isLoading}
          />
          <NumberInput
            label={t('webSettings.escalations.critical')}
            description={t('webSettings.escalations.criticalHelp')}
            value={form.criticalCustomerMessages}
            onChange={(v) => setField('criticalCustomerMessages', v)}
            min={1}
            max={20}
            disabled={isLoading}
          />
          <NumberInput
            label={t('webSettings.escalations.resume')}
            description={t('webSettings.escalations.resumeHelp')}
            value={form.resumeReminderHours}
            onChange={(v) => setField('resumeReminderHours', v)}
            min={1}
            max={168}
            disabled={isLoading}
          />
        </Stack>
      </Card>

      <Card withBorder padding="lg" radius="md">
        <Text fw={600} mb="md">
          {t('webSettings.escalations.agentReminders')}
        </Text>
        <Stack gap="md">
          <NumberInput
            label={t('webSettings.escalations.urgent')}
            description={t('webSettings.escalations.urgentHelp')}
            value={form.urgentReminderMinutes}
            onChange={(v) => setField('urgentReminderMinutes', v)}
            min={5}
            max={240}
            disabled={isLoading}
          />
          <NumberInput
            label={t('webSettings.escalations.stale')}
            description={t('webSettings.escalations.staleHelp')}
            value={form.staleReminderHours}
            onChange={(v) => setField('staleReminderHours', v)}
            min={1}
            max={168}
            disabled={isLoading}
          />
        </Stack>
      </Card>

      <Card withBorder padding="lg" radius="md">
        <Text fw={600} mb="xs">
          {t('webSettings.escalations.hours')}
        </Text>
        <Text c="dimmed" size="xs" mb="md">
          {t('webSettings.escalations.hoursHelp')}
        </Text>
        <Stack gap="md">
          <Select
            label={t('webSettings.escalations.orgTz')}
            description={t('webSettings.escalations.orgTzHelp')}
            placeholder={t('webSettings.escalations.orgTzPh')}
            data={TIMEZONES}
            value={businessHours.timezone}
            onChange={(val) => setBusinessHours((prev) => ({ ...prev, timezone: val || prev.timezone }))}
            disabled={isLoading}
            searchable
          />
          <Group grow>
            <TextInput
              type="time"
              label={t('webSettings.escalations.start')}
              value={businessHours.start}
              onChange={(e) => setBusinessHours((prev) => ({ ...prev, start: e.target.value }))}
              disabled={isLoading}
            />
            <TextInput
              type="time"
              label={t('webSettings.escalations.end')}
              value={businessHours.end}
              onChange={(e) => setBusinessHours((prev) => ({ ...prev, end: e.target.value }))}
              disabled={isLoading}
            />
          </Group>
          <MultiSelect
            label={t('webSettings.escalations.days')}
            placeholder={t('webSettings.escalations.daysPh')}
            data={[
              { value: '0', label: t('webSettings.escalations.day0') },
              { value: '1', label: t('webSettings.escalations.day1') },
              { value: '2', label: t('webSettings.escalations.day2') },
              { value: '3', label: t('webSettings.escalations.day3') },
              { value: '4', label: t('webSettings.escalations.day4') },
              { value: '5', label: t('webSettings.escalations.day5') },
              { value: '6', label: t('webSettings.escalations.day6') },
            ]}
            value={businessHours.days.map(String)}
            onChange={(vals) => setBusinessHours((prev) => ({ ...prev, days: vals.map(Number) }))}
            disabled={isLoading}
          />
        </Stack>
      </Card>

      <Group>
        <Button
          onClick={() => saveMutation.mutate()}
          loading={saveMutation.isPending}
        >
          {t('webSettings.escalations.save')}
        </Button>
        <Button
          variant="subtle"
          onClick={() => {
            setForm(DEFAULTS);
            setBusinessHours(DEFAULT_HOURS);
          }}
          disabled={saveMutation.isPending}
        >
          {t('webSettings.productSharing.resetDefaults')}
        </Button>
      </Group>
    </Stack>
  );
}
