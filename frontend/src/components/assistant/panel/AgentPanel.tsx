'use client';

/**
 * The AI pane body for one lead (spec §4.3). Rule cards from `GET /assistant/lead/:id/panel` paint
 * first (from the local cache when there is one), assist intents add cards on tap (rule cards at once,
 * the model line after), and a mini composer asks the agent with the full context contract. Body order:
 * pending summary → handoff → next → draft → coach → pricing / quote → prep → timeline.
 * Plain functional build: a spinner + "Working…" while loading, no animations.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Badge, Button, Group, Stack, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { IconRefresh, IconSend, IconX } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  AssistantService,
  type AssistantBlock,
  type AssistantMessage,
  type AssistIntent,
  type AssistRequest,
  type LeadCard,
  type LeadPanel,
} from '@/services/assistant.service';
import { CompanionBlock, okRateFrom, orderPanelBlocks } from '../cards/CompanionBlock';
import { PendingSummaryCard, pendingFrom } from '../cards/PendingSummaryCard';
import type { CompanionCtx } from '../cards/cardKit';
import { useDial } from '../call/useDial';
import { agoLabel, cacheGet, cacheSet, useAgentOffline } from './agentCache';
import { newClientTurnId, runAssist } from './assistClient';
import { PanelSkeleton } from './PanelSkeleton';
import type { AgentPanelContext } from './useAgentPanel';

export const panelKey = (leadId: string) => ['assistant', 'panel', leadId] as const;
export const PENDING_SUMMARIES_KEY = ['assistant', 'pending-summaries'] as const;

const SURFACE_LABEL: Record<string, AppKey> = {
  agent: 'webCompanion.surface.agent',
  inbox: 'webCompanion.surface.inbox',
  lead: 'webCompanion.surface.lead',
  task: 'webCompanion.surface.task',
  call: 'webCompanion.surface.call',
  powerhour: 'webCompanion.surface.powerhour',
};

export const INTENT_LABEL: Record<AssistIntent, AppKey> = {
  reply: 'webAgent.composer.chip.reply',
  objection: 'webAgent.composer.chip.objection',
  coach: 'webAgent.coach.title',
  overview: 'webCompanion.intent.overview',
  next_step: 'webAgent.composer.chip.next',
  price: 'webAgent.composer.chip.rate',
  products: 'webAgent.composer.chip.photos',
  call_prep: 'webCompanion.intent.callPrep',
  follow_up: 'webCompanion.intent.followUp',
  template: 'webAgent.composer.chip.template',
  timeline: 'webAgent.timeline.title',
  stock: 'webCompanion.intent.stock',
};

const FOOTER_INTENTS: AssistIntent[] = ['reply', 'price', 'next_step', 'call_prep', 'timeline'];

/** The rule panel of a lead (no LLM), shared by the pane and the inbox composer chips. */
export function useLeadPanel(leadId: string | null | undefined, enabled = true) {
  return useQuery<LeadPanel>({
    queryKey: panelKey(leadId || ''),
    queryFn: async () => {
      const res = await AssistantService.leadPanel(leadId as string);
      cacheSet('panel', leadId, res);
      return res;
    },
    enabled: Boolean(leadId) && enabled,
    staleTime: 60_000,
    placeholderData: () => (leadId ? cacheGet<LeadPanel>('panel', leadId)?.data : undefined),
    retry: 1,
  });
}

/** Same type from a later source replaces the earlier one (an intent's `next` beats the panel's). */
export function mergeByType(base: AssistantBlock[], extra: AssistantBlock[]): AssistantBlock[] {
  const replace = new Set(extra.map((b) => b.type));
  return [...base.filter((b) => !replace.has(b.type) || b.type === 'chips'), ...extra.filter((b) => b.type !== 'chips')];
}

export type AgentPanelProps = {
  ctx: AgentPanelContext;
  onClose?: () => void;
  /** Fill the surface's reply box (inbox). */
  insert?: (text: string) => void;
  openProducts?: (lead: LeadCard) => void;
  openTemplate?: (lead: LeadCard, templateId?: string | null) => void;
  openMessage?: (messageId: string) => void;
  /** 'lead': lead page AI tab order (next → pending summary → prep → quote → timeline), no header. */
  variant?: 'pane' | 'lead';
};

