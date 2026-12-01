'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Progress, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSparkles } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useT, type AppKey } from '@/i18n/app';
import { aiCreditsService } from '@/services/ai-credits.service';
import { money } from '@/services/billing.service';

const fmt = (n: number | undefined) => Math.round(n ?? 0).toLocaleString('en-IN');
const AREAS = ['replies', 'checks', 'decisions', 'extraction', 'tasks', 'calls', 'marketing', 'video_scripts', 'assistant', 'web_capture'];

/** Settings → Plan & Billing → AI credits: balance, packs (Business), costs per action, usage by area. */
export function AiCreditsCard({ onUpgrade }: { onUpgrade?: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ['ai-credits-details'], queryFn: aiCreditsService.details });

  // Back from Razorpay (?topup=<id>): check the payment once.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('topup');
    if (id) setPending(id);
  }, []);

  // Opened from a #ai-credits link (header widget, banner): scroll here once the card is drawn.
  const loaded = !!data;
  useEffect(() => {
    if (loaded && window.location.hash === '#ai-credits') {
      document.getElementById('ai-credits')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [loaded]);

  const afterPaid = () => {
    void qc.invalidateQueries({ queryKey: ['ai-credits-details'] });
    void qc.invalidateQueries({ queryKey: ['ai-credits'] });
  };
  const buy = useMutation({
    mutationFn: aiCreditsService.buy,
    onSuccess: (res) => {
      setPending(res.topupId);
      if (res.paymentLink) window.open(res.paymentLink, '_blank', 'noopener');
      notifications.show({ message: t('webAiCredits.payOpened') });
      afterPaid();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const check = useMutation({
    mutationFn: aiCreditsService.refresh,
    onSuccess: (res) => {
      if (res.status === 'paid') {
        setPending(null);
        notifications.show({ color: 'success', message: t('webAiCredits.paidAdded') });
        afterPaid();
      } else notifications.show({ message: t('webAiCredits.notPaidYet') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  if (!data) return null;
  if (data.unlimited) {
    if (!data.enabled && !data.ownKey) return null;
    return (
      <Card withBorder radius="md" padding="lg" id="ai-credits">
        <Group gap="xs">
          <IconSparkles size={18} />
          <Title order={4}>{t('webAiCredits.title')}</Title>
        </Group>
        <Text size="sm" c="dimmed" mt={4}>
          {t(data.ownKey ? 'webAiCredits.ownKey' : 'webAiCredits.unlimited')}
        </Text>
      </Card>
    );
  }

  const byArea = new Map<string, number>();
  for (const r of data.usageByArea) {
    const k = r.service && AREAS.includes(r.service) ? r.service : 'other';
    byArea.set(k, (byArea.get(k) ?? 0) + r.credits);
  }
  const areas = [...byArea.entries()].filter(([, c]) => c >= 1).sort((a, b) => b[1] - a[1]);
  const pct = Math.min(100, data.usedPct ?? 0);

  return (
    <Card withBorder radius="md" padding="lg" id="ai-credits">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start">
          <div>
            <Group gap="xs">
              <IconSparkles size={18} />
              <Title order={4}>{t('webAiCredits.title')}</Title>
              {data.exhausted ? <Badge color="danger">{t('webAiCredits.outTitle')}</Badge> : data.warning ? <Badge color="caution">{t('webAiCredits.warnTitle')}</Badge> : null}
            </Group>
            <Text size="sm" c="dimmed">{t('webAiCredits.subtitle')}</Text>
          </div>
          {data.upsell === 'upgrade' && onUpgrade ? (
            <Button size="sm" onClick={onUpgrade}>{t('webAiCredits.upgrade')}</Button>
          ) : null}
        </Group>
        <div>
          <Group justify="space-between" mb={4}>
            <Text fw={700} size="lg">{t('webAiCredits.left', { left: fmt(data.left) })}</Text>
            {data.resetsAt ? <Text size="sm" c="dimmed">{t('webAiCredits.resets', { date: dayjs(data.resetsAt).format('D MMM') })}</Text> : null}
          </Group>
          <Progress value={pct} color={data.exhausted ? 'danger' : data.warning ? 'caution' : 'primary'} />
          <Group justify="space-between" mt={4}>
            <Text size="xs" c="dimmed">
              {t(data.period === 'trial' ? 'webAiCredits.usedTrial' : 'webAiCredits.used', { used: fmt(data.used), allowance: fmt(data.allowance) })}
            </Text>
            {(data.topupLeft ?? 0) > 0 ? <Text size="xs" c="dimmed">{t('webAiCredits.topupLeft', { n: fmt(data.topupLeft) })}</Text> : null}
          </Group>
        </div>

        {data.exhausted ? <Alert color="danger">{t('webAiCredits.outBody')}</Alert> : null}

        <div>
          <Text fw={600}>{t('webAiCredits.packsTitle')}</Text>
          {data.topup.allowed ? (
            <>
              <Text size="sm" c="dimmed" mb="xs">{t('webAiCredits.packsBody', { days: data.topup.validityDays })}</Text>
              <SimpleGrid cols={{ base: 1, sm: 3 }}>
                {data.topup.packs.map((p) => (
                  <Card key={p.id} withBorder radius="md" padding="sm">
                    <Text fw={700}>{t('webAiCredits.pack', { credits: fmt(p.credits) })}</Text>
                    <Text size="sm" c="dimmed">{data.topup.currency === 'USD' ? money(p.priceWithGst, 'USD') : t('webAiCredits.packPrice', { price: money(p.priceWithGst, 'INR') })}</Text>
                    <Button mt="xs" size="xs" fullWidth loading={buy.isPending && buy.variables === p.id} onClick={() => buy.mutate(p.id)}>
                      {t('webAiCredits.buyPack')}
                    </Button>
                  </Card>
                ))}
              </SimpleGrid>
              {pending ? (
                <Group mt="xs">
                  <Button size="xs" variant="default" loading={check.isPending} onClick={() => check.mutate(pending)}>
                    {t('webAiCredits.checkPaid')}
                  </Button>
                </Group>
              ) : null}
            </>
          ) : (
            <Text size="sm" c="dimmed">{t('webAiCredits.packsUpgradeFirst')}</Text>
          )}
        </div>

        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
          <div>
            <Text fw={600}>{t('webAiCredits.costsTitle')}</Text>
            <Text size="xs" c="dimmed" mb={4}>{t('webAiCredits.costsBody')}</Text>
            <Table>
              <Table.Tbody>
                {data.actionCosts.filter((c) => c.credits > 0).map((c) => (
                  <Table.Tr key={c.action}>
                    <Table.Td><Text size="sm">{t(`webAiCredits.action.${c.action}` as AppKey)}</Text></Table.Td>
                    <Table.Td ta="right"><Text size="sm">{t('webAiCredits.credits', { n: c.credits < 1 ? c.credits : fmt(c.credits) })}</Text></Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </div>
          {areas.length ? (
            <div>
              <Text fw={600} mb={4}>{t('webAiCredits.areaTitle')}</Text>
              <Table>
                <Table.Tbody>
                  {areas.map(([k, c]) => (
                    <Table.Tr key={k}>
                      <Table.Td><Text size="sm">{t(`webAiCredits.area.${k}` as AppKey)}</Text></Table.Td>
                      <Table.Td ta="right"><Text size="sm">{t('webAiCredits.credits', { n: fmt(c) })}</Text></Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </div>
          ) : null}
        </SimpleGrid>
      </Stack>
    </Card>
  );
}
