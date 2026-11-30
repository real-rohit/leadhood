'use client';

import { forwardRef, useEffect, useRef } from 'react';
import { ActionIcon, Alert, Badge, Box, Button, CloseButton, Group, Loader, Paper, Stack, Text, Textarea, Tooltip } from '@mantine/core';
import {
  IconArrowBackUp,
  IconArrowUp,
  IconCheck,
  IconHistory,
  IconMinus,
  IconPin,
  IconPlayerStopFilled,
  IconX,
} from '@tabler/icons-react';
import { fromTokens } from '@/services/video-studio-library.service';
import { useT } from '@/i18n/app';
import { DirectorFace } from './DirectorFace';
import { AiBadge } from './AiBadge';
import type { StudioAgentApi } from './useStudioAgent';
import { PENDING_ID, type StudioAgentAsk, type StudioAgentFocusResult, type StudioAgentMessage, type StudioAgentPersona, type StudioAgentStep } from './studio-agent.types';
import { PlanCard } from './PlanCard';
import { ChoiceCards, hideSignedLinks } from './ChoiceCards';
import { LoginAgainCard } from './LoginAgainCard';
import { agentPersonaText, agentStepLabel, agentSystemText } from './agentLabels';
import classes from './studio-agent.module.css';

const SUGGESTIONS = ['language', 'shorter', 'hook', 'scene', 'final'] as const;

/**
 * The studio's main column: the director agent's thread (live tool-step chips while it works,
 * plan / cost cards to approve, Undo on the last change, version tags) and the composer.
 * `draft` / `pinned` live in the workspace so "Ask … to change this" buttons anywhere fill them.
 */
export function StudioAgentChat({
  agent,
  draft,
  onDraft,
  pinned,
  onUnpin,
  progress,
}: {
  agent: StudioAgentApi;
  draft: string;
  onDraft: (v: string) => void;
  pinned: StudioAgentAsk | null;
  onUnpin: () => void;
  /** 0..1 render progress for the face ring. */
  progress: number | null;
}) {
  const { t } = useT();
  const persona = agent.persona;
  const name = persona.name;
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const off = agent.mode === 'off';

  // Follow the newest message while the agent works, unless the person scrolled up to read.
  const last = agent.messages[agent.messages.length - 1];
  const lastSize = (last?.text.length ?? 0) + (last?.steps?.length ?? 0) + (last?.plan ? 1 : 0);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom || last?.role === 'user') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [agent.messages.length, lastSize, last?.role]);

  useEffect(() => {
    if (pinned) inputRef.current?.focus();
  }, [pinned]);

  const submit = () => {
    const text = draft.trim();
    if (!text || agent.streaming) return;
    agent.send(text, pinned?.focus);
    onDraft('');
    onUnpin();
  };

  const pick = (text: string) => {
    onDraft(text);
    inputRef.current?.focus();
  };

  return (
    <Box className={classes.chat} data-testid="studio-agent-chat">
      <Group gap="sm" wrap="nowrap" className={classes.chatHead}>
        <DirectorFace state={agent.state} size={44} progress={progress} followCursor hue={persona.hue} accessory={persona.accessory} label={name} />
        <Box style={{ minWidth: 0, flex: 1 }}>
          <Group gap={6} wrap="nowrap">
            <Text fw={700} size="md" truncate>{name}</Text>
            {agent.mode === 'mock' && (
              <Tooltip label={t('webStudioAgent.mock.note')} multiline w={240} withArrow>
                <Badge size="xs" variant="light" color="warning">{t('webStudioAgent.mock.badge')}</Badge>
              </Tooltip>
            )}
          </Group>
          <Text size="xs" c="dimmed" truncate role="status" aria-live="polite">
            {agent.state === 'idle' ? agentPersonaText(t, persona).role : t(`webStudioAgent.state.${agent.state}`)}
          </Text>
        </Box>
      </Group>

      <div ref={listRef} className={classes.thread}>
        {agent.authExpired ? (
          <LoginAgainCard />
        ) : agent.loading ? (
          <Group justify="center" py="xl">
            <Loader size="sm" />
          </Group>
        ) : agent.loadError ? (
          <Alert color="danger" title={t('webStudioAgent.error.loadTitle', { name })}>
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{agent.loadError}</Text>
              <Button size="xs" variant="light" onClick={() => void agent.reload()}>{t('webStudio.action.retry')}</Button>
            </Stack>
          </Alert>
        ) : !agent.messages.length ? (
          <EmptyThread persona={persona} off={off} onPick={pick} />
        ) : (
          <Stack gap="md">
            {agent.messages.map((m) => (
              <MessageRow
                key={m.id}
                m={m}
                persona={persona}
                busy={agent.streaming}
                isUndoTarget={agent.undoTargetId === m.id}
                undoing={agent.undoing}
                onPlan={agent.answerPlan}
                onUndo={() => void agent.undo()}
                isLast={m.id === last?.id}
                onChoose={(reply) => agent.send(reply)}
              />
            ))}
          </Stack>
        )}
        {agent.error && (
          <Alert color="danger" mt="md" title={t('webStudioAgent.error.turnTitle', { name })}>
            {agent.error}
          </Alert>
        )}
      </div>

      <Box className={classes.composer}>
        {off ? (
          <Alert color="info" variant="light" p="xs">
            <Text size="sm">{t('webStudioAgent.off.body', { name })}</Text>
          </Alert>
        ) : (
          <>
            <Paper withBorder radius="lg" p={6} className={classes.composerBox}>
              {pinned && (
                <Group gap={4} px={6} pt={2} pb={4} wrap="nowrap">
                  <IconPin size={13} />
                  <Text size="xs" c="dimmed" truncate style={{ flex: 1 }}>{t('webStudioAgent.composer.about', { what: pinned.label })}</Text>
                  <CloseButton size="xs" aria-label={t('webStudioAgent.composer.unpin')} onClick={onUnpin} />
                </Group>
              )}
              <Group gap={6} wrap="nowrap" align="flex-end">
                <Composer
                  ref={inputRef}
                  value={draft}
                  onChange={onDraft}
                  onSubmit={submit}
                  placeholder={t('webStudioAgent.composer.placeholder', { name })}
                  label={t('webStudioAgent.composer.label', { name })}
                />
                {agent.streaming ? (
                  <Tooltip label={t('webStudioAgent.composer.stop')} withArrow>
                    <ActionIcon size={36} radius="xl" variant="light" color="neutral" onClick={agent.stop} aria-label={t('webStudioAgent.composer.stop')}>
                      <IconPlayerStopFilled size={16} />
                    </ActionIcon>
                  </Tooltip>
                ) : (
                  <ActionIcon
                    size={36}
                    radius="xl"
                    color="series4"
                    disabled={!draft.trim()}
                    onClick={submit}
                    aria-label={t('webStudioAgent.composer.send')}
                    data-testid="studio-agent-send"
                  >
                    <IconArrowUp size={18} />
                  </ActionIcon>
                )}
              </Group>
            </Paper>
            {agent.messages.length > 0 && (
              <Group gap={6} mt={6} wrap="nowrap" className={classes.quick}>
                {SUGGESTIONS.map((k) => (
                  <Button
                    key={k}
                    size="compact-xs"
                    radius="xl"
                    variant="default"
                    disabled={agent.streaming}
                    onClick={() => pick(t(`webStudioAgent.suggest.${k}`))}
                    style={{ flexShrink: 0 }}
                  >
                    {t(`webStudioAgent.suggest.${k}Short`)}
                  </Button>
                ))}
              </Group>
            )}
          </>
        )}
      </Box>
    </Box>
  );
}

