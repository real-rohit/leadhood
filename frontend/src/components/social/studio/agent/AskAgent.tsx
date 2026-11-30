'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Anchor, Box, Button, CloseButton, Group, Popover, Stack, Text, Textarea, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconArrowUp, IconMessageCircleBolt } from '@tabler/icons-react';
import { fromTokens } from '@/services/video-studio-library.service';
import { useT } from '@/i18n/app';
import { DirectorFace } from './DirectorFace';
import { AiBadge } from './AiBadge';
import { PlanCard } from './PlanCard';
import { FocusResultRow, StepChip } from './StudioAgentChat';
import type { StudioAgentApi } from './useStudioAgent';
import { PENDING_ID, type StudioAgentAsk, type StudioAgentFocus, type StudioAgentPersona } from './studio-agent.types';
import classes from './studio-agent.module.css';
import { LoginAgainCard } from './LoginAgainCard';

/**
 * "Tell the agent" wherever the person clicks: a script line, a scene, the preview, a step or any
 * form field opens a small chat anchored to that element and scoped to it (the message carries
 * `focus`), so the agent edits just that thing. Typing in the box itself stays the fallback.
 * "Open in chat" moves the ask to the main column.
 */
type Ctx = {
  persona: StudioAgentPersona;
  /** Puts an ask in the main composer (pinned chip) and shows the chat. */
  ask: (a: StudioAgentAsk) => void;
  agent: StudioAgentApi;
  enabled: boolean;
};
const StudioAgentAskContext = createContext<Ctx | null>(null);

export function StudioAgentAskProvider({ value, children }: { value: Ctx; children: ReactNode }) {
  return <StudioAgentAskContext.Provider value={value}>{children}</StudioAgentAskContext.Provider>;
}

export function useStudioAgentAsk(): Ctx | null {
  return useContext(StudioAgentAskContext);
}

/** The small chat inside the popover. */
function InlineChat({
  ctx,
  focus,
  onClose,
  onFormFill,
}: {
  ctx: Ctx;
  focus: StudioAgentFocus;
  onClose: () => void;
  onFormFill?: (values: Record<string, string | number | boolean>) => void;
}) {
  const { t } = useT();
  const { agent, persona } = ctx;
  const [draft, setDraft] = useState('');
  const [from, setFrom] = useState<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(id);
  }, []);

  // This ask's replies: the assistant messages after the person's message.
  const replies = from === null ? [] : agent.messages.slice(from).filter((m) => m.role === 'assistant');
  const working = from !== null && agent.streaming;
  const otherBusy = from === null && agent.streaming;

  // A field ask the server does not save itself comes back as formFill: put it in the field on screen.
  const filled = useRef<string | null>(null);
  const lastFill = [...replies].reverse().find((m) => m.formFill && Object.keys(m.formFill.values).length);
  useEffect(() => {
    if (!lastFill?.formFill || !onFormFill || filled.current === lastFill.id) return;
    filled.current = lastFill.id;
    onFormFill(lastFill.formFill.values);
  }, [lastFill, onFormFill]);

  const submit = () => {
    const text = draft.trim();
    if (!text || agent.streaming) return;
    setFrom(agent.messages.length);
    agent.send(text, focus);
    setDraft('');
  };

  return (
    <Stack gap={8} data-testid="studio-agent-inline">
      <Group gap={8} wrap="nowrap">
        <DirectorFace state={working ? 'thinking' : replies.length ? 'done' : 'idle'} size={28} hue={persona.hue} accessory={persona.accessory} />
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group gap={4} wrap="nowrap"><Text size="xs" fw={700} truncate>{persona.name}</Text><AiBadge /></Group>
          <Text size="xs" c="dimmed" truncate>{t('webStudioAgent.inline.about', { what: focus.label })}</Text>
        </Box>
        <CloseButton size="sm" aria-label={t('webStudioAgent.inline.close')} onClick={onClose} />
      </Group>

      {replies.map((m) => (
        <Stack key={m.id} gap={4}>
          {!!m.steps?.length && (
            <Group gap={4}>
              {m.steps.map((s) => (
                <StepChip key={s.id} step={s} />
              ))}
            </Group>
          )}
          {m.id === PENDING_ID && !m.steps?.length && (
            <Text size="sm" c="dimmed">
              {t('webStudioAgent.state.thinking')}
              <span className={classes.caret} aria-hidden />
            </Text>
          )}
          {m.text && (
            <Box className={classes.agentBubble}>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{fromTokens(m.text).text}</Text>
            </Box>
          )}
          {m.focusResult?.changed && <FocusResultRow result={m.focusResult} />}
          {m.plan && <PlanCard plan={m.plan} busy={agent.streaming} onAnswer={(ok) => agent.answerPlan(m.plan!.id, ok)} />}
          {agent.undoTargetId === m.id && (
            <Group>
              <Button size="compact-xs" variant="default" leftSection={<IconArrowBackUp size={13} />} loading={agent.undoing} disabled={agent.streaming} onClick={() => void agent.undo()}>
                {t('webStudioAgent.change.undo')}
              </Button>
            </Group>
          )}
        </Stack>
      ))}
      {agent.authExpired && <LoginAgainCard />}
      {from !== null && agent.error && !working && (
        <Text size="xs" c="danger">{agent.error}</Text>
      )}

      <Group gap={6} wrap="nowrap" align="flex-end" className={classes.inlineComposer}>
        <Textarea
          ref={inputRef}
          aria-label={t('webStudioAgent.composer.label', { name: persona.name })}
          placeholder={t('webStudioAgent.inline.placeholder', { what: focus.label })}
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          autosize
          minRows={1}
          maxRows={4}
          variant="unstyled"
          px={6}
          style={{ flex: 1 }}
          disabled={otherBusy}
          data-testid="studio-agent-inline-input"
        />
        <ActionIcon size={30} radius="xl" color="series4" disabled={!draft.trim() || agent.streaming} onClick={submit} aria-label={t('webStudioAgent.composer.send')}>
          <IconArrowUp size={16} />
        </ActionIcon>
      </Group>
      <Group justify="space-between" gap={6}>
        <Text size="xs" c="dimmed">{otherBusy ? t('webStudioAgent.inline.busy', { name: persona.name }) : t('webStudioAgent.inline.hint')}</Text>
        <Anchor
          component="button"
          type="button"
          size="xs"
          onClick={() => {
            ctx.ask({ label: focus.label, prefill: draft, focus });
            onClose();
          }}
        >
          {t('webStudioAgent.inline.openChat')}
        </Anchor>
      </Group>
    </Stack>
  );
}

