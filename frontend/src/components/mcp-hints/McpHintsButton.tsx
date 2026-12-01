'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ActionIcon, Anchor, Badge, Button, Card, CopyButton, Group, List, Modal, Stack, Text, Textarea, Title, Tooltip } from '@mantine/core';
import { IconCheck, IconCopy, IconPlugConnected } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { hasTabHints, hintsForPath } from './hints';
import { useCurrentMcpHintsTab } from './currentTab';

const LIVE_CONNECT_URL = '/dashboard/settings/organization/live-connect';

// The AI reads this, so it stays in English whatever the screen language is.
const HEAD = 'Use my Leadhood tools (MCP connector).';

/**
 * Header button: ready-to-copy prompts that do the current page's work from the user's own AI
 * over MCP, plus how to write a good prompt. Hidden on pages with no hints (see hints.ts).
 */
export function McpHintsButton() {
  const { t } = useT();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // The page tells us its open tab; `?tab=` in the URL is the fallback.
  const tab = useCurrentMcpHintsTab() ?? searchParams?.get('tab') ?? null;
  const [open, setOpen] = useState(false);
  const hints = useMemo(() => hintsForPath(pathname ?? '', tab), [pathname, tab]);
  const forTab = hasTabHints(pathname ?? '', tab);
  if (!hints) return null;

  return (
    <>
      <Tooltip label={t('webMcpHints.button')}>
        <ActionIcon variant="subtle" color="neutral" size="lg" radius="xl" aria-label={t('webMcpHints.button')} onClick={() => setOpen(true)}>
          <IconPlugConnected size={20} stroke={1.5} />
        </ActionIcon>
      </Tooltip>

      <Modal opened={open} onClose={() => setOpen(false)} title={<Title order={4} component="span">{t('webMcpHints.title')}</Title>} size="lg">
        <Stack gap="md">
          <Text size="sm">{t('webMcpHints.intro')}</Text>
          <Stack gap={2}>
            <Text size="sm">
              {t('webMcpHints.step1')}{' '}
              <Anchor component={Link} href={LIVE_CONNECT_URL} size="sm" onClick={() => setOpen(false)}>{t('webMcpHints.connectLink')}</Anchor>
            </Text>
            <Text size="sm">{t('webMcpHints.step2')}</Text>
            <Text size="sm">{t('webMcpHints.step3')}</Text>
          </Stack>

          <Title order={5}>{t(forTab ? 'webMcpHints.promptsTab' : 'webMcpHints.prompts')}</Title>
          {hints.map((hint) => {
            // Naming the tools helps the AI find them (many clients load MCP tools on demand).
            const prompt = `${HEAD}\n${hint.prompt}\nTools to use: ${hint.tools.join(', ')}.`;
            const label = t(`webMcpHints.hint.${hint.id}` as AppKey);
            return (
              <Card key={hint.id} withBorder radius="md" p="sm">
                <Stack gap={6}>
                  <Group justify="space-between" wrap="nowrap" align="flex-start">
                    <Text fw={600} size="sm">{label}</Text>
                    <CopyButton value={prompt}>
                      {({ copied, copy }) => (
                        <Button size="xs" variant={copied ? 'light' : 'filled'} leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />} onClick={copy}>
                          {copied ? t('app.copied') : t('webMcpHints.copy')}
                        </Button>
                      )}
                    </CopyButton>
                  </Group>
                  <Textarea value={prompt} readOnly autosize minRows={2} maxRows={6} aria-label={label} styles={{ input: { fontFamily: 'var(--font-mono, monospace)', fontSize: 12 } }} />
                  <Group gap={4}>
                    <Text size="xs" c="dimmed">{t('webMcpHints.tools')}:</Text>
                    {hint.tools.map((tool) => (
                      <Badge key={tool} size="xs" variant="light" color="neutral" tt="none">{tool}</Badge>
                    ))}
                  </Group>
                </Stack>
              </Card>
            );
          })}

          <Stack gap={4}>
            <Text fw={600} size="sm">{t('webMcpHints.tipsTitle')}</Text>
            <List size="sm" spacing={2}>
              <List.Item>{t('webMcpHints.tip1')}</List.Item>
              <List.Item>{t('webMcpHints.tip2')}</List.Item>
              <List.Item>{t('webMcpHints.tip3')}</List.Item>
              <List.Item>{t('webMcpHints.tip4')}</List.Item>
            </List>
          </Stack>
        </Stack>
      </Modal>
    </>
  );
}
