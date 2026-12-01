'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Anchor, Button, Collapse, Group, SegmentedControl, Stack, Text } from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  AiTuneupService,
  type AiMistakeReviewVerdict,
  type TuneupChoice,
  type TuneupFindingItem,
} from '@/services/ai-tuneup.service';
import { choiceLabel } from './tuneup-text';

const VERDICTS: AiMistakeReviewVerdict[] = ['confirmed', 'false_positive', 'unsure'];

/**
 * One `label_mistakes` row: the customer line, the AI reply and a three-way verdict that saves
 * straight to `PATCH /ai/mistakes/:id { reviewVerdict }`. "Open 6 messages" loads the context on demand.
 */
export function MistakeLabelRow({
  item,
  choices,
  canAct,
  onSaved,
}: {
  item: TuneupFindingItem;
  choices: TuneupChoice[];
  canAct: boolean;
  onSaved: () => void;
}) {
  const { t, locale } = useT();
  const id = String(item.mistakeId ?? item.id ?? '');
  const [verdict, setVerdict] = useState<string | null>((item.reviewVerdict as string | null) ?? null);
  const [open, setOpen] = useState(false);

  const context = useQuery({
    queryKey: ['aiTuneupMistakeContext', id],
    queryFn: () => AiTuneupService.mistakeContext(id),
    enabled: open && !!id,
    retry: false,
    staleTime: 10 * 60_000,
  });

  const save = useMutation({
    mutationFn: (v: AiMistakeReviewVerdict) => AiTuneupService.reviewMistake(id, v),
    onSuccess: (_r, v) => {
      setVerdict(v);
      notifications.show({ message: t('webTuneup.mistakes.saved'), color: 'success', autoClose: 1500 });
      onSaved();
    },
    onError: (err) => notifications.show({ title: t('webTuneup.task.saveFailed'), message: readableApiErrorMessage(err), color: 'danger' }),
  });

  const keys = (choices.length ? choices.map((c) => c.key) : VERDICTS).filter((k): k is AiMistakeReviewVerdict =>
    (VERDICTS as string[]).includes(k),
  );
  const data = keys.map((k) => ({
    value: k,
    label: choiceLabel(t, 'label_mistakes', k, choices.find((c) => c.key === k)?.label ?? k),
  }));

  return (
    <Stack gap={6} py="xs" style={{ borderTop: '1px solid var(--color-border-default)' }}>
      <Text size="sm">
        <Text span fw={600} c="dimmed" size="xs">
          {t('webTuneup.mistakes.customer')}:{' '}
        </Text>
        {(item.customerText ?? item.customerLine) || <Text span c="dimmed" fs="italic">{t('webTuneup.mistakes.noText')}</Text>}
      </Text>
      <Text size="sm">
        <Text span fw={600} c="dimmed" size="xs">
          {t('webTuneup.mistakes.ai')}:{' '}
        </Text>
        {(item.aiReplyText ?? item.aiReply) || <Text span c="dimmed" fs="italic">{t('webTuneup.mistakes.noText')}</Text>}
      </Text>
      {(item.description || item.clusterKey) && (
        <Text size="xs" c="dimmed">
          {[item.description, item.clusterKey].filter(Boolean).join(' · ')}
        </Text>
      )}
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <SegmentedControl
          size="xs"
          value={verdict ?? ''}
          onChange={(v) => v && save.mutate(v as AiMistakeReviewVerdict)}
          data={data}
          disabled={!canAct || save.isPending || !id}
          color={verdict ? 'primary' : undefined}
        />
        <Group gap="xs">
          {id && (
            <Button size="compact-xs" variant="subtle" onClick={() => setOpen((v) => !v)}>
              {open ? t('webTuneup.mistakes.hideMessages') : t('webTuneup.mistakes.openMessages')}
            </Button>
          )}
          {item.conversationId && (
            <Anchor component={Link} href={`/dashboard/inbox?conversationId=${item.conversationId}`} size="xs">
              {t('webTuneup.task.openChat')}
            </Anchor>
          )}
        </Group>
      </Group>
      <Collapse expanded={open}>
        {context.isError ? (
          <Text size="xs" c="dimmed">
            {t('webTuneup.mistakes.contextFailed')}
          </Text>
        ) : (
          <Stack gap={4} pl="sm" style={{ borderLeft: '2px solid var(--color-border-default)' }}>
            {(context.data?.messages ?? []).map((msg) => (
              <Text key={msg.id} size="xs" c={msg.direction === 'outbound' ? 'primary' : undefined}>
                <Text span c="dimmed">
                  {new Date(msg.createdAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}{' '}
                  {msg.direction === 'outbound' ? '→' : '←'}{' '}
                </Text>
                {msg.content}
              </Text>
            ))}
          </Stack>
        )}
      </Collapse>
    </Stack>
  );
}
