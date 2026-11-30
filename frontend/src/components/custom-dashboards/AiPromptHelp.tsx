'use client';

import React from 'react';
import { Paper, Stack, Text, Group, Button, CopyButton, Code, List, ThemeIcon } from '@mantine/core';
import { IconCheck, IconCopy, IconSparkles, IconArrowDown } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

export const CREATE_PROMPT = `Using the Leadhood connector, build me a live dashboard.
What I want to see: <describe it, e.g. new leads per day, by source, and how many follow-ups are pending>

Rules:
- One self-contained HTML file (CSS and JS inline).
- No demo or sample data. Read all data live from the Leadhood tools.
- Run list_capabilities first to see which tools to use.
- Keep labels simple and make it work on mobile (it also opens in the Leadhood Android app).
- Make every number clickable with window.ventaiq.open(...) so it opens that Leadhood screen with the same filters.
- To fix an old form entry, use window.ventaiq.open('form', { formId, submissionId }): it opens that entry pre-filled and saving updates the same entry.
- Use the Leadhood theme colors and fonts from the create_custom_dashboard tool description (light theme, navy + gold).

Show me a preview first. When I say "save", save it to Leadhood with the create_custom_dashboard tool.`;

export function editPrompt(name = '<dashboard name>') {
  return `Open my "${name}" dashboard in Leadhood (get_custom_dashboard).
Change this: <describe the change>
Keep everything else as it is. Then save it with update_custom_dashboard and add a note saying what changed.`;
}

export function CopyLine({ text }: { text: string }) {
  const { t } = useT();
  return (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <Code block style={{ flex: 1, whiteSpace: 'pre-wrap', fontSize: 12, minWidth: 0 }}>
        {text}
      </Code>
      <CopyButton value={text}>
        {({ copied, copy }) => (
          <Button
            size="xs"
            variant="light"
            color={copied ? 'primary' : undefined}
            leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            onClick={copy}
            style={{ flexShrink: 0 }}
          >
            {copied ? t('app.copied') : t('app.copy')}
          </Button>
        )}
      </CopyButton>
    </Group>
  );
}

/** Short 3-step card next to the dashboard list; the full guide sits below it. */
export function AiPromptHelp({ onOpenGuide }: { onOpenGuide?: () => void }) {
  const { t } = useT();
  return (
    <Paper className="glass-panel" p="lg" radius="lg">
      <Stack gap="sm">
        <Group gap="xs">
          <ThemeIcon variant="light" radius="md">
            <IconSparkles size={16} />
          </ThemeIcon>
          <Text fw={700}>{t('webMore.dashboards.threeSteps')}</Text>
        </Group>
        <List size="sm" spacing={8} type="ordered">
          <List.Item>
            <b>{t('webMore.dashboards.s1Bold')}</b> {t('webMore.dashboards.s1')}
          </List.Item>
          <List.Item>
            <b>{t('webMore.dashboards.s2Bold')}</b> {t('webMore.dashboards.s2')}
          </List.Item>
          <List.Item>
            <b>{t('webMore.dashboards.s3Bold')}</b> {t('webMore.dashboards.s3')}
          </List.Item>
        </List>
        {onOpenGuide && (
          <Button variant="light" size="xs" leftSection={<IconArrowDown size={14} />} onClick={onOpenGuide}>
            {t('webMore.dashboards.fullGuide')}
          </Button>
        )}
      </Stack>
    </Paper>
  );
}