/**
 * Wraps an element (a card, a field pill): clicking it opens the scoped chat right there. Without
 * the agent (off / failed to load) it renders the element as it is.
 */
export function AgentInline({
  focus,
  children,
  opened: controlled,
  onChange,
  bare = false,
  onFormFill,
}: {
  focus: StudioAgentFocus;
  children: ReactNode;
  opened?: boolean;
  onChange?: (opened: boolean) => void;
  /** The child is itself a button: no extra button role on the wrapper. */
  bare?: boolean;
  /** Field asks: the values the agent filled (not saved by the server) go into the form. */
  onFormFill?: (values: Record<string, string | number | boolean>) => void;
}) {
  const ctx = useStudioAgentAsk();
  const [own, setOwn] = useState(false);
  const opened = controlled ?? own;
  const set = (v: boolean) => {
    if (controlled === undefined) setOwn(v);
    onChange?.(v);
  };
  if (!ctx || !ctx.enabled) return <>{children}</>;
  return (
    <Popover opened={opened} onChange={set} width={340} position="bottom-start" shadow="lg" radius="lg" withinPortal trapFocus={false} closeOnEscape>
      <Popover.Target>
        <Box
          className={classes.inlineTarget}
          data-open={opened || undefined}
          onClick={(e) => {
            // Clicks on the card's own controls (links, buttons, fields) keep doing their job.
            if ((e.target as HTMLElement).closest('a,button:not([data-agent-trigger]),input,textarea,select,video,[role="slider"]')) return;
            set(!opened);
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
              e.preventDefault();
              set(!opened);
            }
          }}
          role={bare ? undefined : 'button'}
          tabIndex={bare ? undefined : 0}
          aria-haspopup={bare ? undefined : 'dialog'}
          aria-expanded={bare ? undefined : opened}
          data-bare={bare || undefined}
        >
          {children}
        </Box>
      </Popover.Target>
      <Popover.Dropdown className={classes.inlineDropdown} onClick={(e) => e.stopPropagation()}>
        {opened && <InlineChat ctx={ctx} focus={focus} onClose={() => set(false)} onFormFill={onFormFill} />}
      </Popover.Dropdown>
    </Popover>
  );
}

/** "Ask … to change this": opens the scoped chat on this spot (or the main composer without a focus). */
export function AskAgentButton({ ask, compact = false }: { ask: StudioAgentAsk; compact?: boolean }) {
  const { t } = useT();
  const ctx = useStudioAgentAsk();
  if (!ctx || !ctx.enabled) return null;
  const label = t('webStudioAgent.ask.change', { name: ctx.persona.name });
  const button = compact ? (
    <Tooltip label={label} withArrow>
      <ActionIcon variant="subtle" color="series4" size="sm" aria-label={`${label}: ${ask.label}`} data-agent-trigger onClick={ask.focus ? undefined : () => ctx.ask(ask)}>
        <IconMessageCircleBolt size={15} />
      </ActionIcon>
    </Tooltip>
  ) : (
    <Button
      variant="light"
      color="series4"
      size="compact-xs"
      radius="xl"
      leftSection={<IconMessageCircleBolt size={13} />}
      onClick={ask.focus ? undefined : () => ctx.ask(ask)}
      aria-label={`${label}: ${ask.label}`}
      data-agent-trigger
    >
      {label}
    </Button>
  );
  return ask.focus ? (
    <AgentInline focus={ask.focus} bare>
      {button}
    </AgentInline>
  ) : (
    button
  );
}
