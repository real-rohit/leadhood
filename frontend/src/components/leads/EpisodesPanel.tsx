'use client';

import React from 'react';
import { Accordion, Alert, Badge, Button, Card, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconRefresh } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { EPISODE_KEYS, EpisodesService, type Episode } from '@/services/episodes.service';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '');

const OUTCOME_COLOR: Record<string, string> = { won: 'success', visit: 'primary', lost: 'danger', no_response: 'neutral', went_quiet: 'warning' };

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <Text size="xs" fw={700} c="dimmed" style={{ letterSpacing: '0.05em', textTransform: 'uppercase' }}>
      {children}
    </Text>
  );
}

function PreparedWhileAway({ leadId }: { leadId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: EPISODE_KEYS.prep(leadId), queryFn: () => EpisodesService.prep(leadId), retry: false });
  const again = useMutation({
    mutationFn: () => EpisodesService.refreshPrep(leadId),
    onSuccess: (d) => qc.setQueryData(EPISODE_KEYS.prep(leadId), d),
    onError: (e) => notifications.show({ color: 'danger', title: t('webEpisodes.prep.failed'), message: errText(e) }),
  });
  const p = q.data;
  return (
    <Stack gap={6}>
      <Group justify="space-between" gap="xs">
        <SectionTitle>{t('webEpisodes.prep.title')}</SectionTitle>
        <Tooltip label={t('webEpisodes.prep.againHelp')} withinPortal>
          <Button size="compact-xs" variant="subtle" leftSection={<IconRefresh size={12} />} loading={again.isPending} onClick={() => again.mutate()}>
            {t('webEpisodes.prep.again')}
          </Button>
        </Tooltip>
      </Group>
      {q.isLoading ? (
        <Loader size="xs" />
      ) : q.isError ? (
        <Text size="xs" c="danger">{errText(q.error)}</Text>
      ) : !p || p.status === 'none' || p.status === 'empty' ? (
        <Text size="xs" c="dimmed">{t('webEpisodes.prep.none')}</Text>
      ) : p.status === 'error' ? (
        <Text size="xs" c="dimmed">{t('webEpisodes.prep.error')}</Text>
      ) : (
        <Stack gap={6}>
          {p.stale && (
            <Badge size="xs" variant="light" color="warning" style={{ textTransform: 'none' }}>
              {t('webEpisodes.prep.stale')}
            </Badge>
          )}
          {p.questions.map((qq, i) => (
            <Stack key={i} gap={2}>
              <Text size="xs" fw={600}>{qq.question}</Text>
              {qq.answer ? (
                <Text size="xs">
                  {qq.answer}{' '}
                  <Text span size="10px" c="dimmed">
                    ({t('webEpisodes.prep.from')} {qq.grounding.map((g) => t(`webEpisodes.grounding.${g.kind}` as AppKey)).join(', ')})
                  </Text>
                </Text>
              ) : (
                <Text size="xs" c="dimmed">{t('webEpisodes.prep.needsTeam')}</Text>
              )}
            </Stack>
          ))}
          {p.nextMove.move && (
            <Text size="xs">
              <Text span fw={600}>{t('webEpisodes.prep.nextMove')}:</Text> {p.nextMove.move}
              {p.nextMove.why ? <Text span c="dimmed"> ({p.nextMove.why})</Text> : null}
            </Text>
          )}
          {p.followUpAt && (
            <Text size="xs">
              <Text span fw={600}>{t('webEpisodes.prep.followUp')}:</Text>{' '}
              {new Date(p.followUpAt).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
              {p.followUpWhy ? <Text span c="dimmed"> ({p.followUpWhy})</Text> : null}
            </Text>
          )}
          <Text size="10px" c="dimmed">{t('webEpisodes.prep.neverSent')}</Text>
        </Stack>
      )}
    </Stack>
  );
}

function LikeYou({ leadId }: { leadId: string }) {
  const { t } = useT();
  const q = useQuery({ queryKey: EPISODE_KEYS.likeYou(leadId), queryFn: () => EpisodesService.likeYou(leadId), retry: false, staleTime: 300_000 });
  const r = q.data;
  return (
    <Stack gap={4}>
      <SectionTitle>{t('webEpisodes.likeYou.title')}</SectionTitle>
      {q.isLoading ? (
        <Loader size="xs" />
      ) : q.isError || !r ? (
        <Text size="xs" c="dimmed">{t('webEpisodes.likeYou.error')}</Text>
      ) : r.enough && r.wording ? (
        <Stack gap={2}>
          <Text size="xs">{r.wording}</Text>
          {r.dropped.length > 0 && (
            <Text size="10px" c="dimmed">
              {t('webEpisodes.likeYou.dropped', { fields: r.dropped.map((f) => t(`webEpisodes.field.${f}` as AppKey)).join(', ') })}
            </Text>
          )}
        </Stack>
      ) : (
        <Text size="xs" c="dimmed">{t('webEpisodes.likeYou.notEnough', { n: r.sample, min: r.minSample })}</Text>
      )}
    </Stack>
  );
}

