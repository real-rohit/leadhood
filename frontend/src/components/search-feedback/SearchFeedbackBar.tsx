'use client';

import React, { useEffect, useState } from 'react';
import { ActionIcon, Button, Group, Menu, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowBackUp, IconBan, IconCheck, IconDots, IconMessageOff, IconReplace } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SEARCH_FEEDBACK_QUERY_KEY, SearchFeedbackApi, type FeedbackVerdict, type SuggestionItem } from '@/services/search-feedback.service';
import { ProductPickModal } from './ProductPickModal';

const P = 'webSearchFeedback';
const VERDICT_KEY: Record<FeedbackVerdict, string> = {
  right: `${P}.verdict.right`,
  wrong: `${P}.verdict.wrong`,
  not_have: `${P}.verdict.notHave`,
  not_request: `${P}.verdict.notRequest`,
};

function useCountdown(until: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, [until]);
  const left = until ? Math.max(0, Math.round((new Date(until).getTime() - now) / 1000)) : 0;
  return left;
}

/**
 * One-tap feedback under an AI reply that suggested products (chat brain v3, D5): Right · Wrong, it
 * is this one · We do not have this · Not a product request. Undo for a short time. What it changes
 * follows the server's role rules (applies at once for owner / admin by default, otherwise it waits
 * in Train your AI → Product search).
 */
export function SearchFeedbackBar({ item, compact }: { item: SuggestionItem; compact?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [modal, setModal] = useState<FeedbackVerdict | null>(null);
  const fb = item.feedback;
  const left = useCountdown(fb?.undoUntil ?? null);
  const refresh = () => qc.invalidateQueries({ queryKey: [...SEARCH_FEEDBACK_QUERY_KEY] });
  const give = useMutation({
    mutationFn: (b: { verdict: FeedbackVerdict; correctProductId?: string | null; note?: string }) =>
      SearchFeedbackApi.give({ searchId: item.searchId, verdict: b.verdict, correctProductId: b.correctProductId ?? null, note: b.note || null }),
    onSuccess: (r) => {
      setModal(null);
      notifications.show({ color: 'success', message: r.appliedAtOnce ? t(`${P}.saved.applied`) : t(`${P}.saved.pending`) });
      void refresh();
    },
    onError: (e) => notifications.show({ color: 'danger', message: readableApiErrorMessage(e) || t(`${P}.error`) }),
  });
  const undo = useMutation({
    mutationFn: () => SearchFeedbackApi.undo(fb!.id),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t(`${P}.undone`) });
      void refresh();
    },
    onError: (e) => notifications.show({ color: 'danger', message: readableApiErrorMessage(e) || t(`${P}.error`) }),
  });

  if (fb) {
    return (
      <Group gap={6} mt={4} px={4} wrap="wrap" data-testid="search-feedback-given">
        <Text size="xs" c="dimmed">
          {fb.mine ? t(`${P}.given.mine`) : t(`${P}.given.by`, { role: fb.givenRole || '' })} {t(VERDICT_KEY[fb.verdict] as 'webSearchFeedback.verdict.right')}
          {fb.correctName ? ` · ${fb.correctName}` : ''}
          {!fb.applied ? ` · ${t(`${P}.given.waiting`)}` : ''}
        </Text>
        {fb.undoUntil && left > 0 ? (
          <Button size="compact-xs" variant="subtle" color="neutral" leftSection={<IconArrowBackUp size={12} />} loading={undo.isPending} onClick={() => undo.mutate()}>
            {t(`${P}.undo`, { s: left })}
          </Button>
        ) : null}
      </Group>
    );
  }

  const one = (verdict: FeedbackVerdict) => give.mutate({ verdict });
  const busy = give.isPending;
  return (
    <>
      <Group gap={4} mt={4} px={4} wrap="wrap" align="center" data-testid="search-feedback-bar">
        <Text size="xs" c="dimmed" mr={2}>
          {t(`${P}.ask`)}
        </Text>
        <Button size="compact-xs" variant="subtle" color="neutral" leftSection={<IconCheck size={12} />} disabled={busy || !item.shown.length} onClick={() => one('right')}>
          {t(`${P}.verdict.right`)}
        </Button>
        <Button size="compact-xs" variant="subtle" color="neutral" leftSection={<IconReplace size={12} />} disabled={busy} onClick={() => setModal('wrong')}>
          {t(`${P}.verdict.wrong`)}
        </Button>
        {!compact && (
          <>
            <Button size="compact-xs" variant="subtle" color="neutral" leftSection={<IconBan size={12} />} disabled={busy} onClick={() => one('not_have')}>
              {t(`${P}.verdict.notHave`)}
            </Button>
            <Button size="compact-xs" variant="subtle" color="neutral" leftSection={<IconMessageOff size={12} />} disabled={busy} onClick={() => one('not_request')}>
              {t(`${P}.verdict.notRequest`)}
            </Button>
          </>
        )}
        <Menu shadow="md" position="bottom-end" withinPortal>
          <Menu.Target>
            <Tooltip label={t(`${P}.withNote`)} withArrow>
              <ActionIcon size={20} variant="subtle" color="neutral" aria-label={t(`${P}.withNote`)}>
                <IconDots size={12} />
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            {compact && (
              <>
                <Menu.Item onClick={() => one('not_have')}>{t(`${P}.verdict.notHave`)}</Menu.Item>
                <Menu.Item onClick={() => one('not_request')}>{t(`${P}.verdict.notRequest`)}</Menu.Item>
                <Menu.Divider />
              </>
            )}
            {(['right', 'not_have', 'not_request'] as const).map((v) => (
              <Menu.Item key={v} disabled={v === 'right' && !item.shown.length} onClick={() => setModal(v)}>
                {t(`${P}.noteFor`, { verdict: t(VERDICT_KEY[v] as 'webSearchFeedback.verdict.right') })}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </Group>
      <ProductPickModal
        opened={!!modal}
        onClose={() => setModal(null)}
        shown={item.shown}
        pickRequired={modal === 'wrong'}
        title={modal === 'wrong' ? t(`${P}.pick.title`, { asked: item.askedFor }) : t(VERDICT_KEY[modal || 'right'] as 'webSearchFeedback.verdict.right')}
        saving={busy}
        onSave={(productId, note) => give.mutate({ verdict: modal!, correctProductId: productId, note })}
      />
    </>
  );
}
