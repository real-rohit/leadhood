'use client';

import Link from 'next/link';
import { Alert, Anchor, Group, Text } from '@mantine/core';
import { IconAlertTriangle, IconClock } from '@tabler/icons-react';
import type { OnboardingSummary, OrgSubscription } from '@/services/onboarding.service';
import { useT, type AppT } from '@/i18n/app';

function trialRemainingLabel(sub: OrgSubscription, t: AppT): string {
  if (sub.trialStartsOnWhatsApp) return t('webAuthOtp.trial.waiting');
  const hours = sub.hoursRemaining;
  const days = sub.daysRemaining;
  if (hours != null && hours <= 48) {
    if (hours <= 1) return t('webSettings.trial.lessThanHour');
    return t(hours === 1 ? 'webSettings.trial.oneHourLeft' : 'webSettings.trial.hoursLeft', { n: hours });
  }
  if (days == null) return t('webSettings.trial.active');
  return t(days === 1 ? 'webSettings.trial.oneDayLeft' : 'webSettings.trial.daysLeft', { n: days });
}

export function TrialBanner({
  subscription,
  onboarding,
  onOpenSetup,
  onChoosePlan,
}: {
  subscription?: OrgSubscription | null;
  onboarding?: OnboardingSummary | null;
  onOpenSetup?: () => void;
  /** Owner only: opens Settings → Plan & Billing. */
  onChoosePlan?: () => void;
}) {
  const { t } = useT();
  if (process.env.NODE_ENV === 'development') return null;
  if (!subscription) return null;

  const isTrial = subscription.status === 'trial';
  const hours = subscription.hoursRemaining;
  const urgent = isTrial && !subscription.trialStartsOnWhatsApp && hours != null && hours <= 6;
  const waiting = isTrial && Boolean(subscription.trialStartsOnWhatsApp);
  const showSetup = Boolean(onboarding?.needsOrgSetup && onOpenSetup);

  if (!isTrial && !showSetup) return null;

  const remaining = trialRemainingLabel(subscription, t);

  return (
    <>
      {isTrial && (
        <Alert
          color={urgent ? 'danger' : 'caution'}
          variant="light"
          icon={urgent ? <IconAlertTriangle size={16} /> : <IconClock size={16} />}
          mb={4}
        >
          <Group justify="space-between" gap="xs" wrap="wrap">
            <Text size="sm" fw={600}>
              {waiting
                ? subscription.trialDays
                  ? t('webAuthOtp.trial.waitingDays', { days: subscription.trialDays })
                  : remaining
                : urgent
                  ? t('webSettings.trial.endingSoon', { remaining })
                  : t('webSettings.trial.free', { remaining })}
            </Text>
            {waiting && (
              <Anchor component={Link} href="/dashboard/settings/whatsapp" size="sm" fw={600}>
                {t('webAuthOtp.trial.connect')}
              </Anchor>
            )}
            {onChoosePlan && (
              <Anchor component="button" type="button" size="sm" fw={600} onClick={onChoosePlan}>
                {t('webSettings.trial.choosePlanLink')}
              </Anchor>
            )}
          </Group>
          {urgent && (
            <Text size="xs" c="dimmed">
              {t('webSettings.trial.urgentHelp')}
            </Text>
          )}
        </Alert>
      )}
      {showSetup && (
        <Alert color="primary" variant="light" mb={4}>
          <Group justify="space-between" gap="xs" wrap="wrap">
            <Text size="sm">{t('webSettings.trial.finishSetup')}</Text>
            <Anchor component="button" type="button" fw={600} onClick={onOpenSetup}>
              {t('webSettings.trial.openChecklist')}
            </Anchor>
          </Group>
        </Alert>
      )}
    </>
  );
}
