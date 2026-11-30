'use client';

/**
 * Renders one companion block (spec §3.5) with the surface's `CompanionCtx`. AssistantBlocks delegates
 * every companion type here, so the agent thread, the AI pane, the lead page and Tasks share one look.
 */
import { List, Stack, Text } from '@mantine/core';
import { IconLock, IconUserCircle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AssistantBlock, AssistantBlockType } from '@/services/assistant.service';
import { CardShell, type CompanionCtx } from './cardKit';
import { NextActionsCard } from './NextActionsCard';
import { HandoffCard } from './HandoffCard';
import { CoachCard } from './CoachCard';
import { ObjectionCard } from './ObjectionCard';
import { PricingCard, okRateLine } from './PricingCard';
import { QuoteCard } from './QuoteCard';
import { TemplateCard } from './TemplateCard';
import { TimelineCard } from './TimelineCard';
import { CallPrepCard } from './CallPrepCard';
import { CallSummaryCard } from './CallSummaryCard';
import { DraftCard } from './DraftCard';
import { StockCard } from './StockCard';
import { StepsTrail } from './StepsTrail';

export const COMPANION_TYPES: ReadonlySet<AssistantBlockType> = new Set<AssistantBlockType>([
  'dossier',
  'handoff',
  'next',
  'coach',
  'objection',
  'pricing',
  'quote',
  'prep',
  'summary',
  'template',
  'timeline',
  'draft',
  'stock',
  'steps',
  'coaching',
]);

export function isCompanionBlock(b: AssistantBlock): boolean {
  return COMPANION_TYPES.has(b.type);
}

/** Pane order (spec §4.3): pending summary → handoff → next → draft → coach → pricing/quote → prep → timeline. */
const ORDER: Partial<Record<AssistantBlockType, number>> = {
  summary: 0,
  handoff: 1,
  next: 2,
  draft: 3,
  coach: 4,
  objection: 5,
  pricing: 6,
  quote: 7,
  template: 8,
  stock: 9,
  prep: 10,
  dossier: 11,
  timeline: 12,
  chips: 13,
  done: 14,
};

export function orderPanelBlocks(blocks: AssistantBlock[]): AssistantBlock[] {
  return blocks
    .map((b, i) => ({ b, i }))
    .sort((x, y) => (ORDER[x.b.type] ?? 50) - (ORDER[y.b.type] ?? 50) || x.i - y.i)
    .map((x) => x.b);
}

/** Rate line a draft may include, from any ok pricing block among `blocks`. */
export function okRateFrom(blocks: AssistantBlock[], locale: string): string | null {
  for (const b of blocks) if (b.type === 'pricing') return okRateLine(b, locale);
  return null;
}

function DossierCard({ block }: { block: Extract<AssistantBlock, { type: 'dossier' }> }) {
  const { t } = useT();
  const p = block.pack;
  const wants = [p?.wants?.productInterest, ...(p?.wants?.products ?? []), p?.wants?.qtyText, p?.wants?.budgetText, p?.wants?.city, p?.wants?.timeline]
    .filter(Boolean)
    .join(' · ');
  const summary = p?.memory?.summary;
  if (!summary && !wants && !p?.memory?.facts?.length) return null;
  return (
    <CardShell title={t('webCompanion.dossier.title', { name: block.lead.displayName })} icon={<IconUserCircle size={16} />} testId="agent-dossier-card">
      {summary ? (
        <Text size="sm" lineClamp={6} style={{ whiteSpace: 'pre-wrap' }}>
          {summary}
        </Text>
      ) : null}
      {wants ? (
        <Text size="xs" c="dimmed">
          {t('webCompanion.dossier.wants', { text: wants })}
        </Text>
      ) : null}
      {p?.memory?.facts?.length ? (
        <List size="xs" spacing={0}>
          {p.memory.facts.slice(0, 6).map((f, i) => (
            <List.Item key={i}>{f}</List.Item>
          ))}
        </List>
      ) : null}
    </CardShell>
  );
}

export function CompanionBlock({ block, ctx }: { block: AssistantBlock; ctx: CompanionCtx }) {
  const { t } = useT();
  switch (block.type) {
    case 'dossier':
      return <DossierCard block={block} />;
    case 'handoff':
      return <HandoffCard block={block} ctx={ctx} />;
    case 'next':
      return <NextActionsCard block={block} ctx={ctx} />;
    case 'coach':
      return <CoachCard block={block} ctx={ctx} />;
    case 'objection':
      return <ObjectionCard block={block} ctx={ctx} />;
    case 'pricing':
      return <PricingCard block={block} ctx={ctx} />;
    case 'quote':
      return <QuoteCard block={block} ctx={ctx} />;
    case 'template':
      // Hidden on an open window (the server also never sends one there).
      return block.windowClosed ? <TemplateCard block={block} ctx={ctx} /> : null;
    case 'timeline':
      return <TimelineCard block={block} ctx={ctx} />;
    case 'prep':
      return <CallPrepCard block={block} ctx={ctx} />;
    case 'summary':
      return <CallSummaryCard block={block} ctx={ctx} />;
    case 'draft':
      return <DraftCard block={block} ctx={ctx} />;
    case 'stock':
      return <StockCard block={block} />;
    case 'steps':
      return <StepsTrail block={block} />;
    case 'coaching':
      return (
        <CardShell title={t('webCompanion.coaching.title')} icon={<IconLock size={16} />} tone="muted">
          <Stack gap={2}>
            {block.lines.map((l, i) => (
              <Text key={i} size="sm">
                {l}
              </Text>
            ))}
          </Stack>
        </CardShell>
      );
    default:
      return null;
  }
}
