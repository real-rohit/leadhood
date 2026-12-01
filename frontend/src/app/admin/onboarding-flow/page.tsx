'use client';

/**
 * Super admin: the onboarding flow Veda runs with new businesses (steps, questions, skip rules,
 * tone), with preview, version history and per-tenant / per-industry variants.
 * Same rules as MCP get / update / preview / publish_onboarding_flow.
 */
import { Stack } from '@mantine/core';
import { IconRoute } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { OnboardingFlowEditor } from '@/components/platform-onboarding/OnboardingFlowEditor';
import { PageHeader } from '../components/ui';

export default function OnboardingFlowPage() {
  const { t } = useT();
  return (
    <Stack gap="lg" data-testid="admin-onboarding-flow">
      <PageHeader icon={<IconRoute size={22} />} title={t('webOnboardingFlow.title')} description={t('webOnboardingFlow.subtitle')} />
      <OnboardingFlowEditor />
    </Stack>
  );
}
