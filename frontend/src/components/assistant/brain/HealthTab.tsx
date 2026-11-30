'use client';

import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Progress, Skeleton, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { AssistantService, BRAIN_KEYS } from '@/services/assistant.service';
import { agoLabel, whenLabel } from './brainFormat';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="vq-brain-tile">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <div>{children}</div>
    </div>
  );
}

/** Member health slice (B4). USD appears only when the server sent it (owner / admin / manager). */
export function HealthTab({ userId }: { userId: string }) {
  const { t, locale } = useT();
  const { spent: creditSpent, cap: creditCap } = useCreditText();
  const q = useQuery({ queryKey: BRAIN_KEYS.health(userId), queryFn: () => AssistantService.brainHealth(userId), staleTime: 30_000 });
  if (q.isLoading) {
    return (
      <div className="vq-brain-tiles">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} h={72} radius={12} />
        ))}
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <Alert color="danger" title={t('webAgent.common.errorTitle')}>
        {q.error ? errText(q.error) : t('webAgent.brain.loadError')}
      </Alert>
    );
  }
  const h = q.data;
  const usd = typeof h.budget.capUsd === 'number';
  return (
    <Stack gap={12} className="vq-brain-fade">
      <div className="vq-brain-tiles">
        <Tile label={t('webAgent.brain.health.budget')}>
          <Progress value={h.budget.pct} size="md" mt={4} aria-label={`${h.budget.pct}%`} color={h.budget.pct >= 90 ? 'danger' : h.budget.pct >= 70 ? 'warning' : undefined} />
          <Text size="sm" mt={4}>
            {h.budget.pct}%{usd ? ` · ${creditSpent(h.budget.usedUsd ?? 0)} / ${creditCap(h.budget.capUsd!)}` : ''}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webAgent.brain.health.orgBudget', { pct: h.budget.orgPct })}
          </Text>
        </Tile>
        <Tile label={t('webAgent.brain.health.model')}>
          <Text size="sm">{h.model.model}</Text>
          <Text size="xs" c="dimmed">
            {h.model.provider} · {t(h.model.route === 'saved' ? 'webAgent.brain.health.route.saved' : 'webAgent.brain.health.route.shim')}
            {h.model.effort ? ` · ${h.model.effort}` : ''}
          </Text>
        </Tile>
        <Tile label={t('webAgent.brain.health.turns')}>
          <Text size="xl" fw={600}>
            {h.turnsToday}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webAgent.brain.team.lastTurn')}: {agoLabel(h.lastTurnAt, locale, t)}
          </Text>
        </Tile>
        <Tile label={t('webAgent.brain.health.failures')}>
          <Text size="xl" fw={600} c={h.failures24h ? 'danger' : undefined}>
            {h.failures24h} / {h.failures7d}
          </Text>
        </Tile>
        <Tile label={t('webAgent.brain.health.timeouts')}>
          <Text size="xl" fw={600} c={h.timeouts24h ? 'warning' : undefined}>
            {h.timeouts24h}
          </Text>
        </Tile>
        <Tile label={t('webAgent.brain.health.latency')}>
          <Text size="xl" fw={600}>
            {h.avgMs24h ? `${(h.avgMs24h / 1000).toFixed(1)} s` : '—'}
          </Text>
        </Tile>
        <Tile label={t('webAgent.brain.health.memory')}>
          <Text size="sm">
            {t('webAgent.brain.map.memories', { n: h.memory.items })} · {t('webAgent.brain.map.rules', { n: h.memory.rules })} · {t('webAgent.brain.health.pinned', { n: h.memory.pinned })}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webAgent.brain.health.summaryChars', { n: h.memory.summaryChars })}
          </Text>
        </Tile>
        <Tile label={t('webAgent.brain.health.watch')}>
          <Text size="sm">{t('webAgent.brain.health.openItems', { n: h.watch.openItems })}</Text>
          <Text size="xs" c="dimmed">
            {t('webAgent.brain.health.lastTick', { time: h.watch.lastTickAt ? whenLabel(h.watch.lastTickAt, locale) : t('webAgent.brain.time.never') })}
          </Text>
        </Tile>
        <Tile label={t('webAgent.brain.health.push')}>
          <Badge variant="light" color={h.push.tokenPresent ? 'success' : 'neutral'}>
            {t(h.push.tokenPresent ? 'webAgent.brain.health.pushOk' : 'webAgent.brain.health.pushMissing')}
          </Badge>
        </Tile>
        <Tile label={t('webAgent.title')}>
          <Badge variant="light" color={h.agentOn ? 'success' : 'neutral'}>
            {t(h.agentOn ? 'webAgent.brain.health.agentOn' : 'webAgent.brain.team.agentOff')}
          </Badge>
        </Tile>
      </div>
    </Stack>
  );
}
