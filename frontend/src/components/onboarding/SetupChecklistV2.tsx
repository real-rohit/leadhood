'use client';

/**
 * Setup checklist v2 (new workspaces): steps grouped "From your answers" / Today / This week / Later,
 * each with one line on why it matters and a time estimate. Ticks come from the server (real data);
 * this screen never decides that a step is done. Old workspaces keep the old checklist.
 */
import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Card, Collapse, Group, Progress, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconCheck, IconClock } from '@tabler/icons-react';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import type { ChecklistGroup, ChecklistTrial, OnboardingStep } from '@/services/onboarding.service';

/** Text in the reader's language; the server's English is the fallback. */
function pick(t: AppT, key: string | undefined, fallback: string) {
  if (!key) return fallback;
  const text = t(key as AppKey);
  return text === key ? fallback : text;
}

export function TrialLine({ trial }: { trial?: ChecklistTrial }) {
  const { t } = useT();
  if (!trial || trial.state === 'none') return null;
  let text: string;
  if (trial.state === 'waiting') {
    text = trial.days
      ? t('onboardingChecklist.trial.waitingDays', { n: trial.days })
      : t('onboardingChecklist.trial.waiting');
  } else if (trial.state === 'ended') {
    text = t('onboardingChecklist.trial.ended');
  } else if ((trial.daysLeft ?? 0) <= 1) {
    text = t('onboardingChecklist.trial.lastDay');
  } else {
    text = t('onboardingChecklist.trial.running', { n: trial.daysLeft ?? 0 });
  }
  return (
    <Text size="sm" fw={600} c={trial.state === 'ended' ? 'danger' : undefined} data-testid="checklist-trial">
      {text}
    </Text>
  );
}

function StepRow({
  step,
  onDo,
  onDismiss,
  dismissing,
  extra,
}: {
  step: OnboardingStep;
  onDo: () => void;
  onDismiss?: () => void;
  dismissing: boolean;
  extra?: ReactNode;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const title = pick(t, step.titleKey, step.title);
  const why = pick(t, step.whyKey || step.descKey, step.why || step.description);
  const doIt = () => (extra ? setOpen((v) => !v) : onDo());
  return (
    <Card withBorder padding="sm" radius="md" data-testid={`checklist-step-${step.id}`} data-done={step.done ? 'yes' : 'no'}>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <Group gap="sm" wrap="nowrap" align="flex-start" style={{ flex: 1, minWidth: 220 }}>
          <ThemeIcon
            radius="xl"
            size="md"
            color={step.done ? 'success' : 'neutral'}
            variant={step.done ? 'filled' : 'light'}
            aria-label={step.done ? t('app.done') : undefined}
          >
            {step.done ? <IconCheck size={14} /> : <IconClock size={14} />}
          </ThemeIcon>
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Text fw={600} size="sm">
              {title}
            </Text>
            <Text size="xs" c="dimmed">
              {why}
            </Text>
            {!step.done && step.minutes ? (
              <Text size="xs" c="dimmed">
                {t('onboardingChecklist.minutes', { n: step.minutes })}
              </Text>
            ) : null}
          </Stack>
        </Group>
        <Group gap="xs" wrap="nowrap">
          {step.done ? (
            <Button size="compact-sm" variant="subtle" color="neutral" onClick={doIt}>
              {t('onboardingChecklist.change')}
            </Button>
          ) : (
            <>
              {onDismiss && !step.required && (
                <Button size="compact-sm" variant="subtle" color="neutral" onClick={onDismiss} loading={dismissing}>
                  {t('onboardingChecklist.notNeeded')}
                </Button>
              )}
              {!extra && (
                <Button size="compact-sm" onClick={doIt}>
                  {t('onboardingChecklist.doIt')}
                </Button>
              )}
            </>
          )}
        </Group>
      </Group>
      {extra && (
        <Collapse expanded={open || !step.done}>
          <Stack mt="sm">{extra}</Stack>
        </Collapse>
      )}
    </Card>
  );
}

export function SetupChecklistV2({
  steps,
  groups,
  trial,
  aiCredits,
  onConnectWhatsApp,
  onDismiss,
  dismissingId,
  companyForm,
}: {
  steps: OnboardingStep[];
  groups: ChecklistGroup[];
  trial?: ChecklistTrial;
  /** The own-key step is hidden: AI runs on Leadhood credits. */
  aiCredits: boolean;
  onConnectWhatsApp: () => void;
  onDismiss: (id: string) => void;
  dismissingId: string | null;
  /** Name + time zone form, shown inside the "Business name" step. */
  companyForm: ReactNode;
}) {
  const { t } = useT();
  const router = useRouter();
  const byId = new Map(steps.map((s) => [s.id, s]));
  const visible = steps.filter((s) => !s.hidden);
  const done = visible.filter((s) => s.done).length;
  const go = (step: OnboardingStep) => {
    if (step.id === 'whatsapp_connected') onConnectWhatsApp();
    else router.push(step.href);
  };

  return (
    <Stack gap="lg" data-testid="setup-checklist-v2">
      <Stack gap={4}>
        <Title order={2}>{t('onboardingChecklist.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('onboardingChecklist.subtitle')}
        </Text>
        <TrialLine trial={trial} />
        {aiCredits && (
          <Text size="sm" c="dimmed" data-testid="checklist-ai-credits">
            {t('onboardingChecklist.aiCredits')}
          </Text>
        )}
        {visible.length > 0 && (
          <Group gap="sm" mt="xs" wrap="nowrap">
            <Progress value={(done / visible.length) * 100} style={{ flex: 1, maxWidth: 360 }} />
            <Text size="xs" c="dimmed">
              {t('onboardingChecklist.groupProgress', { n: done, total: visible.length })}
            </Text>
          </Group>
        )}
      </Stack>

      {groups.map((g) => {
        const rows = g.stepIds.map((id) => byId.get(id)).filter((s): s is OnboardingStep => !!s && !s.hidden);
        if (!rows.length) return null;
        const allDone = g.done >= g.total;
        return (
          <Stack key={g.id} gap="xs" data-testid={`checklist-group-${g.id}`}>
            <Group justify="space-between" align="baseline" wrap="wrap" gap="xs">
              <Title order={4}>{pick(t, g.titleKey, g.title)}</Title>
              <Group gap="xs">
                <Badge variant="light" color={allDone ? 'success' : 'neutral'}>
                  {allDone ? t('onboardingChecklist.groupDone') : t('onboardingChecklist.groupProgress', { n: g.done, total: g.total })}
                </Badge>
                {!allDone && g.minutesLeft > 0 && (
                  <Text size="xs" c="dimmed">
                    {t('onboardingChecklist.minutesLeft', { n: g.minutesLeft })}
                  </Text>
                )}
              </Group>
            </Group>
            {rows.map((step) => (
              <StepRow
                key={step.id}
                step={step}
                onDo={() => go(step)}
                onDismiss={() => onDismiss(step.id)}
                dismissing={dismissingId === step.id}
                extra={step.id === 'company_profile' ? companyForm : undefined}
              />
            ))}
          </Stack>
        );
      })}
    </Stack>
  );
}
