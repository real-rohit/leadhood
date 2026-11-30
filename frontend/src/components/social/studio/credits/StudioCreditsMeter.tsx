'use client';

import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Divider, Group, Popover, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconCoins } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { getSocket } from '@/utils/socket';
import {
  STUDIO_SOCKET_EVENT,
  videoStudioService,
  type StudioCreditsInfo,
  type StudioProjectUpdatedEvent,
  type StudioRunCharge,
} from '@/services/video-studio.service';

export const studioCreditsKey = (projectId: string) => ['video-studio', 'credits', projectId] as const;

const fmt = (n: number | null | undefined) =>
  n === null || n === undefined ? '…' : n.toLocaleString('en-IN', { maximumFractionDigits: 1 });

function dateOf(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * Header credits meter (PRD v2.1 FR-08): "This video: ~X cr · Balance Y". A click opens the
 * line-wise breakdown, packs that expire soon and this video's runs (estimate, actual, refund).
 * Shown only when the org has Video Studio v2 on (enabledModules.studioV2) and credits are on.
 */
export function StudioCreditsMeter({ projectId }: { projectId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: studioCreditsKey(projectId),
    queryFn: () => videoStudioService.credits(projectId),
    staleTime: 20_000,
    refetchInterval: 60_000,
  });

  // A run ended (or a refund landed): read the numbers again.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onUpdated = (e: StudioProjectUpdatedEvent) => {
      if (e?.projectId === projectId && e.status !== 'processing' && e.status !== 'rendering') {
        void qc.invalidateQueries({ queryKey: studioCreditsKey(projectId) });
      }
    };
    socket.on(STUDIO_SOCKET_EVENT, onUpdated);
    return () => {
      socket.off(STUDIO_SOCKET_EVENT, onUpdated);
    };
  }, [projectId, qc]);

  const d: StudioCreditsInfo | undefined = query.data;
  if (!d?.studioV2 || !d.creditsOn) return null;
  const est = d.estimate?.totalCredits ?? 0;

  return (
    <Popover width={300} position="bottom-end" withArrow shadow="md">
      <Popover.Target>
        <UnstyledButton aria-label={t('webStudioCredits.meter.aria')} data-testid="studio-credits-meter">
          <Badge
            variant="light"
            color={d.exhausted ? 'danger' : 'neutral'}
            leftSection={<IconCoins size={12} />}
            style={{ textTransform: 'none', cursor: 'pointer' }}
          >
            {t('webStudioCredits.meter.label', { est: fmt(est), balance: fmt(d.balance) })}
          </Badge>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown data-testid="studio-credits-breakdown">
        <Stack gap={6}>
          <Text size="sm" fw={700}>{t('webStudioCredits.breakdown.title')}</Text>
          {d.estimate?.lines.length ? (
            d.estimate.lines.map((l) => (
              <Group key={l.item} justify="space-between" gap="xs" wrap="nowrap">
                <Text size="xs">{t(`webStudioCredits.line.${l.item}`, { n: l.count })}</Text>
                <Text size="xs" fw={600}>{t('webStudioCredits.cr', { n: fmt(l.credits) })}</Text>
              </Group>
            ))
          ) : (
            <Text size="xs" c="dimmed">{t('webStudioCredits.breakdown.free')}</Text>
          )}
          <Group justify="space-between" gap="xs">
            <Text size="xs" fw={700}>{t('webStudioCredits.breakdown.total')}</Text>
            <Text size="xs" fw={700}>{t('webStudioCredits.cr', { n: fmt(est) })}</Text>
          </Group>
          <Text size="xs" c="dimmed">{t('webStudioCredits.breakdown.onlyAfterYes')}</Text>
          <Divider />
          <Group justify="space-between" gap="xs">
            <Text size="xs">{t('webStudioCredits.breakdown.balance')}</Text>
            <Text size="xs" fw={600}>{t('webStudioCredits.cr', { n: fmt(d.balance) })}</Text>
          </Group>
          {d.expiring.map((x) => (
            <Text key={x.expiresAt} size="xs" c="warning" data-testid="studio-credits-expiring">
              {t('webStudioCredits.expiring', { n: fmt(x.credits), date: dateOf(x.expiresAt) })}
            </Text>
          ))}
          {d.runs.length > 0 && (
            <>
              <Divider />
              <Text size="xs" fw={700}>{t('webStudioCredits.runs.title')}</Text>
              {d.runs.slice(0, 6).map((r) => (
                <RunLine key={r.id} run={r} />
              ))}
            </>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

function RunLine({ run }: { run: StudioRunCharge }) {
  const { t } = useT();
  const actual = run.actualCredits ?? null;
  return (
    <Stack gap={0}>
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Text size="xs">
          {t(`webStudioCredits.kind.${run.kind}`)} · {t(`webStudioCredits.status.${run.status}`)}
        </Text>
        <Text size="xs" c="dimmed">
          {actual === null
            ? t('webStudioCredits.runs.estimate', { n: fmt(run.estimateCredits) })
            : t('webStudioCredits.runs.actual', { est: fmt(run.estimateCredits), n: fmt(actual) })}
        </Text>
      </Group>
      {run.refundedCredits > 0 && (
        <Text size="xs" c="success" data-testid="studio-credits-refund">
          {t('webStudioCredits.runs.refunded', { n: fmt(run.refundedCredits) })}
        </Text>
      )}
    </Stack>
  );
}
