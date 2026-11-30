'use client';

/**
 * A reply draft (spec §3.5 `draft`, rule 15): Send | Edit | Ask the boss. Nothing is sent without the
 * Send tap. A number in the text is highlighted; "Include rate" only appears when `price_check` said
 * `ok` for the rate. A failed send keeps the text and shows "Not sent · Retry".
 */
import { useEffect, useMemo, useState } from 'react';
import { Button, Group, SegmentedControl, Text, Textarea } from '@mantine/core';
import { IconPencil, IconSend, IconSparkles } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import { AssistantService, type AssistantBlock, type DraftVariantLabel } from '@/services/assistant.service';
import { SourceChips } from '../SourceChip';
import { AskBossButton, CardShell, numberRuns, sendAsMember, type CompanionCtx } from './cardKit';
import { tapSound } from '../sounds';

type DraftBlock = Extract<AssistantBlock, { type: 'draft' }>;

const VARIANT_LABEL: Record<DraftVariantLabel, AppKey> = {
  suggested: 'webCompanion.draft.variant.suggested',
  shorter: 'webCompanion.draft.variant.shorter',
  softer: 'webCompanion.draft.variant.softer',
  firmer: 'webCompanion.draft.variant.firmer',
  translated: 'webCompanion.draft.variant.translated',
  expanded: 'webCompanion.draft.variant.expanded',
};

export function HighlightNumbers({ text }: { text: string }) {
  return (
    <>
      {numberRuns(text).map((r, i) =>
        r.number ? (
          <mark key={i} style={{ background: 'var(--color-money-bg)', color: 'var(--color-money-fg)', borderRadius: 3, padding: '0 2px' }}>
            {r.text}
          </mark>
        ) : (
          <span key={i}>{r.text}</span>
        ),
      )}
    </>
  );
}

/** What the confirm of a draft hold did: sent, failed (executor / not available) or expired (no done block). */
export function holdResult(messages: Array<{ blocks?: AssistantBlock[] | null }>): 'sent' | 'failed' | 'expired' {
  const done = messages.flatMap((m) => m.blocks ?? []).filter((b): b is Extract<AssistantBlock, { type: 'done' }> => b.type === 'done');
  if (done.some((b) => b.ok === true)) return 'sent';
  return done.length ? 'failed' : 'expired';
}

export function DraftCard({ block, ctx, initialText }: { block: DraftBlock; ctx: CompanionCtx; initialText?: string }) {
  const { t } = useT();
  const variants = block.variants?.length ? block.variants : [];
  const [variantId, setVariantId] = useState(variants[0]?.id ?? '');
  const original = variants.find((v) => v.id === variantId)?.text ?? initialText ?? '';
  const [text, setText] = useState(initialText ?? original);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sent, setSent] = useState(block.resolved === 'confirmed' || block.resolved === 'edited');
  // The server hold was used (confirmed / failed / cancelled): a retry sends as the member.
  const [holdGone, setHoldGone] = useState(Boolean(block.resolved));

  useEffect(() => {
    if (initialText === undefined) setText(variants.find((v) => v.id === variantId)?.text ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variantId, block.cacheKey]);

  const hasNumber = useMemo(() => numberRuns(text).some((r) => r.number), [text]);
  const providerInstanceId = ctx.providerInstanceId ?? block.providerInstanceId ?? null;

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    tapSound('commit');
    setSending(true);
    setFailed(false);
    try {
      if (block.actionId && !holdGone && body === original.trim()) {
        // A chat-turn draft is held server-side: Send runs it through the hold. The server answers 200
        // either way: only a `done` ok:true block means the message went out.
        const res = await AssistantService.confirmAction(block.actionId);
        const out = res.messages ?? [];
        ctx.onMessages?.(out);
        setHoldGone(true);
        const result = holdResult(out);
        if (result === 'failed') {
          setFailed(true);
          return;
        }
        if (result === 'expired') {
          // The hold ran out (1 h): send the visible text as the member instead.
          ctx.onMessages?.(await sendAsMember(block.lead, body, providerInstanceId, ctx.surface));
        }
      } else {
        const msgs = await sendAsMember(block.lead, body, providerInstanceId, ctx.surface);
        // The edited text went out: drop the hold without a "Cancelled" line.
        if (block.actionId && !holdGone) void AssistantService.cancelAction(block.actionId, { edited: true }).catch(() => undefined);
        setHoldGone(true);
        ctx.onMessages?.(msgs);
      }
      setSent(true);
      notifications.show({ color: 'success', message: t('webAgent.replyDraft.sent', { name: block.lead.displayName }) });
      void AssistantService.event({ type: 'suggestion', suggestionId: block.cacheKey, result: body === original.trim() ? 'acted' : 'edited', surface: ctx.surface }).catch(() => undefined);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  const edit = () => {
    if (ctx.insert) {
      ctx.insert(text);
      void AssistantService.event({ type: 'suggestion', suggestionId: block.cacheKey, result: 'edited', surface: ctx.surface }).catch(() => undefined);
    }
  };

  const rateLine = ctx.okRateLine || null;

  return (
    <CardShell title={t('webCompanion.draft.title')} icon={<IconSparkles size={16} />} testId="agent-draft-card">
      {variants.length > 1 ? (
        <SegmentedControl
          size="xs"
          value={variantId}
          onChange={setVariantId}
          data={variants.map((v) => ({ value: v.id, label: t(VARIANT_LABEL[v.label] ?? 'webCompanion.draft.variant.suggested') }))}
        />
      ) : null}
      <Textarea
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        autosize
        minRows={2}
        maxRows={8}
        disabled={sending || sent}
        aria-label={t('webCompanion.draft.title')}
      />
      {hasNumber ? (
        <Text size="xs" c="dimmed">
          {t('webAgent.draft.hasNumber')}: <HighlightNumbers text={text} />
        </Text>
      ) : null}
      {failed ? (
        <Text size="sm" c="danger" role="alert">
          {t('webAgent.draft.notSent')}
        </Text>
      ) : null}
      <Group gap={6} wrap="wrap">
        <Button
          size="xs"
          color="success"
          leftSection={<IconSend size={14} />}
          loading={sending}
          disabled={!text.trim() || sent || !block.lead.conversationId}
          onClick={() => void send()}
        >
          {sent ? t('webCompanion.sent') : failed ? t('webAgent.common.retry') : t('webAgent.draft.send')}
        </Button>
        {ctx.insert ? (
          <Button size="xs" variant="light" leftSection={<IconPencil size={14} />} onClick={edit} disabled={sent}>
            {t('webAgent.draft.edit')}
          </Button>
        ) : null}
        {rateLine && !text.includes(rateLine) ? (
          <Button size="xs" variant="subtle" onClick={() => setText((v) => `${v.trimEnd()} ${rateLine}`)} disabled={sent}>
            {t('webAgent.draft.includeRate')}
          </Button>
        ) : null}
        <AskBossButton lead={block.lead} prefill={t('webCompanion.askBoss.draftPrefill', { name: block.lead.displayName, text })} label={t('webAgent.draft.askBoss')} />
      </Group>
      <SourceChips sources={block.sources} leadId={block.lead.id} why={block.why} onOpenMessage={ctx.openMessage} />
    </CardShell>
  );
}
