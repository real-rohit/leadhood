'use client';

import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Divider,
  Group,
  NumberInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { CreditLimitInput } from '@/components/billing/CreditLimitInput';

/** Same list as backend AI_SERVICES (ai-service-routing.util.ts). */
const SERVICES = ['replies', 'checks', 'decisions', 'extraction', 'tasks', 'calls', 'marketing', 'video_scripts', 'web_capture'] as const;
type Service = (typeof SERVICES)[number];

const SERVICE_LABEL: Record<Service, AppKey> = {
  replies: 'webAi.budget.svcReplies',
  checks: 'webAi.budget.svcChecks',
  decisions: 'webAi.budget.svcDecisions',
  extraction: 'webAi.budget.svcExtraction',
  tasks: 'webAi.budget.svcTasks',
  calls: 'webAi.budget.svcCalls',
  marketing: 'webAi.budget.svcMarketing',
  video_scripts: 'webAi.budget.svcVideoScripts',
  web_capture: 'webAi.budget.svcWebCapture',
};

/** GET /ai/settings/spend-cap-status: limits in credits as the owner set them, plus the USD. */
export interface SpendCapStatus {
  dailySpendCapUsd: number | null;
  dailySpendCapCredits?: number | null;
  spentTodayUsd: number;
  spentTodayCredits?: number;
  pausedAt: string | null;
  pausedScope?: 'day' | 'month' | null;
  monthlySpendCapUsd: number | null;
  monthlySpendCapCredits?: number | null;
  spentThisMonthUsd: number;
  spentThisMonthCredits?: number;
  softAlertPcts: number[];
  serviceDailyCapUsd: Partial<Record<Service, number>>;
  serviceDailyCapCredits?: Partial<Record<Service, number>>;
  serviceSpentTodayUsd: Partial<Record<Service, number>>;
  serviceSpentTodayCredits?: Partial<Record<Service, number>>;
  anomalyMultiplier: number;
  alertChannel: 'app' | 'whatsapp' | 'both';
}

