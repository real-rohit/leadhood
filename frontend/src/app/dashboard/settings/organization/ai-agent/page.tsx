'use client';

import { Alert, Box, Button, Group, Stack, Text, Title } from '@mantine/core';
import { IconBrain, IconChartBar, IconListCheck, IconLock, IconSparkles } from '@tabler/icons-react';
import Link from 'next/link';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { AgentSettingsCard } from '@/components/assistant/settings/AgentSettingsCard';
import { AgentHealthCard } from '@/components/assistant/settings/AgentHealthCard';
import { CopilotRulesCard } from '@/components/ai/CopilotRulesCard';

/**
 * Settings → AI → AI Agent (spec §3.11, addendum C): the one org settings object, the rules every
 * member's AI follows, the health card, and links to Instructions / AI Brain / Impact.
 * Owner / admin (super admin viewing a tenant acts as owner).
 */
export default function AiAgentSettingsPage() {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const canDirect = !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(userProfile?.role ?? '');

  if (!canDirect) {
    return (
      <Alert color="warning" icon={<IconLock size={16} />}>
        {t('webAgentSettings.page.ownerOnly')}
      </Alert>
    );
  }

  return (
    <Stack gap="lg" maw={980}>
      <Box>
        <Title order={3}>{t('webAgentSettings.page.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webAgentSettings.page.subtitle')}
        </Text>
      </Box>
      <Group gap="xs" wrap="wrap" aria-label={t('webAgentSettings.links.title')}>
        <Button component={Link} href="/dashboard/agent/instructions" variant="light" size="xs" leftSection={<IconListCheck size={14} />}>
          {t('webAgentSettings.links.instructions')}
        </Button>
        <Button component={Link} href="/dashboard/agent/brain" variant="light" size="xs" leftSection={<IconBrain size={14} />}>
          {t('webAgentSettings.links.brain')}
        </Button>
        <Button component={Link} href="/dashboard/agent/impact" variant="light" size="xs" leftSection={<IconChartBar size={14} />}>
          {t('webAgentSettings.links.impact')}
        </Button>
        <Button component={Link} href="/dashboard/settings/organization/ai" variant="light" size="xs" leftSection={<IconSparkles size={14} />}>
          {t('webAgentSettings.links.models')}
        </Button>
      </Group>
      <AgentHealthCard />
      <AgentSettingsCard />
      <CopilotRulesCard />
    </Stack>
  );
}
