'use client';

import React, { useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Collapse,
  Group,
  Loader,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconEye, IconInfoCircle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  BRAIN_V3_REVIEW_KEY,
  BrainV3ReviewService,
  PAIR_PATTERNS,
  type PairChoice,
  type ReviewPair,
  type TallyRow,
} from '@/services/brain-v3-review.service';

type Filter = 'todo' | 'voted' | 'all';
type T = ReturnType<typeof useT>['t'];

const KNOWN = new Set<string>(['all', ...PAIR_PATTERNS]);
function patternLabel(t: T, p: string): string {
  return KNOWN.has(p) ? t(`webBrainV3Review.pattern.${p}` as 'webBrainV3Review.pattern.all') : p;
}

const edgeColor = (e: number | null) => (e == null ? 'neutral' : e > 10 ? 'success' : e < -10 ? 'danger' : 'warning');

/**
 * Automation → Compare replies (chat brain v3, P6). For real customer turns: the reply today's AI (or
 * a person) sent and the new AI's draft, side by side in an order fixed per person and not labelled.
 * The owner or a manager picks the better one; which side was which shows only after the vote.
 */
export default function AiComparePage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>('todo');
  const [pattern, setPattern] = useState<string | null>(null);
  const [limit, setLimit] = useState(10);

  const tally = useQuery({ queryKey: [...BRAIN_V3_REVIEW_KEY, 'tally'], queryFn: BrainV3ReviewService.tally });
  const pairs = useQuery({
    queryKey: [...BRAIN_V3_REVIEW_KEY, 'pairs', filter, pattern, limit],
    queryFn: () => BrainV3ReviewService.pairs({ filter, pattern, limit }),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: BRAIN_V3_REVIEW_KEY });

  if (tally.isLoading || pairs.isLoading) {
    return (
      <Box p="md">
        <Group gap="sm">
          <Loader size="sm" />
          <Text c="dimmed">{t('webBrainV3Review.page.loading')}</Text>
        </Group>
      </Box>
    );
  }
  if (tally.isError || pairs.isError) {
    const err = tally.error || pairs.error;
    return (
      <Box p="md">
        <Alert color="danger" variant="light" title={t('webBrainV3Review.page.loadError')}>
          <Stack gap="xs">
            <Text size="sm">{err ? readableApiErrorMessage(err) : ''}</Text>
            <Button size="xs" variant="light" w="fit-content" onClick={refresh}>
              {t('webBrainV3Review.page.retry')}
            </Button>
          </Stack>
        </Alert>
      </Box>
    );
  }

  const page = pairs.data!;
  const rows = tally.data?.rows ?? [];

  return (
    <Box p="md" maw={1200}>
      <Stack gap="lg">
        <div>
          <Group gap="xs">
            <IconEye size={20} />
            <Title order={3}>{t('webBrainV3Review.page.title')}</Title>
          </Group>
          <Text size="sm" c="dimmed" mt={4} maw={780}>
            {t('webBrainV3Review.page.intro')}
          </Text>
        </div>

        <TallyCard rows={rows} voters={tally.data?.voters ?? 0} onPattern={(p) => { setPattern(p === 'all' ? null : p); setLimit(10); }} />

        <Group justify="space-between" wrap="wrap" gap="sm">
          <SegmentedControl
            value={filter}
            onChange={(v) => { setFilter(v as Filter); setLimit(10); }}
            data={[
              { value: 'todo', label: t('webBrainV3Review.filter.todo') },
              { value: 'voted', label: t('webBrainV3Review.filter.voted') },
              { value: 'all', label: t('webBrainV3Review.filter.all') },
            ]}
          />
          <Group gap="sm">
            <Text size="sm" c="dimmed">
              {t('webBrainV3Review.progress', { voted: page.votedByYou, total: page.total })}
            </Text>
            <Select
              w={220}
              clearable
              placeholder={t('webBrainV3Review.filter.anyPattern')}
              value={pattern}
              onChange={(v) => { setPattern(v); setLimit(10); }}
              data={PAIR_PATTERNS.map((p) => ({ value: p, label: patternLabel(t, p) }))}
              aria-label={t('webBrainV3Review.filter.pattern')}
            />
          </Group>
        </Group>

        {page.pairs.length === 0 ? (
          <Card withBorder radius="md" p="lg">
            <Text fw={600}>{t(page.total ? 'webBrainV3Review.empty.doneTitle' : 'webBrainV3Review.empty.title')}</Text>
            <Text size="sm" c="dimmed" mt={4} maw={720}>
              {t(page.total ? 'webBrainV3Review.empty.doneBody' : 'webBrainV3Review.empty.body')}
            </Text>
          </Card>
        ) : (
          <Stack gap="md">
            {page.pairs.map((p) => (
              <PairCard key={p.id} pair={p} onVoted={refresh} />
            ))}
            {page.hasMore && (
              <Button variant="light" w="fit-content" onClick={() => setLimit((n) => n + 10)}>
                {t('webBrainV3Review.more')}
              </Button>
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  );
}

function TallyCard({ rows, voters, onPattern }: { rows: TallyRow[]; voters: number; onPattern: (p: string) => void }) {
  const { t } = useT();
  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" mb="sm" wrap="wrap">
        <Text fw={600}>{t('webBrainV3Review.tally.title')}</Text>
        <Text size="sm" c="dimmed">{t('webBrainV3Review.tally.voters', { n: voters })}</Text>
      </Group>
      {rows.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webBrainV3Review.tally.empty')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={640}>
          <Table striped highlightOnHover verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webBrainV3Review.tally.pattern')}</Table.Th>
                <Table.Th ta="right">{t('webBrainV3Review.tally.pairs')}</Table.Th>
                <Table.Th ta="right">{t('webBrainV3Review.tally.votes')}</Table.Th>
                <Table.Th ta="right">{t('webBrainV3Review.tally.v3')}</Table.Th>
                <Table.Th ta="right">{t('webBrainV3Review.tally.old')}</Table.Th>
                <Table.Th ta="right">{t('webBrainV3Review.tally.bothFine')}</Table.Th>
                <Table.Th ta="right">{t('webBrainV3Review.tally.bothBad')}</Table.Th>
                <Table.Th ta="right">{t('webBrainV3Review.tally.edge')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.pattern} style={{ cursor: 'pointer' }} onClick={() => onPattern(r.pattern)}>
                  <Table.Td fw={r.pattern === 'all' ? 600 : undefined}>{patternLabel(t, r.pattern)}</Table.Td>
                  <Table.Td ta="right">{r.pairs}</Table.Td>
                  <Table.Td ta="right">{r.votes}</Table.Td>
                  <Table.Td ta="right">{r.v3}</Table.Td>
                  <Table.Td ta="right">{r.old}</Table.Td>
                  <Table.Td ta="right">{r.bothFine}</Table.Td>
                  <Table.Td ta="right">{r.bothBad}</Table.Td>
                  <Table.Td ta="right">
                    <Badge variant="light" color={edgeColor(r.v3Edge)}>
                      {r.v3Edge == null ? '–' : `${r.v3Edge > 0 ? '+' : ''}${r.v3Edge}`}
                    </Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Text size="xs" c="dimmed" mt="xs">{t('webBrainV3Review.tally.edgeHelp')}</Text>
    </Card>
  );
}

function PairCard({ pair, onVoted }: { pair: ReviewPair; onVoted: () => void }) {
  const { t } = useT();
  const [showContext, setShowContext] = useState(false);
  const [note, setNote] = useState(pair.vote?.note ?? '');
  const [saving, setSaving] = useState<PairChoice | null>(null);

  const vote = async (choice: PairChoice) => {
    setSaving(choice);
    try {
      await BrainV3ReviewService.vote(pair.id, choice, note);
      notifications.show({ color: 'success', message: t('webBrainV3Review.vote.saved') });
      onVoted();
    } catch (err) {
      notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
    } finally {
      setSaving(null);
    }
  };

  const roleLabel = (r: string) =>
    r === 'customer' ? t('webBrainV3Review.role.customer') : r === 'staff' ? t('webBrainV3Review.role.staff') : t('webBrainV3Review.role.ai');
  const sideName = (side: 'old' | 'v3') =>
    side === 'v3'
      ? t('webBrainV3Review.reveal.v3')
      : pair.reveal?.oldBy === 'staff'
        ? t('webBrainV3Review.reveal.staff')
        : t('webBrainV3Review.reveal.old');

  const reply = (label: string, text: string, side: 'old' | 'v3' | null) => (
    <Paper withBorder radius="md" p="sm" style={{ background: 'var(--color-surface-2, transparent)' }}>
      <Group justify="space-between" mb={6}>
        <Text size="sm" fw={600}>{label}</Text>
        {side && (
          <Badge variant="light" color={side === 'v3' ? 'info' : 'neutral'} tt="none">
            {sideName(side)}
          </Badge>
        )}
      </Group>
      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
        {text.trim() || t('webBrainV3Review.noReply')}
      </Text>
    </Paper>
  );

  const leftIs = pair.reveal?.leftIs ?? null;
  const rightIs = leftIs ? (leftIs === 'v3' ? 'old' : 'v3') : null;
  const choices: Array<{ c: PairChoice; label: string }> = [
    { c: 'left', label: t('webBrainV3Review.vote.left') },
    { c: 'right', label: t('webBrainV3Review.vote.right') },
    { c: 'both_fine', label: t('webBrainV3Review.vote.bothFine') },
    { c: 'both_bad', label: t('webBrainV3Review.vote.bothBad') },
  ];

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap={6}>
            {pair.patterns.map((p) => (
              <Badge key={p} variant="light" color="neutral" tt="none">
                {patternLabel(t, p)}
              </Badge>
            ))}
          </Group>
          <Text size="xs" c="dimmed">
            {t(`webBrainV3Review.source.${pair.source}` as 'webBrainV3Review.source.shadow')}
            {pair.turnAt ? ` · ${new Date(pair.turnAt).toLocaleString()}` : ''}
          </Text>
        </Group>

        {pair.context.length > 0 && (
          <div>
            <Button size="compact-xs" variant="subtle" onClick={() => setShowContext((v) => !v)}>
              {showContext ? t('webBrainV3Review.context.hide') : t('webBrainV3Review.context.show', { n: pair.context.length })}
            </Button>
            <Collapse expanded={showContext}>
              <Stack gap={4} mt={6}>
                {pair.context.map((c, i) => (
                  <Text key={i} size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                    <b>{roleLabel(c.role)}:</b> {c.text}
                  </Text>
                ))}
              </Stack>
            </Collapse>
          </div>
        )}

        <Paper radius="md" p="sm" withBorder>
          <Text size="xs" c="dimmed" mb={4}>{t('webBrainV3Review.customerWrote')}</Text>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{pair.customerText}</Text>
        </Paper>

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          {reply(t('webBrainV3Review.replyA'), pair.left, leftIs)}
          {reply(t('webBrainV3Review.replyB'), pair.right, rightIs)}
        </SimpleGrid>

        <Textarea
          size="sm"
          autosize
          minRows={1}
          maxRows={4}
          maxLength={1000}
          placeholder={t('webBrainV3Review.vote.notePlaceholder')}
          aria-label={t('webBrainV3Review.vote.note')}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
        <Group gap="xs" wrap="wrap">
          {choices.map(({ c, label }) => (
            <Button
              key={c}
              size="xs"
              variant={pair.vote?.choice === c ? 'filled' : 'light'}
              loading={saving === c}
              disabled={!!saving && saving !== c}
              onClick={() => vote(c)}
            >
              {label}
            </Button>
          ))}
        </Group>
        {pair.reveal && (
          <Alert variant="light" color="info" icon={<IconInfoCircle size={16} />} p="xs">
            <Text size="xs">
              {t('webBrainV3Review.reveal.line', { a: sideName(leftIs!), b: sideName(rightIs!) })}
              {pair.reveal.v3Summary?.handover ? ` ${t('webBrainV3Review.reveal.handover')}` : ''}
            </Text>
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
