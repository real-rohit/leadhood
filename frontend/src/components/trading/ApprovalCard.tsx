'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Anchor, Badge, Button, Card, Group, NumberInput, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowRight, IconCheck, IconX } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { TradingService, type TradeApproval, type TradeApprovalDecision } from '@/services/trading.service';
import { SidesLine, codeLabel, dateTime, errText, tradeCard } from './trading-format';

/**
 * One trade approval with one-click Approve / Reject / Counter (POST approvals/:id/decide).
 * The context line is the same one approvers get on WhatsApp.
 */
export function ApprovalCard({ approval, showDeal = true }: { approval: TradeApproval; showDeal?: boolean }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [countering, setCountering] = useState(false);
  const [counter, setCounter] = useState<number | ''>('');
  const decide = useMutation({
    mutationFn: (body: { decision: TradeApprovalDecision; counter?: number }) => TradingService.decide(approval.id, body),
    onSuccess: (r, body) => {
      // The decision is saved even when its action could not run (e.g. the vendor has not reconfirmed yet): say so.
      if (r?.executed && r.executed.ok === false) {
        notifications.show({ color: 'yellow', message: t('webTrading.approval.notRun') + (r.executed.error ? ' ' + errText({ message: r.executed.error }, t) : '') });
      } else {
        notifications.show({ color: 'green', message: t(`webTrading.approval.done.${body.decision}`) });
      }
      setCountering(false);
      void qc.invalidateQueries({ queryKey: ['trading'] });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  const pending = !approval.status || approval.status === 'pending';

  return (
    <Card padding="sm" radius="md" style={tradeCard}>
      <Stack gap={6}>
        <Group justify="space-between" gap="xs" wrap="wrap">
          <Group gap="xs">
            <Badge color="orange" variant="light" tt="none">
              {codeLabel(t, 'trigger', approval.trigger)}
            </Badge>
            {showDeal ? (
              <Anchor component={Link} href={`/dashboard/trading/deals/${approval.dealId}`} size="sm" fw={600}>
                {approval.dealNo ? t('webTrading.dealNo', { n: approval.dealNo }) : t('webTrading.openDeal')}
              </Anchor>
            ) : null}
          </Group>
          <Text size="xs" c="dimmed">
            {dateTime(approval.createdAt, locale)}
          </Text>
        </Group>
        <SidesLine customerName={approval.customerName} vendorName={approval.vendorName} />
        <Text size="sm">{approval.contextLine}</Text>
        {!pending ? (
          <Badge variant="outline" color="gray" tt="none" w="fit-content">
            {codeLabel(t, 'approvalStatus', approval.status)}
          </Badge>
        ) : countering ? (
          <Group align="flex-end" gap="xs" wrap="wrap">
            <NumberInput
              size="xs"
              label={t('webTrading.approval.counterRate')}
              value={counter}
              onChange={(v) => setCounter(typeof v === 'number' ? v : '')}
              min={0}
              w={140}
            />
            <Button size="xs" variant="default" onClick={() => setCountering(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              size="xs"
              color="blue"
              disabled={counter === ''}
              loading={decide.isPending}
              onClick={() => counter !== '' && decide.mutate({ decision: 'counter', counter })}
            >
              {t('webTrading.approval.sendCounter')}
            </Button>
          </Group>
        ) : (
          <Group gap="xs" justify="flex-end" wrap="wrap">
            <Button size="xs" variant="default" leftSection={<IconX size={14} />} loading={decide.isPending} onClick={() => decide.mutate({ decision: 'reject' })}>
              {t('webTrading.approval.reject')}
            </Button>
            <Button size="xs" variant="light" color="blue" leftSection={<IconArrowRight size={14} />} onClick={() => setCountering(true)}>
              {t('webTrading.approval.counter')}
            </Button>
            <Button size="xs" color="green" leftSection={<IconCheck size={14} />} loading={decide.isPending} onClick={() => decide.mutate({ decision: 'approve' })}>
              {t('webTrading.approval.approve')}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
