'use client';

import React from 'react';
import { Alert, Badge, Box, Group, Stack, Text, ThemeIcon, Timeline } from '@mantine/core';
import {
  IconBrain,
  IconCircleCheck,
  IconFileSearch,
  IconMessageChatbot,
  IconShieldCheck,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';

/** Mirrors backend orchestration-v2/turn-diagnostics.util.ts (TurnDiagnostics). */
export type TurnDiagnostics = {
  version: 2;
  durationMs: number;
  understand: {
    intent: string | null;
    intentConfidence: number | null;
    language: string | null;
    languageSource: string | null;
    matchedObjectionPlaybook: string | null;
  };
  context: {
    stage: string | null;
    customerType: string | null;
    customerTypeHasScript: boolean;
    stageHasInstructions?: boolean;
    activeOffer: { title: string; templateName: string; productCount: number } | null;
    alwaysOnRuleCount: number;
    turnRules: string[];
    fieldsToCollect: string[];
  };
  reply: { llmRounds: number; toolsCalled: string[]; searchMatchMode: string | null; savedInfo: string[] };
  validate: {
    outcome: 'passed' | 'corrected' | 'blocked' | 'skipped' | 'sent_despite_rule_flag' | 'guard_sentence_removed' | 'sent_despite_guard';
    reason: string | null;
    moneyFlagged: string[];
    correctionRejected: string | null;
    /** Older messages do not have it. */
    ruleJudgeSkipped?: boolean;
  };
};

const VALIDATE_LOOK: Record<string, { color: string; label: AppKey }> = {
  passed: { color: 'primary', label: 'webAi.diag.passed' },
  corrected: { color: 'caution', label: 'webAi.diag.corrected' },
  blocked: { color: 'danger', label: 'webAi.diag.blocked' },
  sent_despite_rule_flag: { color: 'caution', label: 'webAi.diag.sentDespiteFlag' },
  guard_sentence_removed: { color: 'caution', label: 'webAi.diag.guardSentenceRemoved' },
  sent_despite_guard: { color: 'caution', label: 'webAi.diag.sentDespiteGuard' },
  skipped: { color: 'neutral', label: 'webAi.diag.skipped' },
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Group gap={6} wrap="nowrap" align="flex-start">
      <Text size="xs" c="dimmed" w={96} style={{ flexShrink: 0 }}>
        {label}
      </Text>
      <Box style={{ minWidth: 0, flex: 1 }}>{children}</Box>
    </Group>
  );
}

function Chips({ items, color, empty }: { items: string[]; color: string; empty?: string }) {
  const { t } = useT();
  if (!items.length)
    return (
      <Text size="xs" c="dimmed">
        {empty ?? t('app.none')}
      </Text>
    );
  return (
    <Group gap={4}>
      {items.map((item, i) => (
        <Badge key={`${item}-${i}`} size="xs" variant="light" color={color} style={{ textTransform: 'none' }}>
          {item}
        </Badge>
      ))}
    </Group>
  );
}

const Value = ({ children, dim }: { children: React.ReactNode; dim?: boolean }) => (
  <Text size="xs" fw={dim ? 400 : 500} c={dim ? 'dimmed' : undefined}>
    {children}
  </Text>
);

/**
 * Step-by-step view of how the new engine produced one reply: Understand → Context → Reply →
 * Validate. `blockedDraft` is the reply Validate stopped (only on blocked turns).
 */
