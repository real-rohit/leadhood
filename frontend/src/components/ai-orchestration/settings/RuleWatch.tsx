'use client';

/**
 * Rule watch after approval (self-improving rules, Phase C): a badge per watched rule and a
 * compact list of watches, newest first. Used by the AI Brain rules list (BehaviorRulesSettings).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Group, Popover, Stack, Table, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

export type RuleWatchVerdict = 'watching' | 'working' | 'not_working' | 'regressed' | 'not_selected' | 'closed';

export interface RuleWatch {
  id: string;
  ruleId: string;
  ruleName: string;
  approvedAt: string;
  baselineRate: number | null;
  rate7d: number | null;
  rate14d: number | null;
  check7dAt: string | null;
  check14dAt: string | null;
  verdict: RuleWatchVerdict;
  verdictReason: string | null;
  followupReviewId: string | null;
  nextCheck: { stage: '7d' | '14d'; at: string } | null;
}

const VERDICT_COLOR: Record<RuleWatchVerdict, string> = {
  watching: 'info',
  working: 'success',
  not_working: 'warning',
  regressed: 'danger',
  not_selected: 'warning',
  closed: 'neutral',
};

/** Watches of the org, newest first; `byRule` = latest watch per rule. */
export function useRuleWatches() {
  const [watches, setWatches] = useState<RuleWatch[]>([]);
  const reload = useCallback(async () => {
    try {
      const res = (await api.get('/ai/rule-watches?limit=100')) as any;
      const rows = Array.isArray(res) ? res : res?.data || [];
      setWatches(Array.isArray(rows) ? rows : []);
    } catch {
      setWatches([]); // the rules list works without it
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const byRule: Record<string, RuleWatch> = {};
  for (const w of watches) if (!byRule[w.ruleId]) byRule[w.ruleId] = w;
  return { watches, byRule, reload };
}

const latestRate = (w: RuleWatch) => w.rate14d ?? w.rate7d;
const fmtRate = (n: number | null) => (n === null || n === undefined ? '–' : String(n));

function WatchDetails({ watch }: { watch: RuleWatch }) {
  const { t, locale } = useT();
  const date = (d: string | null) => (d ? new Date(d).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '–');
  return (
    <Stack gap={4} maw={320}>
      <Text size="sm" fw={600}>
        {t('webAi.ruleWatch.rateLine', { before: fmtRate(watch.baselineRate), after: fmtRate(latestRate(watch)) })}
      </Text>
      {watch.verdictReason && <Text size="xs">{watch.verdictReason}</Text>}
      <Text size="xs" c="dimmed">{t('webAi.ruleWatch.approvedOn', { date: date(watch.approvedAt) })}</Text>
      {watch.check7dAt && <Text size="xs" c="dimmed">{t('webAi.ruleWatch.check7', { date: date(watch.check7dAt) })}</Text>}
      {watch.check14dAt && <Text size="xs" c="dimmed">{t('webAi.ruleWatch.check14', { date: date(watch.check14dAt) })}</Text>}
      {watch.nextCheck && <Text size="xs" c="dimmed">{t('webAi.ruleWatch.nextCheck', { date: date(watch.nextCheck.at) })}</Text>}
      {watch.followupReviewId && <Text size="xs" c="warning">{t('webAi.ruleWatch.followup')}</Text>}
    </Stack>
  );
}

/** Small verdict badge; click for before → after rate and dates. */
export function RuleWatchBadge({ watch }: { watch?: RuleWatch }) {
  const { t } = useT();
  if (!watch) return null;
  return (
    <Popover withArrow shadow="md" position="bottom-start">
      <Popover.Target>
        <Badge size="xs" variant="light" color={VERDICT_COLOR[watch.verdict]} style={{ cursor: 'pointer' }}>
          {t(`webAi.ruleWatch.verdict.${watch.verdict}` as Parameters<typeof t>[0])}
        </Badge>
      </Popover.Target>
      <Popover.Dropdown>
        <WatchDetails watch={watch} />
      </Popover.Dropdown>
    </Popover>
  );
}

/** Compact list of rule watches, newest first. */
export function RuleWatchList({ watches, onChanged }: { watches: RuleWatch[]; onChanged: () => void }) {
  const { t, locale } = useT();
  const [checking, setChecking] = useState<string | null>(null);
  const date = (d: string) => new Date(d).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

  const checkNow = async (id: string) => {
    setChecking(id);
    try {
      await api.post(`/ai/rule-watches/${id}/check`);
      notifications.show({ message: t('webAi.ruleWatch.checked'), color: 'success' });
      onChanged();
    } catch {
      notifications.show({ message: t('webAi.ruleWatch.checkFailed'), color: 'danger' });
    } finally {
      setChecking(null);
    }
  };

  return (
    <Card withBorder radius="md">
      <Title order={4}>{t('webAi.ruleWatch.title')}</Title>
      <Text size="sm" c="dimmed" mb="sm">{t('webAi.ruleWatch.intro')}</Text>
      {watches.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webAi.ruleWatch.empty')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={560}>
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webAi.ruleWatch.rule')}</Table.Th>
                <Table.Th>{t('webAi.ruleWatch.approved')}</Table.Th>
                <Table.Th>{t('webAi.ruleWatch.beforeAfter')}</Table.Th>
                <Table.Th>{t('webAi.ruleWatch.result')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {watches.map((w) => (
                <Table.Tr key={w.id}>
                  <Table.Td><Text size="sm" fw={500}>{w.ruleName}</Text></Table.Td>
                  <Table.Td><Text size="sm">{date(w.approvedAt)}</Text></Table.Td>
                  <Table.Td><Text size="sm">{fmtRate(w.baselineRate)} → {fmtRate(latestRate(w))}</Text></Table.Td>
                  <Table.Td><RuleWatchBadge watch={w} /></Table.Td>
                  <Table.Td>
                    <Group justify="flex-end">
                      {w.nextCheck && (
                        <Button size="compact-xs" variant="subtle" loading={checking === w.id} onClick={() => checkNow(w.id)}>
                          {t('webAi.ruleWatch.checkNow')}
                        </Button>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Card>
  );
}
