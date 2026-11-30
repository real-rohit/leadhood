'use client';

import { Card, Group, NumberInput, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { IconShieldCheck } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

type SendSafety = {
  deafWatchdog: boolean;
  burstGuard: boolean;
  perChatPerMinute: number;
  perNumberPerMinute: number;
  sameTextPer10Min: number;
};
type SendSafetyView = {
  settings: SendSafety;
  defaults: SendSafety;
  limits: Record<'perChatPerMinute' | 'perNumberPerMinute' | 'sameTextPer10Min', { min: number; max: number }>;
};

/**
 * WhatsApp Web (Evolution) send safety: the deaf-number watchdog and the send burst guard.
 * Social Media → WhatsApp. MCP: get_whatsapp_send_safety / update_whatsapp_send_safety.
 */
export function WhatsAppSendSafetyCard() {
  const { t } = useT();
  const organizationId = useAuthStore((s) => s.userProfile?.organizationId);
  const queryClient = useQueryClient();
  const key = ['whatsapp-send-safety', organizationId];

  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api.get<SendSafetyView>(`/organizations/${organizationId}/whatsapp-instances/send-safety`),
    enabled: Boolean(organizationId),
  });

  const save = useMutation({
    mutationFn: (patch: Partial<SendSafety>) =>
      api.patch<SendSafetyView>(`/organizations/${organizationId}/whatsapp-instances/send-safety`, patch),
    onSuccess: (res) => {
      queryClient.setQueryData(key, res);
      notifications.show({ title: t('app.saved'), message: t('webMore.whatsappSafety.saved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error?.response?.data?.message || t('webMore.whatsappSafety.failed'),
        color: 'danger',
      });
    },
  });

  if (!data) return null;
  const s = data.settings;
  const limitInput = (field: keyof SendSafetyView['limits'], label: string) => (
    <NumberInput
      key={`${field}-${s[field]}`}
      label={label}
      defaultValue={s[field]}
      min={data.limits[field].min}
      max={data.limits[field].max}
      disabled={!s.burstGuard || save.isPending}
      onBlur={(e) => {
        const v = Number(e.currentTarget.value);
        if (Number.isFinite(v) && v !== s[field]) save.mutate({ [field]: v });
      }}
    />
  );

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group gap="xs">
          <IconShieldCheck size={18} />
          <Title order={5}>{t('webMore.whatsappSafety.title')}</Title>
        </Group>
        <Text size="sm" c="dimmed">{t('webMore.whatsappSafety.intro')}</Text>
        <Switch
          checked={s.deafWatchdog}
          disabled={save.isPending}
          label={t('webMore.whatsappSafety.deafWatchdog')}
          description={t('webMore.whatsappSafety.deafWatchdogDesc')}
          onChange={(e) => save.mutate({ deafWatchdog: e.currentTarget.checked })}
        />
        <Switch
          checked={s.burstGuard}
          disabled={save.isPending}
          label={t('webMore.whatsappSafety.burstGuard')}
          description={t('webMore.whatsappSafety.burstGuardDesc')}
          onChange={(e) => save.mutate({ burstGuard: e.currentTarget.checked })}
        />
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          {limitInput('perChatPerMinute', t('webMore.whatsappSafety.perChat'))}
          {limitInput('perNumberPerMinute', t('webMore.whatsappSafety.perNumber'))}
          {limitInput('sameTextPer10Min', t('webMore.whatsappSafety.sameText'))}
        </SimpleGrid>
      </Stack>
    </Card>
  );
}
