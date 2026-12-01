'use client';

/**
 * A proforma draft (`quote` block): the real preview on top, then Confirm (create → PDF → send under one
 * approval). Confirm stays disabled until the preview has loaded once; `needs_approval` offers Ask boss
 * instead. A later failure shows "Created PI … — PDF / send failed" with Retry send (missing steps only).
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Group, Image, Loader, Stack, Table, Text } from '@mantine/core';
import { IconFileInvoice, IconSend } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { AssistantService, type AssistantBlock, type AssistantMessage } from '@/services/assistant.service';
import { AskBossButton, CardShell, dayLabel, money, type CompanionCtx } from './cardKit';
import { tapSound } from '../sounds';

type QuoteBlock = Extract<AssistantBlock, { type: 'quote' }>;

/** The updated quote block from a confirm reply (same hold), if any. */
export function quoteFromMessages(messages: AssistantMessage[], actionId?: string | null): QuoteBlock | null {
  for (const m of messages) {
    for (const b of m.blocks ?? []) {
      if (b.type === 'quote' && (!actionId || b.actionId === actionId)) return b;
    }
  }
  return null;
}

export function QuoteCard({ block: initial, ctx }: { block: QuoteBlock; ctx: CompanionCtx }) {
  const { t, locale } = useT();
  const router = useRouter();
  const [block, setBlock] = useState(initial);
  const [loaded, setLoaded] = useState(!initial.preview);
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null);
  const d = block.draft;
  const preview = block.preview;
  const done = block.resolved === 'confirmed' || block.resolved === 'cancelled';

  const confirm = async () => {
    if (!block.actionId) return;
    tapSound('commit');
    setBusy('confirm');
    try {
      const res = await AssistantService.confirmAction(block.actionId);
      const next = quoteFromMessages(res.messages ?? [], block.actionId);
      setBlock(next ?? { ...block, resolved: 'confirmed' });
      ctx.onMessages?.(res.messages ?? []);
      if (!next || next.resolved === 'confirmed') {
        void AssistantService.event({ type: 'quote_sent', leadId: block.lead.id, proformaId: next?.proformaId ?? block.proformaId ?? undefined, surface: ctx.surface }).catch(() => undefined);
      }
    } catch (err) {
      notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (!block.actionId) return;
    setBusy('cancel');
    try {
      const res = await AssistantService.cancelAction(block.actionId);
      setBlock({ ...block, resolved: 'cancelled' });
      ctx.onMessages?.(res.messages ?? []);
    } catch (err) {
      notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const editHref = block.proformaId
    ? `/dashboard/proformas?open=${encodeURIComponent(block.proformaId)}`
    : block.actionId
      ? `/dashboard/proformas?draft=${encodeURIComponent(block.actionId)}`
      : '/dashboard/proformas';

  return (
    <CardShell
      title={t('webCompanion.quote.title', { name: block.lead.displayName })}
      icon={<IconFileInvoice size={16} />}
      right={
        block.resolved ? (
          <Badge size="sm" variant="light" color={block.resolved === 'confirmed' ? 'success' : block.resolved === 'cancelled' ? 'neutral' : 'danger'} style={{ textTransform: 'none' }}>
            {t(`webCompanion.quote.resolved.${block.resolved}` as 'webCompanion.quote.resolved.confirmed')}
          </Badge>
        ) : null
      }
      testId="agent-quote-card"
    >
      {preview ? (
        <Stack gap={4}>
          <Text size="xs" c="dimmed" fw={700}>
            {t('webAgent.quote.preview')}
          </Text>
          {!loaded ? (
            <Group gap={6}>
              <Loader size="xs" />
              <Text size="xs" c="dimmed">
                {t('webAgent.quote.previewLoading')}
              </Text>
            </Group>
          ) : null}
          {preview.imageUrl ? (
            <Image src={preview.imageUrl} alt={t('webAgent.quote.preview')} radius="sm" onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />
          ) : preview.html ? (
            <iframe
              title={t('webAgent.quote.preview')}
              srcDoc={preview.html}
              sandbox=""
              onLoad={() => setLoaded(true)}
              style={{ width: '100%', height: 320, border: '1px solid var(--color-border-default)', borderRadius: 6, background: 'var(--color-bg-card)' }}
            />
          ) : preview.pdfUrl ? (
            <iframe
              title={t('webAgent.quote.preview')}
              src={preview.pdfUrl}
              onLoad={() => setLoaded(true)}
              style={{ width: '100%', height: 320, border: '1px solid var(--color-border-default)', borderRadius: 6 }}
            />
          ) : null}
        </Stack>
      ) : null}
      <Table withRowBorders={false} verticalSpacing={2} horizontalSpacing={4} fz="xs">
        <Table.Tbody>
          {d.items.map((it, i) => (
            <Table.Tr key={`${it.name}-${i}`}>
              <Table.Td>{it.name}</Table.Td>
              <Table.Td ta="right">
                {it.qty} {it.unit || ''}
              </Table.Td>
              <Table.Td ta="right">{money(it.rate, d.currency, locale)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Group justify="space-between" gap={6}>
        <Text size="xs" c="dimmed">
          {[d.firmName, d.buyerName, d.buyerGstin, d.hsn ? `HSN ${d.hsn}` : null].filter(Boolean).join(' · ')}
        </Text>
        <Text size="sm" fw={700}>
          {t('webCompanion.quote.total', { amount: money(d.total, d.currency, locale) })}
        </Text>
      </Group>
      {d.validUntil ? (
        <Text size="xs" c="dimmed">
          {t('webCompanion.quote.validUntil', { date: dayLabel(d.validUntil, locale) })}
        </Text>
      ) : null}
      {block.resolved === 'partial' || block.resolved === 'failed' ? (
        <Text size="sm" c="danger" role="alert">
          {t('webAgent.quote.partial', { number: block.proformaId ? `#${block.proformaId.slice(0, 8)}` : '' })}
        </Text>
      ) : null}
      {!done ? (
        <Group gap={6} wrap="wrap">
          {block.verdict === 'needs_approval' ? (
            <>
              <Text size="xs" c="dimmed">
                {t('webCompanion.quote.needsApproval')}
              </Text>
              <AskBossButton
                lead={block.lead}
                prefill={`${block.lead.displayName}: ${d.items.map((it) => `${it.name} ${it.qty} ${it.unit || ''} @ ${money(it.rate, d.currency, locale)}`).join('; ')}`}
              />
            </>
          ) : block.actionId ? (
            <Button
              size="xs"
              color="success"
              leftSection={<IconSend size={14} />}
              loading={busy === 'confirm'}
              disabled={!loaded || busy !== null}
              onClick={() => void confirm()}
            >
              {block.resolved === 'partial' || block.resolved === 'failed' ? t('webAgent.quote.retrySend') : t('webAgent.quote.confirmSend')}
            </Button>
          ) : null}
          <Button size="xs" variant="light" onClick={() => router.push(editHref)}>
            {t('webAgent.quote.editInProforma')}
          </Button>
          {block.actionId && !block.resolved ? (
            <Button size="xs" variant="subtle" color="neutral" loading={busy === 'cancel'} disabled={busy !== null} onClick={() => void cancel()}>
              {t('app.cancel')}
            </Button>
          ) : null}
        </Group>
      ) : block.pdfUrl ? (
        <Button size="xs" variant="subtle" component="a" href={block.pdfUrl} target="_blank" rel="noreferrer" w="fit-content">
          {t('webCompanion.quote.openPdf')}
        </Button>
      ) : null}
    </CardShell>
  );
}
