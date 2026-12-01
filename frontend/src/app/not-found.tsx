'use client';

import Link from 'next/link';
import { Center, Stack, Title, Text, Button } from '@mantine/core';
import { useT } from '@/i18n/app';

/**
 * Site-wide 404 (replaces Next's plain black-and-white page). No Leadhood branding on purpose:
 * org websites fall back to this page too.
 */
export default function NotFound() {
  const { t } = useT();
  return (
    <Center style={{ minHeight: '100vh', padding: 16, background: 'var(--color-bg-page)' }}>
      <Stack align="center" gap="sm" style={{ textAlign: 'center' }}>
        <Title order={1} style={{ fontSize: '4rem', color: 'var(--color-action-primary)' }}>
          404
        </Title>
        <Title order={3}>{t('webWork.shell.pageNotFound')}</Title>
        <Text c="dimmed">{t('webWork.shell.pageNotFoundHint')}</Text>
        <Button component={Link} href="/" variant="light" color="primary" mt="md">
          {t('webWork.shell.goHome')}
        </Button>
      </Stack>
    </Center>
  );
}