export function ReplyDiagnostics({ trace }: { trace: any }) {
  const { t } = useT();
  const d: TurnDiagnostics | undefined = trace?.pipeline;
  if (!d) {
    return (
      <Text size="xs" c="dimmed">
        {t('webAi.diag.none')}
      </Text>
    );
  }
  const v = VALIDATE_LOOK[d.validate.outcome] || VALIDATE_LOOK.skipped;

  return (
    <Stack gap="sm">
      <Timeline bulletSize={22} lineWidth={2} active={4}>
        <Timeline.Item
          bullet={<IconBrain size={12} />}
          title={
            <Text size="sm" fw={600}>
              {t('webAi.diag.understand')}
            </Text>
          }
        >
          <Stack gap={4} mt={4}>
            <Row label={t('webAi.diag.intent')}>
              <Value>
                {d.understand.intent || '—'}
                {d.understand.intentConfidence != null
                  ? ` · ${Math.round(d.understand.intentConfidence <= 1 ? d.understand.intentConfidence * 100 : d.understand.intentConfidence)}%`
                  : ''}
              </Value>
            </Row>
            <Row label={t('webAi.diag.replyLanguage')}>
              <Value>
                {d.understand.language || '—'}
                {d.understand.languageSource ? (
                  <Text span size="xs" c="dimmed">
                    {' '}
                    {t('webAi.diag.fromSource', { source: d.understand.languageSource })}
                  </Text>
                ) : null}
              </Value>
            </Row>
            {d.understand.matchedObjectionPlaybook && (
              <Row label={t('webAi.diag.objection')}>
                <Value>{d.understand.matchedObjectionPlaybook}</Value>
              </Row>
            )}
          </Stack>
        </Timeline.Item>

        <Timeline.Item
          bullet={<IconFileSearch size={12} />}
          title={
            <Text size="sm" fw={600}>
              {t('webAi.diag.context')}
            </Text>
          }
        >
          <Stack gap={4} mt={4}>
            <Row label={t('webAi.diag.stage')}>
              <Value dim={!d.context.stage}>
                {d.context.stage || t('app.none')}
                {d.context.stage && (
                  <Text span size="xs" c="dimmed">
                    {' · '}
                    {d.context.stageHasInstructions ? t('webAi.diag.stageInstrUsed') : t('webAi.diag.noStageInstr')}
                  </Text>
                )}
              </Value>
            </Row>
            <Row label={t('webAi.diag.customerType')}>
              {d.context.customerType ? (
                <Value>
                  {d.context.customerType}
                  <Text span size="xs" c={d.context.customerTypeHasScript ? 'dimmed' : 'warning'}>
                    {' · '}
                    {d.context.customerTypeHasScript ? t('webAi.diag.scriptUsed') : t('webAi.diag.noScript')}
                  </Text>
                </Value>
              ) : (
                <Value dim>{t('webAi.diag.typeNotDecided')}</Value>
              )}
            </Row>
            <Row label={t('webAi.diag.templateOffer')}>
              {d.context.activeOffer ? (
                <Value>
                  {d.context.activeOffer.title}
                  <Text span size="xs" c="dimmed">
                    {' '}
                    · {d.context.activeOffer.templateName} ·{' '}
                    {t('webAi.diag.products', { n: d.context.activeOffer.productCount })}
                  </Text>
                </Value>
              ) : (
                <Value dim>{t('app.none')}</Value>
              )}
            </Row>
            <Row label={t('webAi.diag.rules')}>
              <Stack gap={4}>
                <Value dim>{t('webAi.diag.alwaysOn', { n: d.context.alwaysOnRuleCount })}</Value>
                <Chips items={d.context.turnRules} color="info" empty={t('webAi.diag.noExtraRules')} />
              </Stack>
            </Row>
            <Row label={t('webAi.diag.infoToCollect')}>
              <Chips items={d.context.fieldsToCollect} color="neutral" />
            </Row>
          </Stack>
        </Timeline.Item>

        <Timeline.Item
          bullet={<IconMessageChatbot size={12} />}
          title={
            <Text size="sm" fw={600}>
              {t('webAi.diag.reply')}
            </Text>
          }
        >
          <Stack gap={4} mt={4}>
            <Row label={t('webAi.diag.aiRounds')}>
              <Value>{d.reply.llmRounds}</Value>
            </Row>
            <Row label={t('webAi.diag.toolsUsed')}>
              <Chips items={d.reply.toolsCalled} color="primary" />
            </Row>
            {d.reply.searchMatchMode && (
              <Row label={t('webAi.diag.productSearch')}>
                <Value>{t('webAi.diag.matchMode', { mode: d.reply.searchMatchMode })}</Value>
              </Row>
            )}
            <Row label={t('webAi.diag.infoSaved')}>
              <Chips items={d.reply.savedInfo} color="primary" />
            </Row>
          </Stack>
        </Timeline.Item>

        <Timeline.Item
          bullet={<IconShieldCheck size={12} />}
          title={
            <Text size="sm" fw={600}>
              {t('webAi.diag.validate')}
            </Text>
          }
        >
          <Stack gap={4} mt={4}>
            <Badge color={v.color} variant="light" style={{ textTransform: 'none' }}>
              {t(v.label)}
            </Badge>
            {d.validate.reason && (
              <Text size="xs" c="dimmed">
                {d.validate.reason}
              </Text>
            )}
            {d.validate.moneyFlagged.length > 0 && (
              <Row label={t('webAi.diag.unverifiedMoney')}>
                <Chips items={d.validate.moneyFlagged} color="danger" />
              </Row>
            )}
            {d.validate.correctionRejected && (
              <Text size="xs" c="warning">
                {t('webAi.diag.correctionRejected', { reason: d.validate.correctionRejected })}
              </Text>
            )}
            {d.validate.ruleJudgeSkipped && (
              <Text size="xs" c="dimmed">
                {t('webAi.diag.ruleCheckSkipped')}
              </Text>
            )}
          </Stack>
        </Timeline.Item>
      </Timeline>

      {trace?.validateBlockedDraft && (
        <Alert color="danger" variant="light" title={t('webAi.diag.stoppedDraft')} p="xs">
          <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
            {(() => {
              try {
                return JSON.parse(trace.validateBlockedDraft)?.message ?? trace.validateBlockedDraft;
              } catch {
                return trace.validateBlockedDraft;
              }
            })()}
          </Text>
        </Alert>
      )}

      <Group gap={6}>
        <ThemeIcon size="xs" variant="subtle" color="neutral">
          <IconCircleCheck size={12} />
        </ThemeIcon>
        <Text size="xs" c="dimmed">
          {t('webAi.diag.took', { s: (d.durationMs / 1000).toFixed(1) })}
        </Text>
      </Group>
    </Stack>
  );
}
