'use client';

import Link from 'next/link';
import { Button, Card, Center, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconArrowLeft, IconLock } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

/**
 * Shown on every Studio page while the org's `videoStudio` module is off. Only a Leadhood Super
 * Admin can turn it on, so there is nothing to switch here: just say so and offer the way back.
 */
export function StudioNotEnabled() {
  const { t } = useT();
  return (
    <Center mih={360} p="md">
      <Card withBorder radius="md" p="xl" maw={480} w="100%">
        <Stack gap="sm" align="center" ta="center">
          <ThemeIcon variant="light" color="neutral" size={48} radius="xl">
            <IconLock size={24} />
          </ThemeIcon>
          <Title order={4}>{t('webStudio.off.title')}</Title>
          <Text size="sm" c="dimmed">{t('webStudio.off.body')}</Text>
          <Button
            component={Link}
            href="/dashboard/social?tab=videos"
            variant="light"
            leftSection={<IconArrowLeft size={16} />}
          >
            {t('webStudio.off.back')}
          </Button>
        </Stack>
      </Card>
    </Center>
  );
}
