'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Box, Button, Group, Text, Textarea } from '@mantine/core';
import {
  IconCheck,
  IconCircleCheck,
  IconCircleX,
  IconHelpCircle,
  IconMessageCircle,
  IconSend2,
  IconUser,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import {
  ASSISTANT_KEYS,
  AssistantService,
  type Briefing,
  type LeadCard,
  type QuestionVerdict,
} from '@/services/assistant.service';
import { agentLinks } from './links';
import { VoicePlayer } from './VoiceNote';

type Answered = { verdict: QuestionVerdict | null; text: string | null };

/** Answers given in this tab, so every copy of the same card (edition + thread) agrees. */
const answeredLocally = new Map<string, Answered>();

function ago(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diff = (Date.now() - d.getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (Math.abs(diff) < 3600) return rtf.format(-Math.round(diff / 60), 'minute');
  if (Math.abs(diff) < 86400) return rtf.format(-Math.round(diff / 3600), 'hour');
  return rtf.format(-Math.round(diff / 86400), 'day');
}

/**
 * A member asked the boss through their agent. The boss approves, declines and/or
 * replies; the answer goes back to the member's agent. No "Mark done" / progress here.
 */
export function QuestionCard({
  id,
  text,
  fromName,
  createdAt,
  leads,
  leadCount,
  voiceUrl,
  voiceSeconds,
  isNew,
}: {
  id: string;
  text: string;
  fromName: string;
  createdAt: string;
  /** Linked leads (from the edition's next block or the briefing). */
  leads?: LeadCard[];
  leadCount?: number;
  voiceUrl?: string | null;
  voiceSeconds?: number | null;
  isNew?: boolean;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const briefing = queryClient.getQueryData<Briefing>(ASSISTANT_KEYS.briefing);
  const [answered, setAnswered] = useState<Answered | null>(() => answeredLocally.get(id) ?? null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState('');
  const [saving, setSaving] = useState<QuestionVerdict | 'reply' | null>(null);

  const chips = leads?.length ? leads : (briefing?.directives.find((d) => d.id === id)?.leads ?? []);
  // Answered on another device / earlier: the briefing no longer lists it.
  const closedElsewhere =
    !answered && Boolean(briefing) && !briefing?.directives.some((d) => d.id === id);

  const answer = async (verdict: QuestionVerdict | null) => {
    const note = reply.trim();
    if (!verdict && !note) return;
    setSaving(verdict ?? 'reply');
    try {
      await AssistantService.answerQuestion(id, {
        ...(verdict ? { verdict } : {}),
        ...(note ? { text: note } : {}),
      });
      const done: Answered = { verdict, text: note || null };
      answeredLocally.set(id, done);
      setAnswered(done);
      setReplyOpen(false);
      notifications.show({ color: 'success', message: t('webAgent.question.sentToast', { name: fromName }) });
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.briefing });
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(null);
    }
  };

  if (answered || closedElsewhere) {
    const head = answered
      ? answered.verdict === 'approve'
        ? t('webAgent.question.youApproved')
        : answered.verdict === 'decline'
          ? t('webAgent.question.youDeclined')
          : t('webAgent.question.youReplied')
      : t('webAgent.question.answered');
    const Icon = answered?.verdict === 'decline' ? IconCircleX : IconCircleCheck;
    const color =
      answered?.verdict === 'decline' ? 'var(--color-status-danger-fg)' : 'var(--color-status-success-fg)';
    return (
      <div className="vq-card vq-card--question is-answered" data-question-id={id}>
        <Group gap={8} wrap="nowrap" align="flex-start">
          <Icon size={18} color={color} style={{ flex: 'none', marginTop: 1 }} />
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Text size="sm" fw={600}>
              {head}
              {answered?.text ? (
                <Text span size="sm" fw={400} c="dimmed">
                  {' · '}“{answered.text}”
                </Text>
              ) : null}
            </Text>
            <Text size="xs" c="dimmed" lineClamp={1}>
              {t('webAgent.question.asks', { name: fromName })}: {text}
            </Text>
          </Box>
        </Group>
      </div>
    );
  }

  const busy = saving !== null;
  return (
    <div className={isNew ? 'vq-card vq-card--question is-new' : 'vq-card vq-card--question'} data-question-id={id}>
      <Group gap={10} wrap="nowrap" align="flex-start">
        <IconHelpCircle size={22} color="var(--color-status-info-fg)" style={{ flex: 'none' }} />
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} justify="space-between" wrap="nowrap">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              {t('webAgent.question.asks', { name: fromName })}
            </Text>
            <Group gap={6} wrap="nowrap">
              {isNew ? (
                <Badge size="xs" color="info" variant="filled">
                  {t('webAgent.directive.new')}
                </Badge>
              ) : null}
              <Text size="xs" c="dimmed">
                {ago(createdAt, locale)}
              </Text>
            </Group>
          </Group>
          <Text size="md" fw={600} mt={4} style={{ whiteSpace: 'pre-wrap' }}>
            {text}
          </Text>
          {voiceUrl ? (
            <Box mt={8}>
              <VoicePlayer
                url={voiceUrl}
                seconds={voiceSeconds}
                seed={id}
                label={t('webAgent.voiceNote.of', { name: fromName })}
              />
            </Box>
          ) : null}
          {chips.length ? (
            <Group gap={6} mt={8}>
              {chips.slice(0, 8).map((lead) => (
                <Badge
                  key={lead.id}
                  component="button"
                  type="button"
                  variant="light"
                  color="neutral"
                  radius="xl"
                  leftSection={<IconUser size={11} />}
                  style={{ cursor: 'pointer', textTransform: 'none' }}
                  onClick={() => router.push(agentLinks.lead(lead.id))}
                >
                  {lead.name}
                </Badge>
              ))}
              {chips.length > 8 ? (
                <Text size="xs" c="dimmed">
                  +{chips.length - 8}
                </Text>
              ) : null}
            </Group>
          ) : leadCount ? (
            <Text size="xs" c="dimmed" mt={4}>
              {t('webAgent.question.leadCount', { n: leadCount })}
            </Text>
          ) : null}
        </Box>
      </Group>

      {replyOpen ? (
        <Box mt={10}>
          <Textarea
            autosize
            minRows={2}
            maxRows={5}
            maxLength={1000}
            autoFocus
            value={reply}
            onChange={(e) => setReply(e.currentTarget.value)}
            placeholder={t('webAgent.question.replyPlaceholder', { name: fromName })}
            aria-label={t('webAgent.question.reply')}
          />
          <Text size="xs" c="dimmed" mt={4}>
            {t('webAgent.question.replyHint')}
          </Text>
        </Box>
      ) : null}

      <Group gap={8} mt={10} justify="flex-end" wrap="wrap">
        {replyOpen ? (
          <Button
            size="compact-sm"
            variant="subtle"
            color="neutral"
            disabled={busy}
            onClick={() => {
              setReplyOpen(false);
              setReply('');
            }}
          >
            {t('webAgent.question.cancel')}
          </Button>
        ) : (
          <Button
            size="compact-sm"
            variant="subtle"
            color="neutral"
            leftSection={<IconMessageCircle size={14} />}
            disabled={busy}
            onClick={() => setReplyOpen(true)}
          >
            {t('webAgent.question.reply')}
          </Button>
        )}
        {replyOpen ? (
          <Button
            size="compact-sm"
            variant="light"
            color="primary"
            leftSection={<IconSend2 size={14} />}
            disabled={busy || !reply.trim()}
            loading={saving === 'reply'}
            onClick={() => void answer(null)}
          >
            {t('webAgent.question.send')}
          </Button>
        ) : null}
        <Button
          size="compact-sm"
          variant="light"
          color="danger"
          leftSection={<IconCircleX size={14} />}
          disabled={busy}
          loading={saving === 'decline'}
          onClick={() => void answer('decline')}
        >
          {t('webAgent.question.decline')}
        </Button>
        <Button
          size="compact-sm"
          variant="filled"
          color="success"
          leftSection={<IconCheck size={14} />}
          disabled={busy}
          loading={saving === 'approve'}
          onClick={() => void answer('approve')}
        >
          {t('webAgent.question.approve')}
        </Button>
      </Group>
    </div>
  );
}
