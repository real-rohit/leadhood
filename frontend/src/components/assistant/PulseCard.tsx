'use client';

import { useEffect, useRef, useState } from 'react';
import { Avatar, Badge, Box, Button, Group, Stack, Text } from '@mantine/core';
import { IconArrowDownRight, IconArrowUpRight, IconMinus, IconBolt } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { BriefingPulse, PulseMetric } from '@/services/assistant.service';

/** Counts from 0 up to `value` (ease-out), restarting when the value changes. */
function useCountUp(value: number, ms = 900, delay = 0) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    let raf = 0;
    let start = 0;
    const begin = from.current;
    const timer = window.setTimeout(() => {
      const step = (ts: number) => {
        if (!start) start = ts;
        const p = Math.min(1, (ts - start) / ms);
        const eased = 1 - Math.pow(1 - p, 3);
        const v = begin + (value - begin) * eased;
        setShown(v);
        if (p < 1) raf = requestAnimationFrame(step);
        else from.current = value;
      };
      raf = requestAnimationFrame(step);
    }, delay);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [value, ms, delay]);
  return shown;
}

/** Metrics where a rise is bad news (overdue work, customers waiting…). */
const LOWER_IS_BETTER = /overdue|waiting|missed|lost|pending|late|unanswered/i;

function Metric({ metric, index }: { metric: PulseMetric; index: number }) {
  const { t, locale } = useT();
  const shown = useCountUp(metric.today, 900, 150 + index * 120);
  const isInt = Number.isInteger(metric.today);
  const diff = metric.today - metric.avg7;
  const flat = Math.abs(diff) < Math.max(0.5, metric.avg7 * 0.05);
  const up = diff > 0;
  const good = flat ? null : LOWER_IS_BETTER.test(metric.key) ? !up : up;
  const color = good === null ? 'var(--color-text-muted)' : good ? 'var(--color-status-success-fg)' : 'var(--color-status-danger-fg)';
  const pct = metric.avg7 > 0 ? Math.round((Math.abs(diff) / metric.avg7) * 100) : null;
  const Arrow = flat ? IconMinus : up ? IconArrowUpRight : IconArrowDownRight;
  return (
    <div className="vq-metric vq-rise" style={{ ['--vq-i' as string]: index + 1 }}>
      <Text size="xs" c="dimmed" fw={600} lineClamp={2} title={metric.label}>
        {metric.label}
      </Text>
      <Group gap={6} align="baseline" wrap="wrap" style={{ rowGap: 0 }}>
        <span className="vq-metric__value">
          {isInt ? Math.round(shown).toLocaleString(locale) : shown.toFixed(1)}
        </span>
        <Group gap={2} wrap="nowrap" style={{ color }}>
          <Arrow size={16} stroke={2.2} />
          {pct !== null && !flat ? (
            <Text size="xs" fw={700} style={{ color }}>
              {pct}%
            </Text>
          ) : null}
        </Group>
      </Group>
      <Text size="10px" c="dimmed">
        {t('webAgent.pulse.avg7', { n: Number.isInteger(metric.avg7) ? metric.avg7 : metric.avg7.toFixed(1) })}
      </Text>
    </div>
  );
}

function HeartbeatLine() {
  // One beat repeated across the card; the bright dash runs along it.
  const beat = (x: number) =>
    `L${x} 30 L${x + 14} 30 L${x + 20} 18 L${x + 26} 42 L${x + 32} 8 L${x + 38} 36 L${x + 44} 30 L${x + 70} 30`;
  const d = `M0 30 ${[0, 1, 2, 3, 4].map((i) => beat(20 + i * 120)).join(' ')} L640 30`;
  return (
    <svg className="vq-pulse__line" viewBox="0 0 640 54" preserveAspectRatio="none" aria-hidden>
      <path className="is-base" d={d} />
      <path d={d} />
    </svg>
  );
}

