'use client';

import { useEffect, useState } from 'react';
import { Box, Button, Group, Image, Stack, Text } from '@mantine/core';
import { IconPlayerStop, IconVolume } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { localDayKey } from '../EditionBlocks';
import { AssistantBlockView, type AgentActions } from '../AssistantBlocks';
import { SavedSteps, ThinkingSteps } from '../ThinkingSteps';
import { usePacedText } from '../pacer';
import { ReplySkeleton } from '../skeletons';
import type { AssistantMessage } from '@/services/assistant.service';
import { savedStepsOf, visibleBlocks, type LiveTurn, type ThreadMessage, type WaitLevel } from './useThread';

/** Org day of a message; optimistic / older rows fall back to the local date. */
export function dayOf(m: AssistantMessage): string {
  if (m.day) return m.day;
  const d = new Date(m.createdAt);
  return Number.isNaN(d.getTime()) ? localDayKey() : localDayKey(d);
}

/** Today in org time ≈ local date; an org a day ahead still counts as today. */
export function isTodayDay(day: string | undefined): boolean {
  return Boolean(day) && (day as string) >= localDayKey();
}

const REVEALED_KEY = 'vq-agent-edition-revealed';

/** True once per day and browser: the first time today's edition is shown (hero reveal, C3.2). */
function firstRevealOf(day: string): boolean {
  try {
    return window.localStorage.getItem(REVEALED_KEY) !== day;
  } catch {
    return false;
  }
}

function blockWidth(type: string) {
  return type === 'done' || type === 'open' ? 'auto' : '100%';
}

/**
 * The day's Morning Edition: a full-width newspaper section (not a bubble) —
 * masthead, a warm lead line, then the boss's word, plan, replies, pulse, recap.
 */
export function EditionView({
  message,
  actions,
  isToday,
}: {
  message: ThreadMessage;
  actions: AgentActions;
  isToday: boolean;
}) {
  const { t } = useT();
  const day = dayOf(message);
  const masthead = message.blocks.find((b) => b.type === 'edition');
  const rest = visibleBlocks(message.blocks).filter((b) => b.type !== 'edition');
  // Hero reveal (paper, ink, rule-draw) only for the first unseen edition of the day; a refresh
  // of the edition, an older day or a second visit shows it plain.
  const [reveal] = useState(() => isToday && firstRevealOf(day));
  useEffect(() => {
    if (!reveal) return;
    try {
      window.localStorage.setItem(REVEALED_KEY, day);
    } catch {
      /* private mode: it reveals again next time, harmless */
    }
  }, [reveal, day]);
  return (
    <section
      className={isToday ? 'vq-edition is-today' : 'vq-edition'}
      data-msg-id={message.id}
      data-edition-day={day}
      data-reveal={reveal ? 'true' : undefined}
    >
      {masthead ? <AssistantBlockView block={masthead} actions={actions} /> : null}
      {message.text ? <p className="vq-edition__lead">{message.text}</p> : null}
      <div className="vq-edition__body">
        {rest.map((block, i) => {
          const prev = rest[i - 1];
          const next = rest[i + 1];
          // A question's leads show as chips on its card: no separate list / "Start one by one".
          if (block.type === 'leads' && prev?.type === 'directive' && prev.directive.kind === 'question') {
            return null;
          }
          const directiveId = block.type === 'leads' && prev?.type === 'directive' ? prev.directive.id : undefined;
          const questionLeads =
            block.type === 'directive' && block.directive.kind === 'question' && next?.type === 'leads'
              ? next.leads
              : undefined;
          return (
            <div key={`${message.id}-${i}`} className="vq-edition__section">
              <AssistantBlockView block={block} actions={actions} place={{ directiveId, questionLeads, isToday }} />
            </div>
          );
        })}
      </div>
      <div className="vq-edition__end" data-edition-end={day}>
        <span className="vq-edition__ornament" aria-hidden />
        <Text size="xs" c="dimmed" ta="center">
          {t('webAgent.edition.end')}
        </Text>
      </div>
    </section>
  );
}

/**
 * One AI reply. Cards and text render together (never gated on a typing animation, §4.6);
 * a reply that arrived in this visit fades in once, unless its text was already streamed on
 * screen (`settled`: the live turn becomes this message in place, its steps morph into the
 * collapsed row). Saved steps sit collapsed below.
 */
