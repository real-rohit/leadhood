'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Alert, Button, Card, Code, Collapse, Group, Stack, Text, Title } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { IconCheck, IconCopy, IconPlugConnected } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

export function CopyPromptCard({ prompt, mcpConnected }: { prompt: string; mcpConnected: boolean }) {
  const { t } = useT();
  const clipboard = useClipboard({ timeout: 1800 });
  const [open, setOpen] = useState(false);

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <div style={{ flex: 1, minWidth: 240 }}>
            <Title order={4}>{t('webTuneup.prompt.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webTuneup.prompt.intro')}
            </Text>
          </div>
          <Group gap="xs">
            <Button variant="subtle" size="sm" onClick={() => setOpen((v) => !v)}>
              {open ? t('webTuneup.prompt.hide') : t('webTuneup.prompt.show')}
            </Button>
            <Button
              leftSection={clipboard.copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
              color={clipboard.copied ? 'success' : 'primary'}
              onClick={() => clipboard.copy(prompt)}
              disabled={!prompt}
            >
              {clipboard.copied ? t('webTuneup.prompt.copied') : t('webTuneup.prompt.copy')}
            </Button>
          </Group>
        </Group>

        {!mcpConnected && (
          <Alert color="warning" variant="light" icon={<IconPlugConnected size={16} />} title={t('webTuneup.prompt.connectFirst')}>
            <Stack gap={6}>
              <Text size="sm">{t('webTuneup.prompt.connectBody')}</Text>
              <Button component={Link} href="/dashboard/settings/organization/live-connect" size="xs" variant="light" w="fit-content">
                {t('webTuneup.prompt.connectLink')}
              </Button>
            </Stack>
          </Alert>
        )}

        <Collapse expanded={open}>
          <Code block style={{ whiteSpace: 'pre-wrap' }}>
            {prompt}
          </Code>
        </Collapse>
      </Stack>
    </Card>
  );
}