/**
 * "Business pulse" on top of the briefing: today's numbers counting up with
 * trend arrows against the 7-day average, insights, and (owner/admin) the
 * members who need a push with a one-tap Nudge.
 */
/** "9:05 am" when the numbers were counted over 30 min ago (the morning edition's copy), else null. */
function staleTime(asOf: string | undefined, locale: string): string | null {
  if (!asOf) return null;
  const at = new Date(asOf);
  if (Number.isNaN(at.getTime()) || Date.now() - at.getTime() < 30 * 60_000) return null;
  return at.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

export function PulseCard({
  pulse,
  canDirect,
  onInsight,
  onNudge,
}: {
  pulse: BriefingPulse;
  canDirect: boolean;
  onInsight: (text: string) => void;
  onNudge: (person: { userId: string; name: string; overdue: number; hotWaiting: number }) => void;
}) {
  const { t, locale } = useT();
  const asOf = staleTime(pulse.asOf, locale);
  return (
    <div className="vq-card vq-pulse">
      <HeartbeatLine />
      <Stack gap="sm" style={{ position: 'relative', zIndex: 1 }}>
        <Group gap={8} wrap="nowrap">
          {asOf ? null : <span className="vq-pulse__dot" />}
          <Text size="xs" fw={700} c="dimmed" tt="uppercase">
            {asOf
              ? t(canDirect ? 'webAgent.pulse.titleOrgAsOf' : 'webAgent.pulse.titleMineAsOf', { time: asOf })
              : canDirect
                ? t('webAgent.pulse.titleOrg')
                : t('webAgent.pulse.titleMine')}
          </Text>
        </Group>
        {pulse.headline ? (
          <Text fw={700} size="md">
            {pulse.headline}
          </Text>
        ) : null}

        {pulse.metrics.length ? (
          <div className="vq-metric-grid">
            {pulse.metrics.map((m, i) => (
              <Metric key={m.key} metric={m} index={i} />
            ))}
          </div>
        ) : null}

        {pulse.insights.length ? (
          <Group gap={6}>
            {pulse.insights.map((insight, i) => (
              <Badge
                key={`${insight}-${i}`}
                variant="light"
                color="accent"
                radius="xl"
                size="lg"
                leftSection={<IconBolt size={12} />}
                className="vq-rise"
                style={{
                  ['--vq-i' as string]: i + pulse.metrics.length + 1,
                  textTransform: 'none',
                  cursor: 'pointer',
                  height: 'auto',
                  whiteSpace: 'normal',
                  paddingBlock: 4,
                }}
                // The label clips to one line by default; on a phone the insight was cut mid-sentence.
                styles={{ label: { whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip' } }}
                onClick={() => onInsight(insight)}
              >
                {insight}
              </Badge>
            ))}
          </Group>
        ) : null}

        {canDirect && pulse.behind.length ? (
          <Box>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
              {t('webAgent.pulse.needsPush')}
            </Text>
            <Stack gap={4}>
              {pulse.behind.map((p, i) => (
                <Group
                  key={p.userId}
                  justify="space-between"
                  wrap="nowrap"
                  className="vq-rise"
                  style={{ ['--vq-i' as string]: i + 2 }}
                >
                  <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
                    <Avatar size={28} radius="xl" color="danger" variant="light">
                      {p.name.slice(0, 1).toUpperCase()}
                    </Avatar>
                    <Box style={{ minWidth: 0 }}>
                      <Text size="sm" fw={600} truncate>
                        {p.name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {[
                          p.overdue ? t('webAgent.pulse.overdueN', { n: p.overdue }) : null,
                          p.hotWaiting ? t('webAgent.pulse.waitingN', { n: p.hotWaiting }) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </Box>
                  </Group>
                  <Button size="compact-sm" variant="light" color="warning" radius="xl" onClick={() => onNudge(p)}>
                    {t('webAgent.pulse.nudge')}
                  </Button>
                </Group>
              ))}
            </Stack>
          </Box>
        ) : null}
      </Stack>
    </div>
  );
}