function EpisodeItem({ e }: { e: Episode }) {
  const { t } = useT();
  const sit = [e.situation.customerType, e.situation.productFamily, e.situation.city, e.situation.use, e.situation.budgetBand && t(`webEpisodes.budget.${e.situation.budgetBand}` as AppKey)].filter(Boolean);
  return (
    <Accordion.Item value={e.id}>
      <Accordion.Control>
        <Group gap={6} wrap="nowrap">
          <Badge size="xs" variant="light" color={OUTCOME_COLOR[e.outcome] || 'neutral'} style={{ textTransform: 'none', flexShrink: 0 }}>
            {t(`webEpisodes.outcome.${e.outcome}` as AppKey)}
          </Badge>
          <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
            {day(e.startedAt)} – {day(e.endedAt)}
          </Text>
          <Text size="xs" lineClamp={1}>{e.summary}</Text>
        </Group>
      </Accordion.Control>
      <Accordion.Panel>
        <Stack gap={6}>
          {e.summary && <Text size="xs">{e.summary}</Text>}
          <Text size="xs" c="dimmed">
            {t(`webEpisodes.who.${e.whoHandled}` as AppKey)} · {t('webEpisodes.timeline.messages', { n: e.messageCount })}
            {e.outcomeReason ? ` · ${e.outcomeReason}` : ''}
          </Text>
          {sit.length > 0 && <Text size="xs"><Text span fw={600}>{t('webEpisodes.timeline.situation')}:</Text> {sit.join(' · ')}</Text>}
          {e.objections.length > 0 && (
            <Group gap={4}>
              {e.objections.map((o) => (
                <Badge key={o} size="xs" variant="outline" color="neutral" style={{ textTransform: 'none' }}>
                  {t(`webEpisodes.objection.${o}` as AppKey)}
                </Badge>
              ))}
            </Group>
          )}
          {e.moves.length > 0 && (
            <Stack gap={0}>
              <Text size="xs" fw={600}>{t('webEpisodes.timeline.moves')}</Text>
              {e.moves.map((m, i) => (
                <Text key={i} size="xs" c="dimmed">
                  {i + 1}. {t(m.actor === 'staff' ? 'webEpisodes.who.human' : 'webEpisodes.who.ai')}: {m.move}
                </Text>
              ))}
            </Stack>
          )}
          {e.chose.productNames?.length ? (
            <Text size="xs">
              <Text span fw={600}>{t('webEpisodes.timeline.chose')}:</Text> {e.chose.productNames.join(', ')}{' '}
              <Text span c="dimmed">({t(e.chose.from === 'proforma' ? 'webEpisodes.timeline.fromProforma' : 'webEpisodes.timeline.fromChat')})</Text>
            </Text>
          ) : null}
          {typeof e.quality.score === 'number' && (
            <Text size="10px" c="dimmed">{t('webEpisodes.timeline.quality', { n: e.quality.score })}{e.quality.note ? ` · ${e.quality.note}` : ''}</Text>
          )}
        </Stack>
      </Accordion.Panel>
    </Accordion.Item>
  );
}

/**
 * Lead page card (chat brain v3 P7): what was prepared while the customer was away, "customers like you"
 * and the past conversation stretches (episodes). Hidden while the module is off.
 */
export function EpisodesPanel({ leadId }: { leadId: string }) {
  const { t } = useT();
  const settings = useQuery({ queryKey: EPISODE_KEYS.settings, queryFn: EpisodesService.settings, staleTime: 300_000, retry: false });
  const eps = useQuery({ queryKey: EPISODE_KEYS.lead(leadId), queryFn: () => EpisodesService.forLead(leadId), enabled: Boolean(settings.data?.moduleOn), retry: false });
  if (!settings.data?.moduleOn) return null;
  return (
    <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
      <Stack gap="md">
        <Text size="sm" fw={700} c="primary">{t('webEpisodes.panel.title')}</Text>
        <PreparedWhileAway leadId={leadId} />
        <LikeYou leadId={leadId} />
        <Stack gap={4}>
          <SectionTitle>{t('webEpisodes.timeline.title')}</SectionTitle>
          {eps.isLoading ? (
            <Loader size="xs" />
          ) : eps.isError ? (
            <Alert color="danger" variant="light">{errText(eps.error)}</Alert>
          ) : !eps.data?.items.length ? (
            <Text size="xs" c="dimmed">{t('webEpisodes.timeline.empty')}</Text>
          ) : (
            <Accordion variant="contained" radius="sm" chevronPosition="right">
              {eps.data.items.map((e) => (
                <EpisodeItem key={e.id} e={e} />
              ))}
            </Accordion>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}