const Composer = forwardRef<
  HTMLTextAreaElement,
  { value: string; onChange: (v: string) => void; onSubmit: () => void; placeholder: string; label: string }
>(function Composer({ value, onChange, onSubmit, placeholder, label }, ref) {
  return (
    <Textarea
      ref={ref}
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onSubmit();
        }
      }}
      autosize
      minRows={1}
      maxRows={6}
      variant="unstyled"
      px={8}
      style={{ flex: 1 }}
      data-testid="studio-agent-input"
    />
  );
});

function EmptyThread({ persona, off, onPick }: { persona: StudioAgentPersona; off: boolean; onPick: (text: string) => void }) {
  const { t } = useT();
  return (
    <Stack gap="md" align="center" py="lg" ta="center">
      <DirectorFace state="idle" size={96} hue={persona.hue} accessory={persona.accessory} />
      <Box maw={420}>
        <Group gap={6} justify="center" wrap="nowrap">
          <Text fw={700} size="lg">{t('webStudioAgent.empty.title', { name: persona.name })}</Text>
          <AiBadge size="sm" />
        </Group>
        <Text size="sm" c="dimmed" mt={4}>{t('webStudioAgent.empty.body', { name: persona.name })}</Text>
      </Box>
      {!off && (
        <Group gap={6} justify="center" maw={460}>
          {SUGGESTIONS.map((k) => (
            <Button key={k} size="xs" radius="xl" variant="default" onClick={() => onPick(t(`webStudioAgent.suggest.${k}`))}>
              {t(`webStudioAgent.suggest.${k}Short`)}
            </Button>
          ))}
        </Group>
      )}
    </Stack>
  );
}

