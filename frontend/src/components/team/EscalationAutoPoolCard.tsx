'use client';
import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  MultiSelect,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { timeZoneSelectData } from '@/utils/timezones';
import { useT, type AppKey } from '@/i18n/app';

type Role = 'owner' | 'admin' | 'manager' | 'agent';

interface AutoPoolSettings {
  enabled: boolean;
  eligibleRoles: Role[];
  excludedUserIds: string[];
  dayStartTime: string;
  timezone: string;
  /** Max open unworked silent leads per agent; 0 = no limit. */
  unworkedLeadLimit: number;
}

interface TodayPool {
  manual: string[];
  auto: string[];
  dayStart: string | null;
  settings: AutoPoolSettings;
  /** Unworked silent leads waiting for a free agent. */
  queued?: number;
  /** Open unworked silent leads per agent. */
  openByAgent?: Record<string, number>;
}

interface Member {
  id: string;
  name: string;
  role: string;
  isDefaultEscalationAgent?: boolean;
}

const ROLE_OPTIONS: Role[] = ['agent', 'manager', 'admin', 'owner'];
const ROLE_KEYS = ['owner', 'admin', 'manager', 'agent'];

/**
 * Auto escalation pool (§10bl): members of the chosen roles join the escalation pool for the day on
 * their first logged call, on top of the manual pool.
 */
export function EscalationAutoPoolCard({ members }: { members: Member[] }) {
  const queryClient = useQueryClient();
  const { t } = useT();
  const roleText = (role: string) =>
    ROLE_KEYS.includes(role) ? t(`webSettings.role.${role}` as AppKey) : role;
  const roleOptions = ROLE_OPTIONS.map((value) => ({ value, label: roleText(value) }));
  const { data: today } = useQuery({
    queryKey: ['escalation-pool-today'],
    queryFn: () => api.get<TodayPool>('/organizations/escalation-pool/today'),
    refetchInterval: 60_000,
  });

  const [form, setForm] = useState<AutoPoolSettings | null>(null);

  useEffect(() => {
    if (!today?.settings || form) return;
    // Backend fills the org timezone when this was never configured.
    setForm(today.settings);
  }, [today, form]);

  const save = useMutation({
    mutationFn: (value: AutoPoolSettings) =>
      api.patch('/organizations/settings', { escalationAutoPool: value }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['escalation-pool-today'] });
      queryClient.invalidateQueries({ queryKey: ['organization-settings'] });
      notifications.show({ title: t('app.saved'), message: t('webSettings.autoPool.saved'), color: 'success' });
    },
    onError: () =>
      notifications.show({ title: t('app.notSaved'), message: t('webSettings.autoPool.saveFailed'), color: 'danger' }),
  });

  const nameOf = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);
  const excludeOptions = useMemo(
    () =>
      members
        .filter((m) => !m.isDefaultEscalationAgent)
        .map((m) => ({
          value: m.id,
          label: `${m.name} (${ROLE_KEYS.includes(m.role) ? t(`webSettings.role.${m.role}` as AppKey) : m.role})`,
        })),
    [members, t],
  );
  const zones = useMemo(() => timeZoneSelectData(form?.timezone), [form?.timezone]);

  if (!form) return null;
  const set = (patch: Partial<AutoPoolSettings>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const off = !form.enabled;

  return (
    <Card withBorder padding="md" radius="md">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div>
            <Text fw={600} size="sm">{t('webSettings.autoPool.title')}</Text>
            <Text size="xs" c="dimmed">
              {t('webSettings.autoPool.help')}
            </Text>
          </div>
          <Switch checked={form.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
        </Group>

        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <MultiSelect
            label={t('webSettings.autoPool.roles')}
            data={roleOptions}
            value={form.eligibleRoles}
            onChange={(v) => set({ eligibleRoles: v as Role[] })}
            disabled={off}
            error={form.enabled && form.eligibleRoles.length === 0 ? t('webSettings.autoPool.pickRole') : undefined}
          />
          <MultiSelect
            label={t('webSettings.autoPool.never')}
            description={t('webSettings.autoPool.neverHelp')}
            data={excludeOptions}
            value={form.excludedUserIds}
            onChange={(v) => set({ excludedUserIds: v })}
            searchable
            clearable
            disabled={off}
          />
          <TextInput
            type="time"
            label={t('webSettings.autoPool.dayStart')}
            value={form.dayStartTime}
            onChange={(e) => set({ dayStartTime: e.currentTarget.value || '00:00' })}
            disabled={off}
          />
          <Select
            label={t('webSettings.onboarding.timezone')}
            data={zones}
            value={form.timezone}
            onChange={(v) => set({ timezone: v || 'UTC' })}
            searchable
            allowDeselect={false}
            disabled={off}
          />
        </SimpleGrid>

        <NumberInput
          label={t('webSettings.autoPool.limit')}
          description={t('webSettings.autoPool.limitHelp')}
          value={form.unworkedLeadLimit}
          onChange={(v) => set({ unworkedLeadLimit: typeof v === 'number' ? v : 0 })}
          min={0}
          max={100}
          w={{ base: '100%', sm: 420 }}
        />

        {today && (
          <Stack gap={4}>
            <Text size="xs" c="dimmed">
              {t('webSettings.autoPool.inPool', { n: today.manual.length + today.auto.length })}
            </Text>
            <Group gap={6}>
              {today.manual.map((id) => (
                <Badge key={id} variant="light">
                  {nameOf.get(id) || t('app.unknown')} · {t('webSettings.autoPool.nOpen', { n: today.openByAgent?.[id] ?? 0 })}
                </Badge>
              ))}
              {today.auto.map((id) => (
                <Badge key={id} variant="light" color="primary">
                  {nameOf.get(id) || t('app.unknown')} · {t('webSettings.autoPool.calledToday')} ·{' '}
                  {t('webSettings.autoPool.nOpen', { n: today.openByAgent?.[id] ?? 0 })}
                </Badge>
              ))}
              {today.manual.length + today.auto.length === 0 && (
                <Text size="xs" c="warning">{t('webSettings.autoPool.nobody')}</Text>
              )}
            </Group>
            <Text size="xs" c={today.queued ? 'warning' : 'dimmed'}>
              {t('webSettings.autoPool.queued', { n: today.queued ?? 0 })}
            </Text>
          </Stack>
        )}

        <Group justify="flex-end">
          <Button
            size="xs"
            onClick={() => save.mutate(form)}
            loading={save.isPending}
            disabled={form.enabled && form.eligibleRoles.length === 0}
          >
            {t('app.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
