'use client';

/**
 * Designed empty / loading / error states for Platform Control: one quiet icon well, one line of
 * title, one line of help, and the one action that gets the person going again.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Card, Group, Kbd, Skeleton, Stack, Text, ThemeIcon } from '@mantine/core';
import { IconAlertTriangle, IconRefresh } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

export function StateBlock({
  icon,
  title,
  text,
  action,
  tone = 'neutral',
  testId,
}: {
  icon: ReactNode;
  title: string;
  text?: string;
  action?: ReactNode;
  tone?: 'neutral' | 'danger' | 'primary';
  testId?: string;
}) {
  return (
    <Card withBorder radius="lg" padding="xl" data-testid={testId}>
      <Stack align="center" gap={6} ta="center" maw={520} mx="auto">
        <ThemeIcon size={44} radius="xl" variant="light" color={tone}>
          {icon}
        </ThemeIcon>
        <Text fw={600}>{title}</Text>
        {text ? (
          <Text size="sm" c="dimmed">
            {text}
          </Text>
        ) : null}
        {action ? <Group mt={6}>{action}</Group> : null}
      </Stack>
    </Card>
  );
}

export function ErrorState({ onRetry, testId }: { onRetry: () => void; testId?: string }) {
  const { t } = useT();
  return (
    <StateBlock
      tone="danger"
      icon={<IconAlertTriangle size={22} />}
      title={t('webPlatform.state.errorTitle')}
      text={t('webPlatform.loadError')}
      testId={testId ?? 'platform-error'}
      action={
        <Button size="xs" variant="light" leftSection={<IconRefresh size={14} />} onClick={onRetry}>
          {t('webPlatform.state.retry')}
        </Button>
      }
    />
  );
}

/** Skeleton rows shaped like the list that is loading. */
export function LoadingRows({ rows = 4, height = 44 }: { rows?: number; height?: number }) {
  return (
    <Stack gap={8} data-testid="platform-loading" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} h={height} radius="md" />
      ))}
    </Stack>
  );
}

/** A keyboard shortcut shown next to the action it triggers. */
export function Shortcut({ keys }: { keys: string[] }) {
  return (
    <Group gap={2} wrap="nowrap" component="span" aria-hidden>
      {keys.map((k) => (
        <Kbd key={k} size="xs">
          {k}
        </Kbd>
      ))}
    </Group>
  );
}

/** "Ctrl" on Windows / Linux, "⌘" on a Mac (read after mount, so server and client render the same first). */
export function useModKey(): string {
  const [mod, setMod] = useState('Ctrl');
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) setMod('⌘');
  }, []);
  return mod;
}