function MessageRow({
  m,
  persona,
  busy,
  isUndoTarget,
  undoing,
  onPlan,
  onUndo,
  isLast,
  onChoose,
}: {
  m: StudioAgentMessage;
  persona: StudioAgentPersona;
  busy: boolean;
  isUndoTarget: boolean;
  undoing: boolean;
  onPlan: (planId: string, approve: boolean) => void;
  onUndo: () => void;
  isLast: boolean;
  onChoose: (reply: string) => void;
}) {
  const { t } = useT();
  if (m.role === 'user') {
    return (
      <Stack gap={2} align="flex-end">
        {m.focus && (
          <Badge size="xs" variant="light" color="series4" leftSection={<IconPin size={10} />} maw="86%">
            {t('webStudioAgentApi.focus.about', { label: m.focus.label })}
          </Badge>
        )}
        <Box className={classes.userRow} w="100%">
          <Box className={classes.userBubble}>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{fromTokens(m.text).text}</Text>
          </Box>
        </Box>
      </Stack>
    );
  }
  if (m.role === 'system') {
    return (
      <Group justify="center" gap={6} wrap="nowrap">
        <IconHistory size={13} />
        <Text size="xs" c="dimmed" ta="center">{agentSystemText(t, m)}</Text>
      </Group>
    );
  }
  const live = m.id === PENDING_ID;
  const running = (m.steps ?? []).some((s) => s.status === 'running');
  return (
    <Group gap={8} align="flex-start" wrap="nowrap" className={classes.agentRow} data-testid={live ? 'studio-agent-pending' : undefined}>
      <Box pt={2}>
        <DirectorFace state={live ? (running ? 'rendering' : 'thinking') : 'idle'} size={26} hue={persona.hue} accessory={persona.accessory} label={persona.name} />
      </Box>
      <Stack gap={6} style={{ minWidth: 0, flex: 1 }}>
        {!!m.steps?.length && (
          <Group gap={4} wrap="wrap">
            {m.steps.map((s) => (
              <StepChip key={s.id} step={s} />
            ))}
          </Group>
        )}
        {live && !m.steps?.length && (
          <Box className={classes.agentBubble}>
            <Text size="sm" c="dimmed">
              {t('webStudioAgent.state.thinking')}
              <span className={classes.caret} aria-hidden />
            </Text>
          </Box>
        )}
        {m.text && (
          <Box className={classes.agentBubble} data-undone={m.undone || undefined}>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }} td={m.undone ? 'line-through' : undefined}>
              {hideSignedLinks(fromTokens(m.text).text)}
            </Text>
          </Box>
        )}
        {m.choices && <ChoiceCards choices={m.choices} active={isLast && !busy} onChoose={onChoose} />}
        {m.focusResult?.changed && <FocusResultRow result={m.focusResult} />}
        {m.plan && <PlanCard plan={m.plan} busy={busy} onAnswer={(ok) => onPlan(m.plan!.id, ok)} />}
        {(isUndoTarget || m.undone || m.versionNumber) && (
          <Group gap={6} wrap="wrap">
            {m.versionNumber ? (
              <Badge size="sm" variant="outline" color="neutral" leftSection={<IconHistory size={11} />}>
                {t('webStudioAgent.change.version', { n: m.versionNumber })}
              </Badge>
            ) : null}
            {m.undone ? (
              <Badge size="sm" variant="light" color="neutral" leftSection={<IconArrowBackUp size={11} />}>
                {t('webStudioAgent.change.undone')}
              </Badge>
            ) : isUndoTarget ? (
              <Button
                size="compact-xs"
                variant="default"
                leftSection={<IconArrowBackUp size={13} />}
                loading={undoing}
                disabled={busy}
                onClick={onUndo}
                data-testid="studio-agent-undo"
              >
                {t('webStudioAgent.change.undo')}
              </Button>
            ) : null}
          </Group>
        )}
      </Stack>
    </Group>
  );
}

/** What a scoped ask changed: "Line 2 changed" and old → new. */
export function FocusResultRow({ result }: { result: StudioAgentFocusResult }) {
  const { t } = useT();
  return (
    <Box className={classes.change} data-testid="studio-agent-focus-result">
      <Group gap={6} wrap="nowrap">
        <IconCheck size={14} />
        <Text size="xs" fw={600}>{t('webStudioAgentApi.focus.changed', { label: result.label })}</Text>
      </Group>
      {(result.before || result.after) && (
        <Text size="xs" mt={2} style={{ overflowWrap: 'anywhere' }}>
          {result.before && <Text span td="line-through" c="dimmed" size="xs">{result.before}</Text>}
          {result.before && result.after ? ' → ' : ''}
          {result.after}
        </Text>
      )}
    </Box>
  );
}

export function StepChip({ step }: { step: StudioAgentStep }) {
  const { t, locale } = useT();
  const icon =
    step.status === 'running' ? (
      <Loader size={10} color="series4" />
    ) : step.status === 'done' ? (
      <IconCheck size={12} />
    ) : step.status === 'skipped' ? (
      <IconMinus size={12} />
    ) : (
      <IconX size={12} />
    );
  const chip = (
    <Badge
      variant="light"
      color={step.status === 'error' ? 'danger' : step.status === 'running' ? 'series4' : 'neutral'}
      radius="sm"
      size="md"
      leftSection={icon}
      className={classes.step}
      data-status={step.status}
    >
      {agentStepLabel(t, locale, step)}
    </Badge>
  );
  return step.detail ? (
    <Tooltip label={step.detail} withArrow multiline maw={280}>
      {chip}
    </Tooltip>
  ) : (
    chip
  );
}
