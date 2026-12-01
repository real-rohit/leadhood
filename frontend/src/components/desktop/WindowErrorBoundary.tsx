'use client';

import React from 'react';
import { Button, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';

function Fallback({ onRetry }: { onRetry: () => void }) {
  const { t } = useT();
  return (
    <Stack align="center" justify="center" gap="sm" mih={260} p="xl">
      <Text fw={600}>{t('webDesktop.window.crashed')}</Text>
      <Text size="sm" c="dimmed" ta="center">
        {t('webDesktop.window.crashedHelp')}
      </Text>
      <Button size="xs" variant="light" onClick={onRetry}>
        {t('app.retry')}
      </Button>
    </Stack>
  );
}

/** A page that fails inside an app window must not take the whole desktop down with it. */
export class WindowErrorBoundary extends React.Component<{ resetKey: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[desktop window]', error);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }

  render() {
    if (this.state.failed) return <Fallback onRetry={() => this.setState({ failed: false })} />;
    return this.props.children;
  }
}
