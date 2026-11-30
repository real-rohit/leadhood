'use client';

import Link from 'next/link';
import { Alert, Button, Card, Group, Stack, Text } from '@mantine/core';
import { IconRobot, IconSettings, IconUsersGroup } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

/**
 * The platform agent (the AI every tenant talks to) and the AI employees Leadhood gives tenants.
 * The agent's platform name and character are owned by the customize-onboard work (AI platform
 * settings); AI employees are platform templates (area ai_employee) pushed from the Templates tab.
 */
export function AgentTab() {
  const { t } = useT();
  return (
    <Stack gap="md" data-testid="platform-agent">
      <Card withBorder radius="md" padding="md">
        <Group gap="xs">
          <IconRobot size={18} />
          <Text fw={600}>{t('webPlatform.agent.title')}</Text>
        </Group>
        <Text size="sm" c="dimmed" mt={4}>
          {t('webPlatform.agent.body')}
        </Text>
        <Group mt="sm" gap="xs">
          <Button component={Link} href="/admin/agent-identity" size="xs" leftSection={<IconRobot size={14} />}>
            {t('webPlatform.agent.identity')}
          </Button>
          <Button component={Link} href="/dashboard/platform/ai" size="xs" variant="default" leftSection={<IconSettings size={14} />}>
            {t('webPlatform.agent.settings')}
          </Button>
        </Group>
      </Card>
      <Card withBorder radius="md" padding="md">
        <Group gap="xs">
          <IconUsersGroup size={18} />
          <Text fw={600}>{t('webPlatform.agent.employeesTitle')}</Text>
        </Group>
        <Text size="sm" c="dimmed" mt={4}>
          {t('webPlatform.agent.employeesBody')}
        </Text>
        <Group mt="sm">
          <Button component={Link} href="?tab=templates" size="xs" variant="light">
            {t('webPlatform.agent.employeesOpen')}
          </Button>
        </Group>
      </Card>
      <Alert color="info">{t('webPlatform.agent.mcp')}</Alert>
    </Stack>
  );
}
