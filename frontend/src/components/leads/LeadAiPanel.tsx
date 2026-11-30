'use client';

import React, { useState } from 'react';
import { Accordion, Badge, Box, Group, Loader, Paper, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconLock } from '@tabler/icons-react';
import api from '@/utils/api';
import { ReplyDiagnostics } from '@/components/ai-sandbox/ReplyDiagnostics';
import { useT } from '@/i18n/app';

type LeadAiState = {
  customerType: {
    label: string | null;
    hasScript: boolean;
    needsReview: boolean;
    source?: string | null;
    confidence?: number | null;
    evidence?: string | null;
    review?: 'provisional' | 'conflict' | null;
    aiSuggestion?: { slug: string; segmentId: string; label: string | null; confidence: number } | null;
    lastCheckFailedAt?: string | null;
  } | null;
  stage: { name: string | null; handoffToHuman: boolean } | null;
  buyingSignals: { score: number; tier: 'hot' | 'warm' | 'cold'; hits: Array<{ intent: string; weight: number; at: string }> };
  knownInfo: Array<{ key: string; label: string; value: string; source: 'ai' | 'extracted' }>;
  stillToCollect: Array<{ key: string; label: string; source: string }>;
  template: { name: string; sentAt: string | null; offerTitle: string | null } | null;
  stageProgress?: {
    pendingMove: { toStageName: string; trigger: string | null; since: string | null; missing: string[] } | null;
    autoAdvance: { toStageName: string; missing: string[] } | null;
    exitCriteriaMissing: string[];
  };
  lastReply: { messageId: string; at: string; pipeline: any; validateBlockedDraft: string | null } | null;
};

const PENDING_PREVIEW = 8;

const TIER_LOOK = {
  hot: { color: 'danger', label: 'webSales.leadDetail.tierHot' },
  warm: { color: 'warning', label: 'webSales.leadDetail.tierWarm' },
  cold: { color: 'neutral', label: 'webSales.leadDetail.tierCold' },
} as const;

/** Buying-signal score badge (Hot ≥ 60, Warm ≥ 30) — also used in the leads list and inbox. */
export function BuyingSignalBadge({ score, tier, size = 'xs' }: { score: number; tier?: 'hot' | 'warm' | 'cold'; size?: 'xs' | 'sm' }) {
  const { t } = useT();
  const tierKey = tier || (score >= 60 ? 'hot' : score >= 30 ? 'warm' : 'cold');
  const look = TIER_LOOK[tierKey];
  return (
    <Badge size={size} variant="light" color={look.color} style={{ textTransform: 'none' }}>
      {t(look.label)} · {score}
    </Badge>
  );
}

const VALIDATE_COLOR: Record<string, string> = { passed: 'primary', corrected: 'caution', blocked: 'danger' };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack gap={4}>
      <Text size="xs" fw={700} c="dimmed" style={{ letterSpacing: '0.05em', textTransform: 'uppercase' }}>
        {title}
      </Text>
      {children}
    </Stack>
  );
}

/**
 * What the AI knows and is doing for one lead (new engine, §10ay): customer type, stage, template
 * offer, known info, what it still needs to collect, and how its last reply was decided. Used in
 * the inbox side panel, the lead page and the AI Sandbox. `refreshKey` refetches (e.g. on new message).
 */