export function AssistantMessageView({
  message,
  actions,
  settled,
  listen,
}: {
  message: ThreadMessage;
  actions: AgentActions;
  /** This reply just replaced the live turn: no fade, and its steps row takes over the morph. */
  settled?: boolean;
  /** The Listen button: plays only this reply (the speaker stays off by default). */
  listen?: { playingId: string | null; toggle: (id: string, text: string) => void };
}) {
  const { t } = useT();
  const blocks = visibleBlocks(message.blocks);
  const saved = savedStepsOf(message);
  return (
    <Stack
      gap={10}
      align="flex-start"
      style={{ width: '100%' }}
      data-msg-id={message.id}
      className={message.fresh && !settled ? 'vq-fade-in' : undefined}
    >
      {message.text ? <div className="vq-bubble vq-bubble--assistant">{message.text}</div> : null}
      {message.text && listen ? (
        <Button
          size="compact-xs"
          variant="subtle"
          color="gray"
          leftSection={listen.playingId === message.id ? <IconPlayerStop size={14} /> : <IconVolume size={14} />}
          onClick={() => listen.toggle(message.id, message.text)}
        >
          {listen.playingId === message.id ? t('webAgent.listenStop') : t('webAgent.listen')}
        </Button>
      ) : null}
      {blocks.map((block, i) => (
        <Box key={`${message.id}-${i}`} style={{ width: blockWidth(block.type) }}>
          <AssistantBlockView block={block} actions={actions} />
        </Box>
      ))}
      {message.meta?.note ? (
        <Text size="xs" c="dimmed">
          {message.meta.note}
        </Text>
      ) : null}
      {saved ? <SavedSteps steps={saved.steps} tookMs={saved.tookMs} morph={settled} /> : null}
    </Stack>
  );
}

export function UserMessageView({
  message,
  busy,
  onRetry,
}: {
  message: ThreadMessage;
  busy: boolean;
  onRetry: (m: ThreadMessage) => void;
}) {
  const { t } = useT();
  return (
    <Stack gap={4} align="flex-end" data-msg-id={message.id}>
      {message.imageUrl ? <Image src={message.imageUrl} alt="" radius="md" maw={220} mah={260} fit="cover" /> : null}
      {message.text ? (
        <div className="vq-bubble vq-bubble--user" style={{ opacity: message.pending ? 0.75 : 1 }}>
          {message.text}
        </div>
      ) : null}
      {message.failed ? (
        <Group gap={6}>
          <Text size="xs" c="danger">
            {t('webAgent.chat.notSent')}
          </Text>
          <Button size="compact-xs" variant="subtle" color="danger" onClick={() => onRetry(message)} disabled={busy}>
            {t('webAgent.common.retry')}
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}

/**
 * The turn in flight: cards from `blocks` frames first (never waiting for the text), then the
 * streamed text paced word by word, then the live steps. Wait ladder while nothing has come:
 * 0–1 s nothing, 1–3 s a reply skeleton, > 3 s the status sentence under it, ≥ 12 s
 * "Taking longer…" (Stop is in the composer).
 */
export function LiveTurnView({
  live,
  level,
  actions,
}: {
  live: LiveTurn;
  level: WaitLevel;
  actions: AgentActions;
}) {
  const { t } = useT();
  const status = live.stopping
    ? t('webAgent.chat.stopping')
    : level === 'slow'
      ? live.status || t('webAgent.status.takingLonger')
      : level === 'status'
        ? live.status
        : null;
  const blocks = visibleBlocks(live.blocks);
  const text = usePacedText(live.text);
  return (
    <Stack gap={10} align="flex-start" style={{ width: '100%' }}>
      {blocks.map((block, i) => (
        <Box key={`live-${i}`} style={{ width: blockWidth(block.type) }}>
          <AssistantBlockView block={block} actions={actions} />
        </Box>
      ))}
      {text ? <div className="vq-bubble vq-bubble--assistant">{text}</div> : null}
      {live.steps.length ? (
        <ThinkingSteps steps={live.steps} label={t('webAgent.steps.title')} status={status} />
      ) : level !== 'quiet' || live.stopping ? (
        <div className="vq-wait" data-testid="agent-wait" data-level={level}>
          {live.text ? null : <ReplySkeleton />}
          {/* The words are for sighted members; the screen's status node announces them. */}
          {status ? (
            <span className="vq-wait__label" aria-hidden>
              {status}
            </span>
          ) : null}
        </div>
      ) : null}
    </Stack>
  );
}
