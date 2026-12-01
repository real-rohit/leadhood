'use client';

import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Group, Progress, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconRefresh, IconRocket } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

/** customer_data.onboarding on a Leadhood sign-up lead (backend signup-onboarding.util.ts). */
export type SignupOnboarding = {
  stepsDone: number;
  stepsTotal: number;
  requiredDone: number;
  requiredTotal: number;
  allRequiredDone: boolean;
  nextStepId: string | null;
  nextStepTitle: string | null;
  whatsappConnected: boolean;
  productCount: number;
  aiKeySet: boolean;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  paid: boolean;
  ownerLastActiveAt: string | null;
  lastStepAt: string | null;
  updatedAt: string;
};

/**
 * Leadhood's own sign-up leads: where the new customer is in setting up their workspace, so the
 * agent can call and guide them. Shown only on leads with customer_data.signupOrgId.
 */
export function LeadOnboardingCard({ leadId, onboarding }: { leadId: string; onboarding: SignupOnboarding | null }) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const refresh = useMutation({
    mutationFn: () => api.post<{ onboarding: SignupOnboarding | null }>(`/sales-funnel/leads/${leadId}/onboarding/refresh`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['lead', leadId] }),
    onError: () => notifications.show({ color: 'danger', message: t('webSignupOnboarding.refreshFailed') }),
  });

  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : t('webSignupOnboarding.never');
  const stepTitle = (id: string | null, fallback: string | null) => {
    if (!id) return fallback || '';
    const key = `webOnboarding.steps.${id}.title` as AppKey;
    const text = t(key);
    return text === key ? fallback || id : text;
  };

  const o = onboarding;
  const pct = o && o.stepsTotal > 0 ? Math.round((o.stepsDone / o.stepsTotal) * 100) : 0;
  const plan = !o
    ? null
    : o.paid
      ? { label: t('webSignupOnboarding.paid'), color: 'success' }
      : o.subscriptionStatus === 'trial'
        ? { label: t('webSignupOnboarding.trial'), color: 'warning' }
        : { label: t('webSignupOnboarding.expired'), color: 'danger' };

  return (
    <Card padding="md" radius="md" withBorder>
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <Group gap="xs" wrap="nowrap">
            <IconRocket size={18} color="var(--mantine-color-primary-6)" />
            <div>
              <Title order={5}>{t('webSignupOnboarding.title')}</Title>
              <Text size="xs" c="dimmed">{t('webSignupOnboarding.subtitle')}</Text>
            </div>
          </Group>
          <Button
            size="compact-xs"
            variant="subtle"
            leftSection={<IconRefresh size={14} />}
            loading={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            {t('webSignupOnboarding.refresh')}
          </Button>
        </Group>

        {!o ? (
          <Text size="sm" c="dimmed">{t('webSignupOnboarding.empty')}</Text>
        ) : (
          <>
            <div>
              <Group justify="space-between" mb={4}>
                <Text size="sm" fw={600}>{t('webSignupOnboarding.steps', { done: o.stepsDone, total: o.stepsTotal })}</Text>
                <Text size="xs" c="dimmed">{t('webSignupOnboarding.required', { done: o.requiredDone, total: o.requiredTotal })}</Text>
              </Group>
              <Progress value={pct} color={o.allRequiredDone ? 'success' : 'primary'} size="md" radius="xl" />
            </div>
            <Text size="sm">
              <Text span fw={600}>{t('webSignupOnboarding.next')}: </Text>
              {o.nextStepId ? stepTitle(o.nextStepId, o.nextStepTitle) : t('webSignupOnboarding.allDone')}
            </Text>
            <SimpleGrid cols={2} spacing="xs" verticalSpacing={6}>
              <Fact label={t('webSignupOnboarding.whatsapp')}>
                <Badge size="sm" variant="light" color={o.whatsappConnected ? 'success' : 'danger'}>
                  {o.whatsappConnected ? t('webSignupOnboarding.connected') : t('webSignupOnboarding.notConnected')}
                </Badge>
              </Fact>
              <Fact label={t('webSignupOnboarding.aiKey')}>
                <Badge size="sm" variant="light" color={o.aiKeySet ? 'success' : 'warning'}>
                  {o.aiKeySet ? t('webSignupOnboarding.set') : t('webSignupOnboarding.notSet')}
                </Badge>
              </Fact>
              <Fact label={t('webSignupOnboarding.products')}>
                <Text size="sm" fw={600}>{o.productCount}</Text>
              </Fact>
              <Fact label={t('webSignupOnboarding.plan')}>
                {plan && <Badge size="sm" variant="light" color={plan.color}>{plan.label}</Badge>}
              </Fact>
              {!o.paid && o.trialEndsAt && (
                <Fact label={t('webSignupOnboarding.trialEnds')}>
                  <Text size="sm">{when(o.trialEndsAt)}</Text>
                </Fact>
              )}
              <Fact label={t('webSignupOnboarding.lastActive')}>
                <Text size="sm">{when(o.ownerLastActiveAt)}</Text>
              </Fact>
              <Fact label={t('webSignupOnboarding.lastStep')}>
                <Text size="sm">{when(o.lastStepAt)}</Text>
              </Fact>
            </SimpleGrid>
            <Text size="xs" c="dimmed">{t('webSignupOnboarding.updated', { time: when(o.updatedAt) })}</Text>
          </>
        )}
      </Stack>
    </Card>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Text size="xs" c="dimmed">{label}</Text>
      {children}
    </div>
  );
}
