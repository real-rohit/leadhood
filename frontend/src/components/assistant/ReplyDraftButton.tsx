'use client';

import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, Group, Loader, Modal, Stack, Text, Textarea, Tooltip } from '@mantine/core';
import { IconRefresh, IconSend, IconSparkles } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import api, { readableApiErrorMessage } from '@/utils/api';
import { AssistantService, type LeadCard } from '@/services/assistant.service';
import { InboxSendService } from '@/services/inbox-send.service';
import type { AgentActions } from './AssistantBlocks';

type ReplyDraft = { text: string; conversationId: string; language: 'hindi' | 'hinglish' | 'english' };

/** Only for customers who wrote last and are still waiting (rule tag from the backend). */
export function needsReplyDraft(lead: LeadCard): boolean {
  const why = (lead as LeadCard & { healthWhy?: string }).healthWhy;
  return !!lead.conversationId && why === 'unanswered';
}

/**
 * One-tap smart reply: the agent writes a short WhatsApp reply in the customer's language,
 * the member edits it and sends it from their own number. Nothing is sent without Send.
 */
export function ReplyDraftButton({
  lead,
  actions,
  compact,
}: {
  lead: LeadCard;
  actions: AgentActions;
  /** Icon only (lead rows); otherwise a button (focus card). */
  compact?: boolean;
}) {
  const { t } = useT();
  const [opened, setOpened] = useState(false);
  if (!needsReplyDraft(lead)) return null;
  const open = () => setOpened(true);
  const label = t('webAgent.replyDraft.button');
  return (
    <>
      {compact ? (
        <Tooltip label={label}>
          <ActionIcon variant="subtle" color="primary" onClick={open} aria-label={label}>
            <IconSparkles size={16} />
          </ActionIcon>
        </Tooltip>
      ) : (
        <Button radius="xl" variant="light" leftSection={<IconSparkles size={16} />} onClick={open}>
          {label}
        </Button>
      )}
      <ReplyDraftModal lead={lead} actions={actions} opened={opened} onClose={() => setOpened(false)} />
    </>
  );
}

/**
 * The draft popup itself (also opened straight from a live interjection): drafts on open,
 * Regenerate, edit, Send from the member's own number.
 */
export function ReplyDraftModal({
  lead,
  actions,
  opened,
  onClose,
}: {
  lead: LeadCard;
  actions: AgentActions;
  opened: boolean;
  onClose: () => void;
}) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.post<ReplyDraft>('/assistant/draft-reply', { leadId: lead.id });
      setText(res.text || '');
      setConversationId(res.conversationId || lead.conversationId || null);
    } catch (err) {
      setError(readableApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // A fresh draft every time the popup opens.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    if (!opened) return;
    setText('');
    void loadRef.current();
  }, [opened, lead.id]);

  const send = async () => {
    const body = text.trim();
    const convId = conversationId || lead.conversationId;
    if (!body || !convId) return;
    setSending(true);
    try {
      await InboxSendService.sendTextMessage(convId, body, lead.providerInstanceId ?? undefined);
      notifications.show({ color: 'success', message: t('webAgent.replyDraft.sent', { name: lead.name }) });
      onClose();
      try {
        const res = await AssistantService.event({
          type: 'message_sent',
          leadId: lead.id,
          conversationId: convId,
          detail: `reply draft: ${body.slice(0, 200)}`,
        });
        actions.appendMessages(res.messages ?? []);
      } catch {
        /* the message is sent; the agent's follow-up is optional */
      }
    } catch (err) {
      notifications.show({
        color: 'danger',
        title: t('webAgent.replyDraft.sendFailed'),
        message: readableApiErrorMessage(err),
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Modal
        opened={opened}
        onClose={onClose}
        centered
        radius="lg"
        size="md"
        title={t('webAgent.replyDraft.title', { name: lead.name })}
      >
        <Stack gap="sm" onClick={(e) => e.stopPropagation()}>
          {lead.lastMessage ? (
            <Text size="sm" c="dimmed" lineClamp={3}>
              {t('webAgent.replyDraft.theyWrote')}: {lead.lastMessage}
            </Text>
          ) : null}
          {loading && !text ? (
            <Group gap={8} py="md" justify="center">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                {t('webAgent.replyDraft.writing')}
              </Text>
            </Group>
          ) : (
            <Textarea
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
              autosize
              minRows={3}
              maxRows={8}
              disabled={loading || sending}
              placeholder={t('webAgent.replyDraft.placeholder')}
              aria-label={t('webAgent.replyDraft.title', { name: lead.name })}
            />
          )}
          {error ? (
            <Text size="sm" c="danger">
              {error}
            </Text>
          ) : (
            <Text size="xs" c="dimmed">
              {t('webAgent.replyDraft.hint')}
            </Text>
          )}
          <Group justify="space-between">
            <Button
              variant="subtle"
              leftSection={<IconRefresh size={16} />}
              onClick={() => void load()}
              loading={loading && !!text}
              disabled={sending || (loading && !text)}
            >
              {t('webAgent.replyDraft.regenerate')}
            </Button>
            <Button
              radius="xl"
              color="success"
              leftSection={<IconSend size={16} />}
              onClick={() => void send()}
              loading={sending}
              disabled={loading || !text.trim()}
            >
              {t('webAgent.replyDraft.send')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
