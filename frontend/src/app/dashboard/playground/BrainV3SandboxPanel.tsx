'use client';

import React, { useState } from 'react';
import { Alert, Badge, Button, Card, Divider, Group, Stack, Text } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import Link from 'next/link';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { BrainV3ReviewService, type SandboxDraft } from '@/services/brain-v3-review.service';

/**
 * AI sandbox (P6): what chat brain v3 would reply to the last customer message of this sandbox chat.
 * Nothing is sent; the backend also saves the pair for Compare replies. Owner / admin (AI credit).
 */
export function BrainV3SandboxPanel({ conversationId }: { conversationId: string | null }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<SandboxDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (!conversationId) return;
    setBusy(true);
    setError(null);
    try {
      setDraft(await BrainV3ReviewService.sandboxDraft(conversationId));
    } catch (err) {
      setError(readableApiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const s = draft?.summary ?? {};
  return (
    <Card withBorder radius="md" p="md" mah={300} style={{ flexShrink: 0, overflowY: 'auto' }}>
      <Group gap="xs" mb="xs">
        <IconSparkles size={18} color="var(--mantine-color-primary-5)" />
        <Text fw={600} size="sm">{t('webBrainV3Review.sandbox.title')}</Text>
      </Group>
      <Divider mb="sm" />
      <Stack gap="xs">
        <Text size="xs" c="dimmed">{t('webBrainV3Review.sandbox.help')}</Text>
        <Button size="xs" w="fit-content" loading={busy} disabled={!conversationId} onClick={run}>
          {t('webBrainV3Review.sandbox.button')}
        </Button>
        {error && (
          <Alert color="danger" variant="light" p="xs">
            <Text size="xs">{error}</Text>
          </Alert>
        )}
        {draft && (
          <Stack gap={6}>
            <Text size="xs" fw={600}>{t('webBrainV3Review.sandbox.result')}</Text>
            {draft.messages.length > 0 ? (
              draft.messages.map((m, i) => (
                <Text key={i} size="sm" style={{ whiteSpace: 'pre-wrap' }}>{m}</Text>
              ))
            ) : (
              <Text size="xs" c="dimmed">{t('webBrainV3Review.sandbox.empty')}</Text>
            )}
            {s.handover && (
              <Badge variant="light" color="warning" tt="none" w="fit-content">
                {t('webBrainV3Review.sandbox.handover')}
              </Badge>
            )}
            <Text size="xs" c="dimmed">
              {t('webBrainV3Review.sandbox.meta', {
                rounds: s.rounds ?? '–',
                seconds: draft.latencyMs != null ? (draft.latencyMs / 1000).toFixed(1) : '–',
                cost: draft.costUsd != null ? `$${draft.costUsd.toFixed(3)}` : '–',
              })}
            </Text>
            <Button component={Link} href="/dashboard/ai-compare" size="compact-xs" variant="subtle" w="fit-content">
              {t('webBrainV3Review.sandbox.open')}
            </Button>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
