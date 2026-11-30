'use client';

/**
 * Pick an approved template when the 24 h window is closed on an official number (`template` block).
 * Send goes through the surface's template picker (inbox) — the server holds `send_whatsapp_template`
 * behind a confirm with the rendered preview and cost note.
 */
import { useState } from 'react';
import { Badge, Button, Radio, Stack, Text } from '@mantine/core';
import { IconTemplate } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { AssistantService, type AssistantBlock } from '@/services/assistant.service';
import { CardShell, type CompanionCtx } from './cardKit';

type TemplateBlock = Extract<AssistantBlock, { type: 'template' }>;

export function TemplateCard({ block, ctx }: { block: TemplateBlock; ctx: CompanionCtx }) {
  const { t } = useT();
  const [picked, setPicked] = useState<string | null>(block.preselectedId ?? block.options[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const opt = block.options.find((o) => o.id === picked);
    if (!opt) return;
    if (ctx.openTemplate) {
      ctx.openTemplate(block.lead, opt.id);
      return;
    }
    // No picker on this surface: ask the agent, which holds the send behind a confirm card.
    setBusy(true);
    try {
      const res = await AssistantService.chat({
        text: t('webCompanion.template.sendAsk', { name: opt.name, lead: block.lead.displayName }),
        context: { leadId: block.lead.id, conversationId: block.lead.conversationId ?? undefined, surface: ctx.surface, intent: 'template' },
      });
      ctx.onMessages?.(res.messages ?? []);
    } finally {
      setBusy(false);
    }
  };
  return (
    <CardShell title={t('webCompanion.template.title')} icon={<IconTemplate size={16} />} testId="agent-template-card">
      {block.windowClosed ? (
        <Text size="xs" c="dimmed">
          {t('webAgent.template.windowClosed')}
        </Text>
      ) : null}
      {!block.options.length ? (
        <Text size="sm" c="dimmed">
          {t('webAgent.template.none')}
        </Text>
      ) : (
        <Radio.Group value={picked} onChange={setPicked}>
          <Stack gap={6}>
            {block.options.map((o) => (
              <Radio
                key={o.id}
                value={o.id}
                label={
                  <Stack gap={0}>
                    <Text size="sm" fw={600}>
                      {o.name} {o.language ? <Badge size="xs" variant="outline">{o.language}</Badge> : null}
                    </Text>
                    <Text size="xs" c="dimmed" lineClamp={3}>
                      {o.preview}
                    </Text>
                  </Stack>
                }
              />
            ))}
          </Stack>
        </Radio.Group>
      )}
      {block.costNote ? (
        <Text size="xs" c="dimmed">
          {block.costNote}
        </Text>
      ) : null}
      {block.options.length ? (
        <Button size="xs" w="fit-content" disabled={!picked} loading={busy} onClick={() => void send()}>
          {t('webCompanion.template.send')}
        </Button>
      ) : null}
    </CardShell>
  );
}