const num = (v: string | number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/**
 * Budget state machine settings (roadmap R4): monthly cap, warning steps, per-service daily caps,
 * spend-spike alert and the alert channel. The daily cap card above keeps its own form.
 */
export function BudgetControls() {
  const { t } = useT();
  const { spent: creditSpent } = useCreditText();
  const creditsLabel = (n: number | null | undefined) =>
    t('webAiCredits.credits', { n: (n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 4 }) });
  const queryClient = useQueryClient();
  const { data: status } = useQuery<SpendCapStatus>({
    queryKey: ['aiSpendCapStatus'],
    queryFn: () => api.get('/ai/settings/spend-cap-status'),
    refetchInterval: 30000,
  });

  const [monthlyCap, setMonthlyCap] = useState(0);
  const [step1, setStep1] = useState(85);
  const [step2, setStep2] = useState(95);
  const [serviceCaps, setServiceCaps] = useState<Partial<Record<Service, number>>>({});
  const [multiplier, setMultiplier] = useState(2);
  const [channel, setChannel] = useState<'app' | 'whatsapp' | 'both'>('app');

  useEffect(() => {
    if (!status) return;
    setMonthlyCap(status.monthlySpendCapCredits ?? 0);
    setStep1(status.softAlertPcts?.[0] ?? 85);
    setStep2(status.softAlertPcts?.[1] ?? 95);
    setServiceCaps(status.serviceDailyCapCredits || {});
    setMultiplier(status.anomalyMultiplier ?? 2);
    setChannel(status.alertChannel || 'app');
  }, [status]);

  const save = useMutation({
    mutationFn: () =>
      api.put('/ai/settings', {
        // Limits go in as credits; the server keeps the number and checks it in USD at the day's rate.
        monthlySpendCapCredits: monthlyCap > 0 ? monthlyCap : 0,
        softAlertPcts: [step1, step2].filter((p) => p > 0 && p < 100),
        serviceDailyCapCredits: Object.fromEntries(SERVICES.map((s) => [s, serviceCaps[s] ?? 0])),
        anomalyMultiplier: multiplier,
        alertChannel: channel,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSpendCapStatus'] });
      notifications.show({ message: t('webAi.budget.saved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.failed'), message: error.message || t('webAi.budget.saveFailed'), color: 'danger' });
    },
  });

  const monthSpent = status?.spentThisMonthUsd ?? 0;
  const monthPct = status?.monthlySpendCapUsd ? Math.round((monthSpent / status.monthlySpendCapUsd) * 100) : null;
  const spentText = (credits: number | undefined, usd: number) => (credits !== undefined ? creditsLabel(credits) : creditSpent(usd));

  return (
    <Card withBorder radius="md" p="lg">
      <Text fw={600} mb={4}>{t('webAi.budget.title')}</Text>
      <Text size="sm" c="dimmed" mb="md">{t('webAi.budget.help')}</Text>

      <Stack gap="md">
        <Group align="flex-end" gap="md" wrap="wrap">
          <CreditLimitInput
            label={t('webAi.budget.monthlyCap')}
            description={t('webAi.budget.monthlyCapHelp')}
            credits={monthlyCap}
            onCreditsChange={setMonthlyCap}
            w={{ base: '100%', sm: 220 }}
          />
          <Text size="sm" c="dimmed" pb={6}>
            {t('webAi.budget.spentThisMonth')}: <Text span fw={600}>{spentText(status?.spentThisMonthCredits, monthSpent)}</Text>
            {status?.monthlySpendCapCredits ? ` / ${creditsLabel(status.monthlySpendCapCredits)} (${monthPct}%)` : ''}
          </Text>
        </Group>

        <Group gap="md" wrap="wrap">
          <NumberInput
            label={t('webAi.budget.step1')}
            value={step1}
            onChange={(v) => setStep1(num(v))}
            min={1}
            max={99}
            suffix=" %"
            w={{ base: '48%', sm: 140 }}
          />
          <NumberInput
            label={t('webAi.budget.step2')}
            value={step2}
            onChange={(v) => setStep2(num(v))}
            min={1}
            max={99}
            suffix=" %"
            w={{ base: '48%', sm: 140 }}
          />
          <NumberInput
            label={t('webAi.budget.anomaly')}
            description={t('webAi.budget.anomalyHelp')}
            value={multiplier}
            onChange={(v) => setMultiplier(num(v))}
            min={0}
            step={0.5}
            decimalScale={1}
            suffix=" x"
            w={{ base: '100%', sm: 220 }}
          />
        </Group>

        <Divider />
        <div>
          <Text size="sm" fw={600} mb={2}>{t('webAi.budget.serviceCaps')}</Text>
          <Text size="xs" c="dimmed" mb="sm">{t('webAi.budget.serviceCapsHelp')}</Text>
          <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
            {SERVICES.map((s) => (
              <CreditLimitInput
                key={s}
                label={t(SERVICE_LABEL[s])}
                description={`${t('webAi.page.spentToday')}: ${spentText(status?.serviceSpentTodayCredits?.[s], status?.serviceSpentTodayUsd?.[s] ?? 0)}`}
                credits={serviceCaps[s] ?? 0}
                onCreditsChange={(v) => setServiceCaps((prev) => ({ ...prev, [s]: v }))}
              />
            ))}
          </SimpleGrid>
        </div>

        <Divider />
        <div>
          <Text size="sm" fw={600} mb={2}>{t('webAi.budget.channel')}</Text>
          <Text size="xs" c="dimmed" mb="sm">{t('webAi.budget.channelHelp')}</Text>
          <SegmentedControl
            value={channel}
            onChange={(v) => setChannel(v as 'app' | 'whatsapp' | 'both')}
            data={[
              { value: 'app', label: t('webAi.budget.channelApp') },
              { value: 'whatsapp', label: t('webAi.budget.channelWhatsapp') },
              { value: 'both', label: t('webAi.budget.channelBoth') },
            ]}
          />
        </div>

        <Group justify="flex-end">
          <Button onClick={() => save.mutate()} loading={save.isPending}>{t('app.save')}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
