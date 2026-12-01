'use client';

/**
 * The next move on a lead (`next` block): one primary action, a short list of alternatives, the
 * "bot answers at" line on a soft-paused chat and up to two similar won / lost leads.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconArrowRight, IconRobot, IconRoute } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  AssistantService,
  type AssistantBlock,
  type AssistIntent,
  type NextAction,
  type SimilarLead,
} from '@/services/assistant.service';
import { SourceChips } from '../SourceChip';
import { agentLinks } from '../links';
import { AskBossButton, CardShell, timeLabel, type CompanionCtx } from './cardKit';

type NextBlock = Extract<AssistantBlock, { type: 'next' }>;

/** Tools a NextAction may name → the companion intent that runs it (no LLM for these). */
const TOOL_INTENT: Record<string, AssistIntent> = {
  price_check: 'price',
  quote_draft: 'price',
  call_prep: 'call_prep',
  send_template_pick: 'template',
  schedule_followup: 'follow_up',
  lead_timeline: 'timeline',
  stock_lookup: 'stock',
  coach: 'coach',
  draft_reply: 'reply',
  objection_help: 'objection',
};

const KIND_INTENT: Partial<Record<NextAction['kind'], AssistIntent>> = {
  reply: 'reply',
  quote: 'price',
  follow_up: 'follow_up',
  template: 'template',
};

const OUTBOUND: Record<string, AppKey> = {
  call: 'webCompanion.next.outbound.call',
  visit: 'webCompanion.next.outbound.visit',
  quote: 'webCompanion.next.outbound.quote',
  message: 'webCompanion.next.outbound.message',
};

export function similarLine(s: SimilarLead, t: AppT): string {
  if (s.outcome === 'lost') return t('webCompanion.next.similarLost', { name: s.displayName });
  const how = s.lastOutboundKind && OUTBOUND[s.lastOutboundKind] ? t(OUTBOUND[s.lastOutboundKind]) : '';
  if (s.daysToWin !== null && s.daysToWin !== undefined) {
    return how
      ? t('webCompanion.next.similarWonAfter', { name: s.displayName, days: s.daysToWin, how })
      : t('webCompanion.next.similarWon', { name: s.displayName, days: s.daysToWin });
  }
  return t('webCompanion.next.similarWonPlain', { name: s.displayName });
}

export function useRunNextAction(block: { lead: NextBlock['lead'] }, ctx: CompanionCtx) {
  const router = useRouter();
  const { t } = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (a: NextAction) => {
    const lead = block.lead;
    if (a.open) {
      const href =
        a.open.target === 'chat'
          ? agentLinks.chat(a.open.id)
          : a.open.target === 'lead'
            ? agentLinks.lead(a.open.id)
            : a.open.target === 'task'
              ? agentLinks.task(a.open.id)
              : `/dashboard/proformas?open=${encodeURIComponent(a.open.id)}`;
      router.push(href);
      return;
    }
    if (a.kind === 'call') return ctx.dial?.(lead);
    if (a.kind === 'send_products') return ctx.openProducts ? ctx.openProducts(lead) : ctx.runIntent?.('products');
    if (a.kind === 'wait' || a.kind === 'let_bot') return;
    if (a.kind === 'stage' || a.kind === 'visit') return router.push(agentLinks.lead(lead.id));
    const intent = (a.run && TOOL_INTENT[a.run.tool]) || KIND_INTENT[a.kind];
    if (intent && ctx.runIntent) return ctx.runIntent(intent);
    if (a.run) {
      // A tool without a companion endpoint: one agent turn about this lead.
      setBusy(a.id);
      try {
        const res = await AssistantService.chat({ text: a.label, context: { leadId: lead.id, conversationId: lead.conversationId ?? undefined, surface: ctx.surface } });
        ctx.onMessages?.(res.messages ?? []);
      } catch (err) {
        notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
      } finally {
        setBusy(null);
      }
      return;
    }
    notifications.show({ color: 'info', message: t('webCompanion.next.openLead') });
    router.push(agentLinks.lead(lead.id));
  };
  return { run, busy };
}

export function NextActionsCard({ block, ctx }: { block: NextBlock; ctx: CompanionCtx }) {
  const { t, locale } = useT();
  const [showAlt, setShowAlt] = useState(false);
  const { run, busy } = useRunNextAction(block, ctx);
  const p = block.primary;
  const nothing = !p || p.kind === 'wait';

  return (
    <CardShell title={t('webCompanion.next.title')} icon={<IconRoute size={16} />} testId="agent-next-card">
      {block.botAnswersAt ? (
        <Group gap={6} wrap="nowrap">
          <IconRobot size={14} />
          <Text size="sm">{t('webAgent.next.botAnswersAt', { time: timeLabel(block.botAnswersAt, locale) })}</Text>
        </Group>
      ) : null}
      {nothing ? (
        <Text size="sm" c="dimmed">
          {p?.label || t('webAgent.next.nothingUrgent')}
        </Text>
      ) : (
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {p.label}
          </Text>
          <Group gap={6}>
            {p.kind === 'ask_boss' ? (
              <AskBossButton lead={block.lead} prefill={`${block.lead.displayName}: ${p.label}${p.why ? ` — ${p.why}` : ''}`} size="sm" />
            ) : (
              <Button size="xs" rightSection={<IconArrowRight size={14} />} loading={busy === p.id} onClick={() => void run(p)}>
                {p.kind === 'reply' ? t('webAgent.next.replyNow') : p.label}
              </Button>
            )}
          </Group>
          <SourceChips sources={p.sources} leadId={block.lead.id} why={p.why} onOpenMessage={ctx.openMessage} />
        </Stack>
      )}
      {block.alternatives?.length ? (
        <>
          <UnstyledButton onClick={() => setShowAlt((v) => !v)} aria-expanded={showAlt}>
            <Text size="xs" c="dimmed" td="underline">
              {t('webCompanion.next.alternatives', { n: block.alternatives.length })}
            </Text>
          </UnstyledButton>
          <Collapse expanded={showAlt}>
            <Stack gap={4}>
              {block.alternatives.map((a) => (
                <Group key={a.id} justify="space-between" wrap="nowrap" gap={6}>
                  <Text size="sm" style={{ minWidth: 0 }} lineClamp={2}>
                    {a.label}
                  </Text>
                  {a.kind === 'ask_boss' ? (
                    <AskBossButton lead={block.lead} prefill={`${block.lead.displayName}: ${a.label}`} />
                  ) : a.kind === 'wait' || a.kind === 'let_bot' ? null : (
                    <Button size="compact-xs" variant="light" loading={busy === a.id} onClick={() => void run(a)}>
                      {t('webCompanion.next.do')}
                    </Button>
                  )}
                </Group>
              ))}
            </Stack>
          </Collapse>
        </>
      ) : null}
      {block.similar?.length ? (
        <Stack gap={2}>
          {block.similar.slice(0, 2).map((s) => (
            <Text key={s.leadId} size="xs" c="dimmed">
              {t('webAgent.next.similar', { text: similarLine(s, t) })}
            </Text>
          ))}
        </Stack>
      ) : null}
    </CardShell>
  );
}
