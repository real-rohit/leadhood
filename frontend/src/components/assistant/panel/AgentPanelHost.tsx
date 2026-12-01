'use client';

/**
 * Mounted once in the dashboard layout (members with the AI Agent on). Renders the AI pane as a
 * non-modal `<aside>` overlay on surfaces without their own right pane (lead page, tasks, follow-ups),
 * and the CallAssist for any dial in progress. The inbox claims the pane and shows it as its AI tab.
 */
import { ActionIcon, Group, Paper, Text } from '@mantine/core';
import { IconSparkles, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { CallAssistHost } from '../call/CallAssist';
import { AgentPanel } from './AgentPanel';
import { closeAgentPanel, useAgentPanel } from './useAgentPanel';

export function AgentPanelHost() {
  const { t } = useT();
  const { ctx, claimed } = useAgentPanel();
  return (
    <>
      {ctx && !claimed ? (
        <Paper
          component="aside"
          role="complementary"
          aria-label={t('webAgent.pane.title')}
          shadow="lg"
          withBorder
          radius={0}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeAgentPanel();
          }}
          style={{
            position: 'fixed',
            top: 60,
            right: 0,
            bottom: 0,
            width: 'min(400px, 100vw)',
            zIndex: 190,
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--color-bg-card)',
          }}
          data-testid="agent-panel-overlay"
        >
          <Group justify="space-between" px="sm" py={8} style={{ borderBottom: '1px solid var(--color-border-default)' }}>
            <Group gap={6}>
              <IconSparkles size={16} />
              <Text fw={700} size="sm">
                {t('webAgent.pane.title')}
              </Text>
            </Group>
            <ActionIcon size="sm" variant="subtle" color="neutral" onClick={closeAgentPanel} aria-label={t('webCompanion.close')}>
              <IconX size={14} />
            </ActionIcon>
          </Group>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 12 }}>
            <AgentPanel key={ctx.leadId} ctx={ctx} />
          </div>
        </Paper>
      ) : null}
      <CallAssistHost />
    </>
  );
}
