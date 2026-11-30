'use client';

import React from 'react';
import { Badge, Group, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';

/** checks stored on a rule proposal by the backend (AiRulesService.checkRuleConflicts). */
type ProposalChecks = {
  coreRules?: {
    count: number;
    limit: number;
    delta: number;
    wouldExceed: boolean;
    /** R7: always-on rule text total (chars), its change and the soft cap. */
    chars?: number;
    charsDelta?: number;
    charCap?: number;
    overCharCap?: boolean;
  };
  similar?: { id: string; name: string; score: number }[];
  conflicts?: { id: string; name: string; kind: 'conflict' | 'duplicate'; reason: string }[];
  conflictCheck?: 'ok' | 'failed' | 'skipped';
};

/** "Similar rules" / "Conflicts" on a pending rule-review card. Renders nothing for old proposals. */
export function RuleReviewChecks({ checks }: { checks?: unknown }) {
  const { t } = useT();
  const c = (checks && typeof checks === 'object' ? checks : null) as ProposalChecks | null;
  if (!c) return null;
  const similar = c.similar ?? [];
  const conflicts = c.conflicts ?? [];
  return (
    <Stack gap={4} mt={6}>
      {conflicts.map((x) => (
        <Text key={x.id} size="xs" c={x.kind === 'conflict' ? 'danger' : 'warning'}>
          {t(x.kind === 'conflict' ? 'webAi.ruleImprove.conflict' : 'webAi.ruleImprove.duplicate', {
            name: x.name,
            reason: x.reason,
          })}
        </Text>
      ))}
      {c.conflictCheck === 'failed' && (
        <Text size="xs" c="dimmed">{t('webAi.ruleImprove.conflictCheckFailed')}</Text>
      )}
      {similar.length > 0 && (
        <Group gap={4}>
          <Text size="xs" c="dimmed">{t('webAi.ruleImprove.similar')}</Text>
          {similar.map((s) => (
            <Badge key={s.id} size="xs" variant="outline" color="neutral">
              {s.name} · {Math.round(s.score * 100)}%
            </Badge>
          ))}
        </Group>
      )}
      {c.coreRules && c.coreRules.delta > 0 && (
        <Text size="xs" c={c.coreRules.wouldExceed ? 'danger' : 'dimmed'}>
          {t('webAi.ruleImprove.coreCount', { count: c.coreRules.count + c.coreRules.delta, limit: c.coreRules.limit })}
        </Text>
      )}
      {c.coreRules?.overCharCap && typeof c.coreRules.chars === 'number' && (
        <Text size="xs" c="warning">
          {t('webAi.ruleImprove.coreChars', {
            chars: (c.coreRules.chars + (c.coreRules.charsDelta ?? 0)).toLocaleString('en-IN'),
            cap: (c.coreRules.charCap ?? 0).toLocaleString('en-IN'),
          })}
        </Text>
      )}
    </Stack>
  );
}
