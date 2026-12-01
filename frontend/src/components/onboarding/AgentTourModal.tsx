'use client';

import { useState } from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { OnboardingService } from '@/services/onboarding.service';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppKey } from '@/i18n/app';

const STEPS: Array<{ id: string; title: AppKey; body: AppKey }> = [
  { id: 'welcome', title: 'webSettings.tour.welcomeTitle', body: 'webSettings.tour.welcomeBody' },
  { id: 'notifications', title: 'webSettings.tour.notifyTitle', body: 'webSettings.tour.notifyBody' },
  { id: 'inbox_tour', title: 'webSettings.tour.inboxTitle', body: 'webSettings.tour.inboxBody' },
];

export function AgentTourModal({ opened }: { opened: boolean }) {
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const step = STEPS[index];
  const { t } = useT();

  const finish = async () => {
    setSaving(true);
    try {
      await OnboardingService.completeTour();
      await refreshProfile();
    } finally {
      setSaving(false);
    }
  };

  const next = async () => {
    setSaving(true);
    try {
      if (step.id === 'notifications' && typeof Notification !== 'undefined') {
        try {
          await Notification.requestPermission();
        } catch {
          // Ignore — some browsers block the prompt.
        }
      }
      await OnboardingService.completeStep(step.id);
      if (index >= STEPS.length - 1) {
        await OnboardingService.completeTour();
        await refreshProfile();
        return;
      }
      setIndex((i) => i + 1);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={() => undefined}
      withCloseButton={false}
      centered
      radius="md"
      title={
        // Modal titles are already a heading (h2): a styled span, not another heading.
        <Text component="span" fw={700} size="lg" ff="heading">
          {t(step.title)}
        </Text>
      }
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t('webSettings.tour.step', { n: index + 1, total: STEPS.length })}
        </Text>
        <Text size="sm">{t(step.body)}</Text>
        <Group justify="space-between">
          <Button variant="subtle" onClick={finish} loading={saving}>
            {t('webSettings.tour.skip')}
          </Button>
          <Button onClick={next} loading={saving}>
            {index >= STEPS.length - 1 ? t('webSettings.tour.getStarted') : t('app.next')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