export function LeadAiPanel({
  leadId,
  refreshKey,
  compact,
  hideLastReply,
}: {
  leadId: string;
  refreshKey?: unknown;
  /** Hide the type/stage badges (when the host already shows them). */
  compact?: boolean;
  /** Hide the last-reply diagnostics (the AI Sandbox shows them per message). */
  hideLastReply?: boolean;
}) {
  const { t } = useT();
  const [showAllPending, setShowAllPending] = useState(false);
  const { data, isLoading, isError } = useQuery<LeadAiState>({
    queryKey: ['lead-ai-state', leadId, refreshKey],
    queryFn: () => api.get(`/ai/leads/${leadId}/state`),
    enabled: !!leadId,
    staleTime: 10_000,
  });

  if (isLoading) return <Loader size="xs" />;
  if (isError || !data) {
    return (
      <Text size="xs" c="dimmed">
        {t('webSales.leadDetail.aiStateUnavailable')}
      </Text>
    );
  }

  const outcome = data.lastReply?.pipeline?.validate?.outcome as string | undefined;
  const pending = showAllPending ? data.stillToCollect : data.stillToCollect.slice(0, PENDING_PREVIEW);
  const hiddenPending = data.stillToCollect.length - pending.length;

  return (
    <Stack gap="sm">
      {!compact && (
        <Group gap={6}>
          {data.customerType ? (
            <>
              <Badge variant="light" color={data.customerType.hasScript ? 'primary' : 'warning'} style={{ textTransform: 'none' }}>
                {data.customerType.label}
                {data.customerType.hasScript ? '' : ` · ${t('webSales.leadDetail.noScript')}`}
                {data.customerType.review === 'provisional' ? ` · ${t('webSales.leadDetail.segmentLikely')}` : ''}
                {data.customerType.review === 'conflict' && data.customerType.aiSuggestion
                  ? ` · ${t('webSales.leadDetail.segmentConflict', { label: data.customerType.aiSuggestion.label ?? data.customerType.aiSuggestion.slug })}`
                  : ''}
              </Badge>
              {data.customerType.source === 'human' && (
                <Badge variant="outline" color="neutral" leftSection={<IconLock size={10} />} style={{ textTransform: 'none' }}>
                  {t('webSales.leadDetail.segmentByStaff')}
                </Badge>
              )}
              {data.customerType.lastCheckFailedAt && (
                <Text size="xs" c="dimmed">{t('webSales.leadDetail.segmentCheckFailed')}</Text>
              )}
            </>
          ) : (
            <Badge variant="outline" color="neutral" style={{ textTransform: 'none' }}>
              {t('webSales.leadDetail.customerTypeNotDecided')}
            </Badge>
          )}
          {data.stage?.name && (
            <Badge variant="light" color="neutral" style={{ textTransform: 'none' }}>
              {data.stage.name}
              {data.stage.handoffToHuman ? ` · ${t('webSales.leadDetail.handsOff')}` : ''}
            </Badge>
          )}
        </Group>
      )}
      {!compact && data.customerType?.evidence && (
        <Text size="xs" c="dimmed" lineClamp={1}>
          {t('webSales.leadDetail.segmentEvidence')}: {data.customerType.evidence.slice(0, 120)}
        </Text>
      )}

      <Section title={t('webSales.leadDetail.buyingSignals')}>
        {data.buyingSignals?.hits.length ? (
          <Group gap={4}>
            <BuyingSignalBadge score={data.buyingSignals.score} tier={data.buyingSignals.tier} />
            {data.buyingSignals.hits.map((h) => (
              <Badge key={h.intent} size="xs" variant="outline" color="neutral" style={{ textTransform: 'none' }}>
                {h.intent} +{h.weight}
              </Badge>
            ))}
          </Group>
        ) : (
          <Text size="xs" c="dimmed">
            {t('webSales.leadDetail.noneYet')}
          </Text>
        )}
      </Section>

      {data.template && (
        <Paper p="xs" radius="sm" withBorder>
          <Text size="xs">
            {t('webSales.leadDetail.replyingToTemplate')} <b>{data.template.name}</b>
            {data.template.offerTitle ? (
              <>
                {' '}
                — {t('webSales.leadDetail.offerInUse')} <b>{data.template.offerTitle}</b>
              </>
            ) : (
              <Text span size="xs" c="warning">
                {' '}
                — {t('webSales.leadDetail.noActiveOffer')}
              </Text>
            )}
          </Text>
        </Paper>
      )}

      <Section title={t('webSales.leadDetail.knownInfo')}>
        {data.knownInfo.length ? (
          <Stack gap={2}>
            {data.knownInfo.map((i) => (
              <Group key={i.key} gap={6} wrap="nowrap" align="flex-start">
                <Text size="xs" c="dimmed" style={{ flexShrink: 0, minWidth: 90 }}>
                  {i.label}
                </Text>
                <Text size="xs" fw={500} style={{ wordBreak: 'break-word' }}>
                  {i.value}
                </Text>
              </Group>
            ))}
          </Stack>
        ) : (
          <Text size="xs" c="dimmed">
            {t('webSales.leadDetail.nothingCollected')}
          </Text>
        )}
      </Section>

      {(() => {
        const sp = data.stageProgress;
        if (!sp) return null;
        const needs = (m: string[]) => (m.length ? ` — ${t('webSales.leadDetail.needsList', { list: m.join(', ') })}` : '');
        let line: React.ReactNode = null;
        if (sp.pendingMove) {
          line = (
            <Text size="xs">
              {t('webSales.leadDetail.waitingToMove')} <b>{sp.pendingMove.toStageName}</b>
              {sp.pendingMove.trigger ? ` (${sp.pendingMove.trigger})` : ''}
              {needs(sp.pendingMove.missing)}
            </Text>
          );
        } else if (sp.autoAdvance) {
          line = (
            <Text size="xs">
              {t('webSales.leadDetail.movesAutoTo')} <b>{sp.autoAdvance.toStageName}</b>
              {sp.autoAdvance.missing.length
                ? ` — ${t('webSales.leadDetail.onceCollected', { list: sp.autoAdvance.missing.join(', ') })}`
                : ` (${t('webSales.leadDetail.criteriaMet')})`}
            </Text>
          );
        } else if (sp.exitCriteriaMissing.length) {
          line = <Text size="xs">{t('webSales.leadDetail.toLeaveStage', { list: sp.exitCriteriaMissing.join(', ') })}</Text>;
        }
        return line ? <Section title={t('webSales.leadDetail.nextStage')}>{line}</Section> : null;
      })()}

      <Section title={t('webSales.leadDetail.stillToCollect')}>
        {data.stillToCollect.length ? (
          <Group gap={4}>
            {pending.map((f) => (
              <Badge key={f.key} size="xs" variant="light" color="neutral" style={{ textTransform: 'none' }}>
                {f.label}
              </Badge>
            ))}
            {(hiddenPending > 0 || showAllPending) && data.stillToCollect.length > PENDING_PREVIEW && (
              <Badge
                size="xs"
                variant="outline"
                color="primary"
                style={{ textTransform: 'none', cursor: 'pointer' }}
                onClick={() => setShowAllPending((v) => !v)}
              >
                {showAllPending ? t('app.showLess') : t('webSales.leadDetail.plusMore', { n: hiddenPending })}
              </Badge>
            )}
          </Group>
        ) : (
          <Text size="xs" c="dimmed">
            {t('webSales.leadDetail.nothingPending')}
          </Text>
        )}
      </Section>

      {!hideLastReply && data.lastReply?.pipeline && (
        <Accordion variant="contained" radius="sm" chevronPosition="right">
          <Accordion.Item value="last">
            <Accordion.Control>
              <Group gap={6}>
                <Text size="xs" fw={600}>
                  {t('webSales.leadDetail.howLastReplyDecided')}
                </Text>
                {outcome && (
                  <Badge size="xs" variant="light" color={VALIDATE_COLOR[outcome] || 'neutral'}>
                    {outcome}
                  </Badge>
                )}
              </Group>
            </Accordion.Control>
            <Accordion.Panel>
              <Box>
                <ReplyDiagnostics trace={data.lastReply} />
              </Box>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      )}
    </Stack>
  );
}