export function AgentPanel({ ctx, onClose, insert, openProducts, openTemplate, openMessage, variant = 'pane' }: AgentPanelProps) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const offline = useAgentOffline();
  const { dial } = useDial();
  const leadId = ctx.leadId;

  const panel = useLeadPanel(leadId);
  const cachedAt = cacheGet<LeadPanel>('panel', leadId)?.at ?? null;

  const pending = useQuery({
    queryKey: PENDING_SUMMARIES_KEY,
    queryFn: () => AssistantService.pendingSummaries(),
    staleTime: 60_000,
    retry: false,
  });

  const [intentCards, setIntentCards] = useState<AssistantBlock[]>([]);
  const [running, setRunning] = useState<AssistIntent | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [retryReq, setRetryReq] = useState<AssistRequest | null>(null);
  const [thread, setThread] = useState<AssistantMessage[]>([]);
  const [ask, setAsk] = useState('');
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // A new lead starts clean.
  useEffect(() => {
    setIntentCards([]);
    setNote(null);
    setRetryReq(null);
    setThread([]);
    void AssistantService.event({ type: 'panel_opened', leadId, conversationId: ctx.conversationId ?? undefined, surface: ctx.surface }).catch(() => undefined);
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadId]);

  const run = useCallback(
    async (intent: AssistIntent, extra: Partial<AssistRequest> = {}) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const req: AssistRequest = {
        leadId,
        conversationId: ctx.conversationId ?? undefined,
        taskId: ctx.taskId ?? undefined,
        providerInstanceId: ctx.providerInstanceId ?? undefined,
        intent,
        ...extra,
      };
      setRunning(intent);
      setNote(null);
      setRetryReq(null);
      try {
        const res = await runAssist(req, (cards) => setIntentCards((prev) => mergeByType(prev, cards)), ctrl.signal);
        setNote(res.note ?? null);
        if (res.modelFailed) setRetryReq({ ...req, clientTurnId: newClientTurnId() });
      } catch (err) {
        if (!ctrl.signal.aborted) {
          setNote(readableApiErrorMessage(err));
          setRetryReq({ ...req, clientTurnId: newClientTurnId() });
        }
      } finally {
        if (abortRef.current === ctrl) setRunning(null);
      }
    },
    [leadId, ctx.conversationId, ctx.taskId, ctx.providerInstanceId],
  );

  // An open with an intent (chip, bubble action, task sparkle) runs it once per open.
  useEffect(() => {
    if (!ctx.intent) return;
    void run(ctx.intent, {
      messageText: ctx.selection ?? undefined,
      currentDraft: ctx.currentDraft ?? undefined,
      instruction: ctx.instruction ?? undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.nonce, ctx.intent, leadId]);

  // The lead page shows the rule prep without a tap.
  useEffect(() => {
    if (variant === 'lead') void run('call_prep');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, leadId]);

  const lead = panel.data?.lead ?? null;
  const pendingHere = pendingFrom(pending.data?.blocks, leadId);
  const blocks = useMemo(() => {
    const base = panel.data?.blocks ?? [];
    const merged = mergeByType(base, intentCards);
    if (variant === 'lead') {
      const order: Record<string, number> = { next: 0, prep: 2, quote: 3, timeline: 4 };
      return merged
        .filter((b) => b.type !== 'dossier' && b.type !== 'summary')
        .sort((a, b) => (order[a.type] ?? 1) - (order[b.type] ?? 1));
    }
    return orderPanelBlocks(merged.filter((b) => b.type !== 'summary' || !pendingHere.length));
  }, [panel.data, intentCards, variant, pendingHere.length]);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: panelKey(leadId) });
    void queryClient.invalidateQueries({ queryKey: PENDING_SUMMARIES_KEY });
  }, [queryClient, leadId]);

  const cardCtx: CompanionCtx = {
    surface: ctx.surface,
    providerInstanceId: ctx.providerInstanceId ?? null,
    insert,
    runIntent: (intent, extra) => void run(intent, extra),
    dial: (l) =>
      l.phone
        ? dial({ phone: l.phone, leadId: l.id, name: l.displayName, lead: l, conversationId: l.conversationId ?? null, source: `pane_${ctx.surface}`, surface: ctx.surface })
        : undefined,
    openProducts,
    openTemplate,
    openMessage,
    onMessages: (msgs) => setThread((prev) => [...prev, ...msgs.filter((m) => m.role === 'assistant')].slice(-6)),
    okRateLine: okRateFrom(blocks, locale),
    refresh,
  };

  const sendAsk = async () => {
    const text = ask.trim();
    if (!text) return;
    setAsking(true);
    setAskError(null);
    try {
      const res = await AssistantService.chat({
        text,
        context: {
          leadId,
          conversationId: ctx.conversationId ?? undefined,
          taskId: ctx.taskId ?? undefined,
          surface: ctx.surface,
          intent: ctx.intent ?? undefined,
          messageId: ctx.messageId ?? undefined,
          selection: ctx.selection ?? undefined,
          currentDraft: ctx.currentDraft ?? undefined,
          providerInstanceId: ctx.providerInstanceId ?? undefined,
          clientTurnId: newClientTurnId(),
        },
      });
      setAsk('');
      setThread((prev) => [...prev, ...(res.messages ?? [])].slice(-6));
    } catch (err) {
      setAskError(readableApiErrorMessage(err));
    } finally {
      setAsking(false);
    }
  };

  const name = lead?.displayName || ctx.leadName || '';
  const contextChip = [name, t(SURFACE_LABEL[ctx.surface] ?? 'webCompanion.surface.agent'), ctx.intent ? t(INTENT_LABEL[ctx.intent]) : null]
    .filter(Boolean)
    .join(' · ');
  const stale = panel.isPlaceholderData || (panel.isError && Boolean(panel.data));

  return (
    <Stack gap="sm" data-testid="agent-panel" style={{ minHeight: 0 }}>
      {variant === 'pane' ? (
        <Group justify="space-between" wrap="nowrap" gap={6}>
          <Badge variant="light" color="primary" radius="xl" style={{ textTransform: 'none', maxWidth: '100%' }} title={contextChip}>
            <Text size="xs" truncate>
              {contextChip}
            </Text>
          </Badge>
          <Group gap={4} wrap="nowrap">
            {offline ? (
              <Badge size="sm" color="neutral" variant="outline" style={{ textTransform: 'none' }}>
                {t('webAgent.offline.chip')}
              </Badge>
            ) : null}
            {stale && cachedAt ? (
              <Text size="xs" c="dimmed">
                {t('webAgent.offline.updated', { ago: agoLabel(cachedAt, locale) })}
              </Text>
            ) : null}
            <Tooltip label={t('webCompanion.refresh')}>
              <ActionIcon size="sm" variant="subtle" color="neutral" onClick={refresh} aria-label={t('webCompanion.refresh')}>
                <IconRefresh size={14} />
              </ActionIcon>
            </Tooltip>
            {onClose ? (
              <ActionIcon size="sm" variant="subtle" color="neutral" onClick={onClose} aria-label={t('webCompanion.close')}>
                <IconX size={14} />
              </ActionIcon>
            ) : null}
          </Group>
        </Group>
      ) : null}

      {variant === 'pane'
        ? pendingHere.map((b) => <PendingSummaryCard key={b.noteId || b.autoApplied.noteId} block={b} onApplied={refresh} />)
        : null}

      {panel.isLoading && !panel.data ? (
        <PanelSkeleton />
      ) : panel.isError && !panel.data ? (
        <Stack gap={6} align="flex-start">
          <Text size="sm" c="danger">
            {t('webCompanion.loadFailed')}
          </Text>
          <Button size="xs" variant="light" onClick={() => void panel.refetch()}>
            {t('webAgent.common.retry')}
          </Button>
        </Stack>
      ) : !blocks.length && !lead?.conversationId ? (
        <Text size="sm" c="dimmed">
          {t('webCompanion.empty')}
        </Text>
      ) : null}

      {blocks.map((b, i) => {
        const el = <CompanionBlock key={`${b.type}-${i}`} block={b} ctx={cardCtx} />;
        if (variant === 'lead' && i === 0 && pendingHere.length) {
          return (
            <Stack key="lead-first" gap="sm">
              {el}
              {pendingHere.map((p) => (
                <PendingSummaryCard key={p.noteId || p.autoApplied.noteId} block={p} onApplied={refresh} />
              ))}
            </Stack>
          );
        }
        return el;
      })}

      {running ? (
        <Text size="xs" c="dimmed" role="status">
          {t('webAgent.status.working')}
        </Text>
      ) : null}
      {note ? (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      ) : null}
      {retryReq && !running ? (
        <Button size="compact-xs" variant="light" w="fit-content" onClick={() => void run(retryReq.intent, retryReq)}>
          {t('webAgent.common.retry')}
        </Button>
      ) : null}

      {thread.map((m) => (
        <Stack key={m.id} gap={6}>
          {m.text ? (
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} c={m.role === 'user' ? 'dimmed' : undefined}>
              {m.text}
            </Text>
          ) : null}
          {m.blocks?.map((b, i) => <CompanionBlock key={`${m.id}-${i}`} block={b} ctx={cardCtx} />)}
          {m.meta?.note ? (
            <Text size="xs" c="dimmed">
              {m.meta.note}
            </Text>
          ) : null}
        </Stack>
      ))}

      <Group gap={4} wrap="wrap">
        {FOOTER_INTENTS.map((intent) => (
          <UnstyledButton
            key={intent}
            onClick={() => void run(intent)}
            disabled={running !== null}
            style={{
              padding: '3px 10px',
              borderRadius: 999,
              border: '1px solid var(--color-action-primary-soft)',
              background: 'var(--color-action-primary-faint)',
              color: 'var(--color-action-primary)',
              fontSize: 12,
              fontWeight: 600,
              opacity: running !== null ? 0.6 : undefined,
            }}
          >
            {t(INTENT_LABEL[intent])}
          </UnstyledButton>
        ))}
      </Group>
      <Group gap={4} wrap="nowrap">
        <TextInput
          style={{ flex: 1 }}
          size="xs"
          value={ask}
          onChange={(e) => setAsk(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void sendAsk();
            }
          }}
          placeholder={t('webCompanion.askPlaceholder')}
          aria-label={t('webAgent.pane.askAi')}
          disabled={asking}
        />
        <ActionIcon variant="filled" color="primary" onClick={() => void sendAsk()} loading={asking} disabled={!ask.trim()} aria-label={t('app.send')}>
          <IconSend size={14} />
        </ActionIcon>
      </Group>
      {askError ? (
        <Text size="xs" c="danger" role="alert">
          {askError}
        </Text>
      ) : null}
    </Stack>
  );
}
