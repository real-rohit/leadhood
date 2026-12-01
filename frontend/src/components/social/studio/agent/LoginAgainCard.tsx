'use client';

import { Alert, Button, Stack, Text } from '@mantine/core';
import { IconLogin } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

/**
 * The session ended and the silent refresh did not work (FR-01): one plain card with a button
 * to the login page, never a raw "HTTP 401". The chat history stays on the server.
 */
export function LoginAgainCard() {
  const { t } = useT();
  const relogin = () => {
    try {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
    } catch {
      /* storage blocked */
    }
    window.location.href = '/login';
  };
  return (
    <Alert color="warning" variant="light" title={t('webStudioCredits.agent.loginTitle')} data-testid="studio-agent-login-again">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{t('webStudioCredits.agent.loginBody')}</Text>
        <Button size="xs" leftSection={<IconLogin size={14} />} onClick={relogin} data-testid="studio-agent-login-button">
          {t('webStudioCredits.agent.loginButton')}
        </Button>
      </Stack>
    </Alert>
  );
}
