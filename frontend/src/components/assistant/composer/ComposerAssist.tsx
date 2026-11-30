'use client';

/**
 * Four context-ranked chips above the inbox composer + "⋯" (spec §4.2). Default: What to say · Rate ·
 * Photos · Next. Objection is promoted on a rule match; Template only on an official number with a
 * closed window (the inbox's existing window check, never recomputed here). Improve / Shorter /
 * Translate / Expand live in the overflow and act on the text being typed.
 */
import { Group, Menu, UnstyledButton } from '@mantine/core';
import { IconDots, IconSparkles } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import type { AssistIntent, Signal } from '@/services/assistant.service';

export type ComposerChip = 'reply' | 'rate' | 'photos' | 'next' | 'objection' | 'template' | 'stock' | 'improve' | 'shorter' | 'translate' | 'expand';

const LABEL: Record<ComposerChip, AppKey> = {
  reply: 'webAgent.composer.chip.reply',
  rate: 'webAgent.composer.chip.rate',
  photos: 'webAgent.composer.chip.photos',
  next: 'webAgent.composer.chip.next',
  objection: 'webAgent.composer.chip.objection',
  template: 'webAgent.composer.chip.template',
  stock: 'webCompanion.intent.stock',
  improve: 'webAgent.composer.chip.improve',
  shorter: 'webAgent.composer.chip.shorter',
  translate: 'webAgent.composer.chip.translate',
  expand: 'webAgent.composer.chip.expand',
};

/** Draft rewrites: the reply intent with an instruction about the current text. */
export const REWRITE_INSTRUCTION: Partial<Record<ComposerChip, string>> = {
  improve: 'Improve this reply, keep the meaning.',
  shorter: 'Make this reply shorter.',
  translate: "Translate this reply into the customer's language.",
  expand: 'Expand this reply with one more helpful line.',
};

export const CHIP_INTENT: Record<ComposerChip, AssistIntent | null> = {
  reply: 'reply',
  rate: 'price',
  photos: null,
  next: 'next_step',
  objection: 'objection',
  template: 'template',
  stock: 'stock',
  improve: 'reply',
  shorter: 'reply',
  translate: 'reply',
  expand: 'reply',
};

/** Visible chips (4) and the overflow, ranked from the rule signals of the chat. */
export function rankComposerChips(opts: {
  signals?: Signal[] | null;
  templateAvailable?: boolean;
  aiActive?: boolean;
  hasDraft?: boolean;
}): { visible: ComposerChip[]; overflow: ComposerChip[] } {
  const s = new Set(opts.signals ?? []);
  const ranked: ComposerChip[] = [];
  if (s.has('objection') || s.has('competitor')) ranked.push('objection');
  if (opts.templateAvailable) ranked.push('template');
  if (s.has('price_ask')) ranked.push('rate');
  if (!opts.aiActive) ranked.push('reply');
  ranked.push('rate', 'photos', 'next');
  if (s.has('stock_ask')) ranked.splice(1, 0, 'stock');
  const unique = [...new Set(ranked)];
  const visible = unique.slice(0, 4);
  const rest = unique.slice(4);
  const rewrites: ComposerChip[] = opts.hasDraft ? ['improve', 'shorter', 'translate', 'expand'] : [];
  return { visible, overflow: [...rest, ...rewrites] };
}

export function ComposerAssist({
  signals,
  templateAvailable,
  aiActive,
  currentDraft,
  disabled,
  onChip,
}: {
  signals?: Signal[] | null;
  templateAvailable?: boolean;
  /** Bot is answering this chat: no "what to say" chip. */
  aiActive?: boolean;
  currentDraft?: string;
  disabled?: boolean;
  onChip: (chip: ComposerChip) => void;
}) {
  const { t } = useT();
  const { visible, overflow } = rankComposerChips({ signals, templateAvailable, aiActive, hasDraft: Boolean(currentDraft?.trim()) });
  const chipStyle = {
    padding: '3px 10px',
    borderRadius: 999,
    border: '1px solid var(--color-action-primary-soft)',
    background: 'var(--color-action-primary-faint)',
    color: 'var(--color-action-primary)',
    fontSize: 12,
    fontWeight: 600,
    opacity: disabled ? 0.6 : undefined,
  } as const;
  return (
    <Group gap={4} wrap="nowrap" style={{ overflowX: 'auto' }} role="toolbar" aria-label={t('webAgent.pane.askAi')} data-testid="composer-assist">
      <IconSparkles size={14} color="var(--color-action-primary)" style={{ flexShrink: 0 }} aria-hidden />
      {visible.map((c) => (
        <UnstyledButton key={c} disabled={disabled} onClick={() => onChip(c)} style={chipStyle} data-testid={`composer-chip-${c}`}>
          {t(LABEL[c])}
        </UnstyledButton>
      ))}
      {overflow.length ? (
        <Menu position="top-start" withinPortal shadow="md">
          <Menu.Target>
            <UnstyledButton disabled={disabled} style={chipStyle} aria-label={t('webAgent.composer.more')}>
              <IconDots size={12} />
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            {overflow.map((c) => (
              <Menu.Item key={c} onClick={() => onChip(c)}>
                {t(LABEL[c])}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      ) : null}
    </Group>
  );
}
