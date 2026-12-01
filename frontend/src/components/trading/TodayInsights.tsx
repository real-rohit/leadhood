'use client';

import Link from 'next/link';
import { Alert, Anchor, Badge, Button, Group, Stack, Table, Text } from '@mantine/core';
import { IconRocket } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useT, type AppKey } from '@/i18n/app';
import { TradingService, isRouteMissing } from '@/services/trading.service';
import { EmptyLine, NotLive, Panel, autonomyLabel } from './trading-format';

const soft = <T,>(p: Promise<T>) => p.then((data) => ({ data, missing: false })).catch((err) => (isRouteMissing(err) ? { data: null, missing: true } : Promise.reject(err)));

/** Owner / admin: steps whose approvals were nearly all OK'd unedited, ready for Auto. */
export function AutonomySuggestions() {
  const { t } = useT();
  const q = useQuery({ queryKey: ['trading', 'autonomy-suggestions'], queryFn: () => soft(TradingService.autonomySuggestions()), retry: false, staleTime: 10 * 60_000 });
  const list = q.data?.data ?? [];
  if (q.isLoading || q.isError || q.data?.missing || !list.length) return null;
  return (
    <Alert color="teal" variant="light" icon={<IconRocket size={18} />} title={t('webTrading.suggest.title')}>
      <Stack gap={4}>
        {list.map((s) => (
          <Text key={s.step} size="sm">
            {t('webTrading.suggest.line', {
              step: t(`webTrading.step.${s.step}` as AppKey),
              unedited: s.unedited,
              approvals: s.approvals,
              pct: s.uneditedPct,
              current: autonomyLabel(t, s.current),
            })}
          </Text>
        ))}
        <Button component={Link} href="/dashboard/settings/trading" size="xs" variant="light" color="teal" w="fit-content" mt={4}>
          {t('webTrading.suggest.open')}
        </Button>
      </Stack>
    </Alert>
  );
}

const pct = (v: number | null) => (v === null || v === undefined ? '—' : `${Math.round(v)}%`);
const GRADE_COLOR: Record<string, string> = { A: 'green', B: 'teal', C: 'yellow', D: 'red' };

/** Owner / admin: how each vendor did over the last deals (reply speed, rate kept, QC, breakage, complaints). */
export function VendorScorecard() {
  const { t } = useT();
  const q = useQuery({ queryKey: ['trading', 'vendor-scorecard'], queryFn: () => soft(TradingService.vendorScorecard()), retry: false, staleTime: 10 * 60_000 });
  const rows = q.data?.data ?? [];
  return (
    <Panel title={t('webTrading.score.title')}>
      <Text size="xs" c="dimmed">
        {t('webTrading.score.hint')}
      </Text>
      {q.isLoading ? (
        <EmptyLine>{t('app.loading')}</EmptyLine>
      ) : q.data?.missing ? (
        <NotLive t={t} />
      ) : q.isError ? null : !rows.length ? (
        <EmptyLine>{t('webTrading.score.empty')}</EmptyLine>
      ) : (
        <Table.ScrollContainer minWidth={640}>
          <Table verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webTrading.col.vendor')}</Table.Th>
                <Table.Th>{t('webTrading.col.grade')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.score.reply')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.score.replyRate')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.score.rateKept')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.score.qcPass')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.score.breakage')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.deal.complaints')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.score.deals')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.slice(0, 15).map((r) => (
                <Table.Tr key={r.vendorLeadId}>
                  <Table.Td>
                    <Anchor component={Link} href={`/dashboard/leads/${r.vendorLeadId}`} size="sm">
                      {r.vendorName || t('webTrading.deal.vendor')}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>
                    {r.grade ? (
                      <Badge color={GRADE_COLOR[r.grade]} variant="light">
                        {r.grade}
                      </Badge>
                    ) : (
                      '—'
                    )}
                  </Table.Td>
                  <Table.Td ta="right">{r.medianReplyMinutes == null ? '—' : t('webTrading.score.minutes', { n: Math.round(r.medianReplyMinutes) })}</Table.Td>
                  <Table.Td ta="right">{pct(r.replyRatePct)}</Table.Td>
                  <Table.Td ta="right">{pct(r.rateAccuracyPct)}</Table.Td>
                  <Table.Td ta="right">{pct(r.qcPassPct)}</Table.Td>
                  <Table.Td ta="right">{pct(r.breakagePct)}</Table.Td>
                  <Table.Td ta="right">{r.complaints}</Table.Td>
                  <Table.Td ta="right">{r.deals}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Group />
    </Panel>
  );
}
