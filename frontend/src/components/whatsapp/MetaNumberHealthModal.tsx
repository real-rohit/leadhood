'use client';

import { Alert, Badge, Button, Group, Loader, Modal, SimpleGrid, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCircleCheck, IconRefresh } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppT } from '@/i18n/app';

export type MetaNumberHealth = {
  qualityRating: string | null;
  messagingLimitTier: string | null;
  nameStatus: string | null;
  verifiedName: string | null;
  numberStatus: string | null;
  canSendMessage: string | null;
  accountReviewStatus: string | null;
  businessVerificationStatus: string | null;
  events?: { type: string; at: string; detail: string }[];
};

type HealthView = {
  instanceId: string;
  health: MetaNumberHealth | null;
  messagingLimit: string | null;
  problems: { key: string; message: string }[];
  checkedAt: string | null;
  webhookFieldsMissing?: string[];
};

export function qualityColor(rating?: string | null): string {
  if (rating === 'GREEN') return 'success';
  if (rating === 'YELLOW') return 'caution';
  if (rating === 'RED') return 'danger';
  return 'neutral';
}

export function qualityLabel(t: AppT, rating?: string | null): string {
  if (rating === 'GREEN') return t('webWaCloud.health.qGreen');
  if (rating === 'YELLOW') return t('webWaCloud.health.qYellow');
  if (rating === 'RED') return t('webWaCloud.health.qRed');
  return t('webWaCloud.health.qUnknown');
}

/** "TIER_1K" → "1,000". Meta's own tier names stay for ones we do not know. */
export function limitLabel(tier?: string | null): string | null {
  if (!tier) return null;
  const map: Record<string, string> = {
    TIER_50: '50',
    TIER_250: '250',
    TIER_1K: '1,000',
    TIER_2K: '2,000',
    TIER_10K: '10,000',
    TIER_100K: '100,000',
    TIER_UNLIMITED: '∞',
  };
  return map[tier] || tier;
}

function nameStatusLabel(t: AppT, status?: string | null): string {
  if (!status) return t('webWaCloud.health.unknown');
  const map: Record<string, string> = {
    APPROVED: t('webWaCloud.health.nameApproved'),
    PENDING_REVIEW: t('webWaCloud.health.namePending'),
    DECLINED: t('webWaCloud.health.nameDeclined'),
    EXPIRED: t('webWaCloud.health.nameExpired'),
    AVAILABLE_WITHOUT_REVIEW: t('webWaCloud.health.nameNoReview'),
  };
  return map[status] || status;
}

function sendLabel(t: AppT, value?: string | null): string {
  if (value === 'AVAILABLE') return t('webWaCloud.health.sendAvailable');
  if (value === 'LIMITED') return t('webWaCloud.health.sendLimited');
  if (value === 'BLOCKED') return t('webWaCloud.health.sendBlocked');
  return t('webWaCloud.health.unknown');
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
        {label}
      </Text>
      <Text size="sm" component="div">
        {children}
      </Text>
    </Stack>
  );
}

/** Quality rating, messaging limit, display name and account state of one WhatsApp Cloud API number. */
export function MetaNumberHealthModal({
  instance,
  canManage,
  onClose,
}: {
  instance: { id: string; name: string } | null;
  canManage: boolean;
  onClose: () => void;
}) {
  const { t } = useT();
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const queryClient = useQueryClient();
  const queryKey = ['whatsapp-number-health', instance?.id];

  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: () => api.get<HealthView>(`/organizations/${orgId}/whatsapp-instances/${instance!.id}/health`),
    enabled: !!instance && !!orgId,
  });

  const refresh = useMutation({
    mutationFn: () =>
      api.post<HealthView>(`/organizations/${orgId}/whatsapp-instances/${instance!.id}/health/refresh`, {}),
    onSuccess: (view) => {
      queryClient.setQueryData(queryKey, view);
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      notifications.show({ title: t('webWaCloud.health.refreshed'), message: '', color: 'success' });
    },
    onError: (err: any) =>
      notifications.show({ title: t('webWaCloud.health.refreshFailed'), message: err?.message, color: 'danger' }),
  });

  const health = data?.health;
  const unknown = t('webWaCloud.health.unknown');
  const missing = data?.webhookFieldsMissing || [];

  return (
    <Modal
      opened={!!instance}
      onClose={onClose}
      title={<Text fw={600}>{t('webWaCloud.health.title', { name: instance?.name || '' })}</Text>}
      size="lg"
      centered
    >
      {isLoading ? (
        <Group justify="center" py="lg">
          <Loader size="sm" />
        </Group>
      ) : error ? (
        <Text c="danger" size="sm">
          {(error as Error).message}
        </Text>
      ) : (
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webWaCloud.health.intro')}
          </Text>

          {data?.problems?.length ? (
            <Alert color="danger" variant="light" icon={<IconAlertTriangle size={16} />} title={t('webWaCloud.health.problems')}>
              <Stack gap={4}>
                {data.problems.map((p) => (
                  <Text size="sm" key={p.key}>
                    {p.message}
                  </Text>
                ))}
              </Stack>
            </Alert>
          ) : (
            <Alert color="success" variant="light" icon={<IconCircleCheck size={16} />}>
              {t('webWaCloud.health.allGood')}
            </Alert>
          )}

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Field label={t('webWaCloud.health.quality')}>
              <Badge color={qualityColor(health?.qualityRating)} variant="light">
                {qualityLabel(t, health?.qualityRating)}
              </Badge>
            </Field>
            <Field label={t('webWaCloud.health.limit')}>{data?.messagingLimit || unknown}</Field>
            <Field label={t('webWaCloud.health.displayName')}>{health?.verifiedName || unknown}</Field>
            <Field label={t('webWaCloud.health.nameStatus')}>{nameStatusLabel(t, health?.nameStatus)}</Field>
            <Field label={t('webWaCloud.health.numberStatus')}>{health?.numberStatus || unknown}</Field>
            <Field label={t('webWaCloud.health.canSend')}>{sendLabel(t, health?.canSendMessage)}</Field>
            <Field label={t('webWaCloud.health.account')}>{health?.accountReviewStatus || unknown}</Field>
            <Field label={t('webWaCloud.health.business')}>{health?.businessVerificationStatus || unknown}</Field>
          </SimpleGrid>

          <Stack gap={4}>
            <Text size="sm" fw={600}>
              {t('webWaCloud.health.events')}
            </Text>
            {health?.events?.length ? (
              health.events.map((e, i) => (
                <Group key={`${e.at}-${i}`} gap="xs" wrap="nowrap" align="flex-start">
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {new Date(e.at).toLocaleString()}
                  </Text>
                  <Text size="sm">{e.detail}</Text>
                </Group>
              ))
            ) : (
              <Text size="sm" c="dimmed">
                {t('webWaCloud.health.noEvents')}
              </Text>
            )}
          </Stack>

          {missing.length > 0 && (
            <Alert color="caution" variant="light">
              {t('webWaCloud.health.webhookMissing', { fields: missing.join(', ') })}
            </Alert>
          )}

          <Text size="xs" c="dimmed">
            {t('webWaCloud.health.notify')}
          </Text>

          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              {data?.checkedAt
                ? t('webWaCloud.health.checkedAt', { when: new Date(data.checkedAt).toLocaleString() })
                : t('webWaCloud.health.neverChecked')}
            </Text>
            {canManage && (
              <Button
                size="xs"
                variant="light"
                leftSection={<IconRefresh size={14} />}
                loading={refresh.isPending}
                onClick={() => refresh.mutate()}
              >
                {t('webWaCloud.health.refresh')}
              </Button>
            )}
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
