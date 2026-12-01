'use client';

import React from 'react';
import { Center, Stack, Title, Text, Button } from '@mantine/core';
import { useRouter } from 'next/navigation';
import { useT } from '@/i18n/app';

export default function DashboardNotFound() {
  const router = useRouter();
  const { t } = useT();

  return (
    <Center style={{ height: '70vh' }}>
      <Stack align="center" gap="md">
        <Title order={1} style={{ fontSize: '4rem', color: 'var(--color-action-primary)' }}>404</Title>
        <Title order={3}>{t('webWork.shell.pageNotFound')}</Title>
        <Text c="dimmed">{t('webWork.shell.pageNotFoundHint')}</Text>
        <Button onClick={() => router.push('/dashboard')} variant="light" color="primary" mt="md">
          {t('webWork.shell.backToDashboard')}
        </Button>
      </Stack>
    </Center>
  );
}
