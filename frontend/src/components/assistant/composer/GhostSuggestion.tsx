'use client';

/**
 * Ghost reply over the inbox composer (spec §4.3). Present whenever the customer wrote last and a
 * person owns the chat: "Suggested: …" when a draft is cached for that customer message, else "Tap for
 * a suggestion" (runs the on-demand draft). On a soft-paused / bot chat it shows "Bot answers at
 * HH:MM" instead. "Use suggestion" (or Ctrl/Cmd+Enter, or → at the end of the text) puts it in the
 * composer; Esc dismisses. Tab is never captured. Announced once through a polite status node.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent } from 'react';
import { Group, Loader, Text, UnstyledButton } from '@mantine/core';
import { IconRobot, IconSparkles } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { cacheGet, cacheSet } from '../panel/agentCache';
import { runAssist } from '../panel/assistClient';
import { timeLabel } from '../cards/cardKit';

export type GhostHandle = {
  /** Call first in the composer's onKeyDown; true = handled (the composer should stop). */
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
};

type Cached = { text: string; forMessageId: string | null };

/** Keep the suggestion while what is typed is still its beginning. */
export function stillMatches(suggestion: string, typed: string): boolean {
  const a = typed.trim().toLowerCase();
  if (!a) return true;
  return suggestion.trim().toLowerCase().startsWith(a);
}

export const GhostSuggestion = forwardRef<
  GhostHandle,
  {
    leadId: string;
    conversationId: string;
    providerInstanceId?: string | null;
    /** The customer wrote last and a person owns the chat. */
    customerWroteLast: boolean;
    lastCustomerMessageId?: string | null;
    /** Soft-paused / bot chat: the bot answers at this time. */
    botAnswersAt?: string | null;
    aiActive?: boolean;
    currentText: string;
    onUse: (text: string) => void;
  }
>(function GhostSuggestion(
  { leadId, conversationId, providerInstanceId, customerWroteLast, lastCustomerMessageId, botAnswersAt, aiActive, currentText, onUse },
  ref,
) {
  const { t, locale } = useT();
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [announced, setAnnounced] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);

  // A new customer message (or chat) resets; a cached draft for it shows at once.
  useEffect(() => {
    setDismissed(false);
    setAnnounced(false);
    const hit = cacheGet<Cached>('draft', conversationId)?.data;
    setSuggestion(hit && hit.forMessageId === (lastCustomerMessageId ?? null) ? hit.text : null);
  }, [conversationId, lastCustomerMessageId]);

  const bot = Boolean(aiActive || botAnswersAt);
  const visible = customerWroteLast && !dismissed;
  const matches = suggestion ? stillMatches(suggestion, currentText) : false;
  const ready = visible && !bot && Boolean(suggestion) && matches;

  useEffect(() => {
    if (ready && !announced) setAnnounced(true);
  }, [ready, announced]);

  const fetchOne = async () => {
    setLoading(true);
    try {
      await runAssist({ leadId, conversationId, providerInstanceId: providerInstanceId ?? undefined, intent: 'reply' }, (cards) => {
        const d = cards.find((c) => c.type === 'draft');
        const text = d && d.type === 'draft' ? d.variants?.[0]?.text : null;
        if (text) {
          setSuggestion(text);
          cacheSet<Cached>('draft', conversationId, { text, forMessageId: lastCustomerMessageId ?? null });
        }
      });
    } catch {
      /* the chip stays; the member can tap again */
    } finally {
      setLoading(false);
    }
  };

  const accept = () => {
    if (!suggestion) return;
    onUse(suggestion);
    setDismissed(true);
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      if (!ready) return false;
      if (e.key === 'Escape') {
        setDismissed(true);
        return true;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        accept();
        return true;
      }
      const el = e.currentTarget;
      if (e.key === 'ArrowRight' && el.selectionStart === el.value.length && el.selectionEnd === el.value.length) {
        e.preventDefault();
        accept();
        return true;
      }
      return false;
    },
  }));

  if (!customerWroteLast) return null;

  return (
    <>
      <div ref={statusRef} role="status" aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {announced ? t('webAgent.composer.suggestionAvailable') : ''}
      </div>
      {dismissed ? null : bot ? (
        botAnswersAt ? (
          <Group gap={6} wrap="nowrap" data-testid="ghost-bot">
            <IconRobot size={14} />
            <Text size="xs" c="dimmed">
              {t('webAgent.composer.botAnswersAt', { time: timeLabel(botAnswersAt, locale) })}
            </Text>
          </Group>
        ) : null
      ) : ready ? (
        <Group gap={6} wrap="nowrap" data-testid="ghost-suggestion">
          <Text size="xs" c="dimmed" lineClamp={1} style={{ flex: 1, minWidth: 0 }} aria-hidden>
            {t('webAgent.composer.suggested', { text: suggestion })}
          </Text>
          <UnstyledButton
            onClick={accept}
            data-testid="ghost-use"
            style={{
              padding: '2px 10px',
              borderRadius: 999,
              border: '1px solid var(--color-action-primary-soft)',
              background: 'var(--color-action-primary-faint)',
              color: 'var(--color-action-primary)',
              fontSize: 12,
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            {t('webAgent.composer.useSuggestion')}
          </UnstyledButton>
        </Group>
      ) : !currentText.trim() ? (
        <UnstyledButton onClick={() => void fetchOne()} disabled={loading} data-testid="ghost-tap">
          <Group gap={6} wrap="nowrap">
            {loading ? <Loader size={12} /> : <IconSparkles size={14} color="var(--color-action-primary)" />}
            <Text size="xs" c="var(--color-action-primary)" fw={600}>
              {loading ? t('webAgent.status.working') : t('webAgent.composer.tapForSuggestion')}
            </Text>
          </Group>
        </UnstyledButton>
      ) : null}
    </>
  );
});
