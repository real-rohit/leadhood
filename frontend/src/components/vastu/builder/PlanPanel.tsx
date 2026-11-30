'use client';

import { Stack, Table, Text, Title } from '@mantine/core';
import { useT, type AppT } from '@/i18n/app';
import type { Phase, PaymentStep, ProjectPlan } from '../lib';
import type { Fmt } from './BuilderTab';

type Props = { plan: ProjectPlan; total: number; fmt: Fmt };

const phaseName = (t: AppT, p: Phase) => t(`webVastu.bt.ph_${p.key}` as never, { name: p.storey ?? '' });
const payName = (t: AppT, p: PaymentStep) => t(`webVastu.bt.pay_${p.key}` as never, { name: p.storey ?? '' });
/** Phase colour group (builder.css): structure, services, finishing, handover. */
const GROUP: Record<Phase['key'], string> = {
  site: 'structure', foundation: 'structure', frame: 'structure', brickwork: 'structure',
  roughin: 'services', fixtures: 'services', ceiling: 'finish', plaster: 'finish', flooring: 'finish', doors: 'finish', painting: 'finish', handover: 'handover',
};

/** CSV rows of the programme and the payment schedule. */
export function planCsv(t: AppT, plan: ProjectPlan): (string | number)[][] {
  return [
    [t('webVastu.bt.progTitle')],
    [t('webVastu.bt.phase'), t('webVastu.bt.startWk'), t('webVastu.bt.endWk'), t('webVastu.bt.weeks')],
    ...plan.phases.map(p => [phaseName(t, p), p.start + 1, p.end, p.weeks]),
    [t('webVastu.bt.total'), '', plan.totalWeeks, plan.totalWeeks],
    [],
    [t('webVastu.bt.payTitle')],
    [t('webVastu.bt.milestone'), t('webVastu.bt.dueWk'), t('webVastu.bt.pct'), t('webVastu.bt.amount')],
    ...plan.payments.map(p => [payName(t, p), p.week, p.pct, p.amount]),
  ];
}

/** Construction programme as a simple Gantt (one bar per phase, by week) and the payment schedule. */
export function PlanPanel({ plan, total, fmt }: Props) {
  const { t } = useT();
  const W = Math.max(1, plan.totalWeeks), pc = (w: number) => `${(w / W) * 100}%`;
  const step = W > 48 ? 8 : W > 24 ? 4 : 2;
  const ticks = Array.from({ length: Math.floor(W / step) + 1 }, (_, i) => i * step).filter(w => w < W);
  return (
    <Stack gap="lg">
      <section className="vastu-builder-section">
        <Title order={5}>{t('webVastu.bt.progTitle')}</Title>
        <Text size="sm" c="dimmed" mb="xs">{t('webVastu.bt.progTotal', { n: plan.totalWeeks, m: fmt(plan.totalWeeks / 4.33, 1) })}</Text>
        <div className="vastu-gantt">
          <div className="vastu-gantt-row vastu-gantt-axis">
            <div className="vastu-gantt-label" />
            <div className="vastu-gantt-track">
              {ticks.map(w => <span key={w} className="vastu-gantt-tick" style={{ left: pc(w) }}>{t('webVastu.bt.wkShort', { n: w + 1 })}</span>)}
            </div>
          </div>
          {plan.phases.map((p, i) => (
            <div key={`${p.key}${i}`} className="vastu-gantt-row">
              <div className="vastu-gantt-label">{phaseName(t, p)}</div>
              <div className="vastu-gantt-track">
                {ticks.map(w => <span key={w} className="vastu-gantt-grid" style={{ left: pc(w) }} />)}
                <div className={`vastu-gantt-bar is-${GROUP[p.key]}`} style={{ left: pc(p.start), width: pc(p.weeks) }} title={`${phaseName(t, p)}: ${p.start + 1}–${p.end}`}>
                  <span>{p.weeks}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
        <Text size="xs" c="dimmed" mt={4}>{t('webVastu.bt.progNote')}</Text>
      </section>

      <section className="vastu-builder-section">
        <Table withTableBorder striped className="vastu-builder-table" fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webVastu.bt.phase')}</Table.Th>
              <Table.Th ta="right">{t('webVastu.bt.startWk')}</Table.Th>
              <Table.Th ta="right">{t('webVastu.bt.endWk')}</Table.Th>
              <Table.Th ta="right">{t('webVastu.bt.weeks')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {plan.phases.map((p, i) => (
              <Table.Tr key={`${p.key}${i}`}>
                <Table.Td className="vastu-builder-wrap">{phaseName(t, p)}</Table.Td>
                <Table.Td ta="right">{p.start + 1}</Table.Td>
                <Table.Td ta="right">{p.end}</Table.Td>
                <Table.Td ta="right">{p.weeks}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.payTitle')}</Title>
        <Table withTableBorder striped className="vastu-builder-table" fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webVastu.bt.milestone')}</Table.Th>
              <Table.Th ta="right">{t('webVastu.bt.dueWk')}</Table.Th>
              <Table.Th ta="right">{t('webVastu.bt.pct')}</Table.Th>
              <Table.Th ta="right">{t('webVastu.bt.amount')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {plan.payments.map((p, i) => (
              <Table.Tr key={`${p.key}${i}`}>
                <Table.Td className="vastu-builder-wrap">{payName(t, p)}</Table.Td>
                <Table.Td ta="right">{p.week}</Table.Td>
                <Table.Td ta="right">{fmt(p.pct, p.pct % 1 ? 2 : 0)} %</Table.Td>
                <Table.Td ta="right">₹{fmt(p.amount)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
          <Table.Tfoot>
            <Table.Tr><Table.Th colSpan={2}>{t('webVastu.bt.total')}</Table.Th><Table.Th ta="right">100 %</Table.Th><Table.Th ta="right">₹{fmt(total)}</Table.Th></Table.Tr>
          </Table.Tfoot>
        </Table>
      </section>
    </Stack>
  );
}
