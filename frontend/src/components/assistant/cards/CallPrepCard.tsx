'use client';

/**
 * Before a call (`prep` block). Empty sections collapse (no facts → goal + questions only). Talking
 * points come only from the nightly batch or an explicit "Write it" tap.
 */
import { useState } from 'react';
import { Button, List, Stack, Text } from '@mantine/core';
import { IconPhoneCall } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { AssistantService, type AssistantBlock } from '@/services/assistant.service';
import { SourceChips } from '../SourceChip';
import { CardShell, dayLabel, money, type CompanionCtx } from './cardKit';

type PrepBlock = Extract<AssistantBlock, { type: 'prep' }>;

function Section({ title, items }: { title: string; items?: string[] | null }) {
  if (!items?.length) return null;
  return (
    <Stack gap={2}>
      <Text size="xs" fw={700} c="dimmed" tt="uppercase">
        {title}
      </Text>
      <List size="sm" spacing={2}>
        {items.map((s, i) => (
          <List.Item key={i}>{s}</List.Item>
        ))}
      </List>
    </Stack>
  );
}

export function CallPrepCard({ block: initial, ctx, compact }: { block: PrepBlock; ctx: CompanionCtx; compact?: boolean }) {
  const { t, locale } = useT();
  const [block, setBlock] = useState(initial);
  const [writing, setWriting] = useState(false);
  const writeIt = async () => {
    setWriting(true);
    try {
      const res = await AssistantService.callPrep({ leadId: block.lead.id, withTalkingPoints: true });
      const next = res.blocks.find((b): b is PrepBlock => b.type === 'prep');
      if (next) setBlock(next);
    } catch {
      /* keep the rule prep */
    } finally {
      setWriting(false);
    }
  };
  return (
    <CardShell title={t('webCompanion.prep.title')} icon={<IconPhoneCall size={16} />} testId="agent-prep-card">
      {block.goal ? (
        <Text size="sm" fw={600}>
          {t('webAgent.prep.goal')}: {block.goal}
        </Text>
      ) : null}
      {block.promise ? (
        <Text size="sm">
          {t('webCompanion.prep.promise', { text: block.promise.text, date: dayLabel(block.promise.dueAt, locale) })}
        </Text>
      ) : null}
      {block.quote ? (
        <Text size="sm">
          {t('webCompanion.prep.quote', { number: block.quote.number || '', total: money(block.quote.total, block.quote.currency || 'INR', locale) })}
        </Text>
      ) : null}
      {!compact ? (
        <>
          <Section title={t('webCompanion.prep.facts')} items={block.facts} />
          <Section title={t('webAgent.prep.objections')} items={block.objections} />
          <Section title={t('webAgent.prep.questions')} items={block.questions} />
          {block.priceBand ? <Text size="xs">{t('webCompanion.prep.priceBand', { band: block.priceBand })}</Text> : null}
          {block.bestWindow ? <Text size="xs" c="dimmed">{t('webCompanion.prep.bestWindow', { time: block.bestWindow })}</Text> : null}
          {block.talkingPoints?.length ? (
            <Section title={t('webAgent.prep.talkingPoints')} items={block.talkingPoints} />
          ) : (
            <Button size="compact-xs" variant="subtle" w="fit-content" loading={writing} onClick={() => void writeIt()}>
              {t('webAgent.prep.writeIt')}
            </Button>
          )}
          <SourceChips sources={block.sources} leadId={block.lead.id} onOpenMessage={ctx.openMessage} />
        </>
      ) : null}
    </CardShell>
  );
}
