'use client';

/**
 * Welcome screens from the published onboarding flow (Super Admin → Onboarding flow → Screens):
 * shown once per member, in their language, before the rest of the onboarding. Nothing shows while
 * no flow is published or the flow has no screens.
 */
import { useState } from 'react';
import { Button, Group, Image, Modal, Stack, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { useOnboardingUi } from './useOnboardingUi';

export function WelcomeScreens() {
  const { t } = useT();
  const { ui, markWelcomeSeen } = useOnboardingUi();
  const [at, setAt] = useState(0);
  const [closed, setClosed] = useState(false);
  const screens = ui?.welcome ?? [];
  if (!ui || ui.welcomeSeen || closed || !screens.length) return null;
  const s = screens[Math.min(at, screens.length - 1)];
  const last = at >= screens.length - 1;
  const done = () => {
    setClosed(true);
    void markWelcomeSeen();
  };
  return (
    <Modal opened onClose={done} centered size="lg" withCloseButton={false} data-testid="onboarding-welcome">
      <Stack gap="md" align="center" ta="center" p="sm">
        {s.imageUrl && <Image src={s.imageUrl} alt="" mah={220} fit="contain" radius="md" />}
        <Title order={3}>{s.title}</Title>
        {s.body && (
          <Text size="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
            {s.body}
          </Text>
        )}
        {screens.length > 1 && (
          <Text size="xs" c="dimmed">
            {t('webOnboardingFlow.welcome.of', { at: String(at + 1), of: String(screens.length) })}
          </Text>
        )}
        <Group justify="center" gap="xs">
          {!last && (
            <Button variant="subtle" onClick={done}>
              {t('webOnboardingFlow.welcome.skip')}
            </Button>
          )}
          <Button onClick={() => (last ? done() : setAt(at + 1))} data-testid="onboarding-welcome-next">
            {s.cta || (last ? t('webOnboardingFlow.welcome.start') : t('webOnboardingFlow.welcome.next'))}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
