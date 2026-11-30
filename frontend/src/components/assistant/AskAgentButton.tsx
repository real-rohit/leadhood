'use client';

import { ActionIcon, Button, Tooltip } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';

/** The agent page reads these once, sends the lead brief ask, then drops them. */
export function askAgentHref(leadId: string) {
  return `/dashboard/agent?leadId=${encodeURIComponent(leadId)}&ask=brief`;
}

/**
 * "Ask AI Agent" about one lead: opens the agent focused on it.
 * Renders nothing unless the viewer's AI Agent is on.
 */
export function AskAgentButton({
  leadId,
  compact = false,
}: {
  leadId: string | null | undefined;
  /** Icon only (tight headers). */
  compact?: boolean;
}) {
  const { t } = useT();
  const router = useRouter();
  const on = useAuthStore((s) => Boolean(s.userProfile?.appConfig?.aiAgent));
  if (!on || !leadId) return null;
  const go = () => router.push(askAgentHref(leadId));
  if (compact) {
    return (
      <Tooltip label={t('webAgent.ask.button')} withArrow>
        <ActionIcon
          variant="subtle"
          color="primary"
          size="md"
          aria-label={t('webAgent.ask.button')}
          onClick={go}
          style={{ flexShrink: 0 }}
        >
          <IconSparkles size={18} />
        </ActionIcon>
      </Tooltip>
    );
  }
  return (
    <Button variant="light" color="primary" leftSection={<IconSparkles size={16} />} onClick={go}>
      {t('webAgent.ask.button')}
    </Button>
  );
}
