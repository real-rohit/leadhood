'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dayjs from 'dayjs';
import { ActionIcon, Badge, Box, Button, Divider, Group, Popover, Progress, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconInfinity, IconKey, IconSparkles } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { aiCreditsService, type AiSpendSummary } from '@/services/ai-credits.service';

/**
 * Whole credits from 10 up, rounded down like the quota line (displayCredits), so "This month"
 * and "Monthly credits" show the same number; one decimal below 10 (a quiet day still shows 0.4).
 */
const fmt = (n: number) =>
  n >= 10 || n === 0
    ? Math.floor(n).toLocaleString('en-IN')
    : n.toLocaleString('en-IN', { maximumFractionDigits: 1, minimumFractionDigits: 0 });

const CLOSE_DELAY_MS = 150;

/** Owner / admin only. Same query key family as the credits banner, so a top-up refreshes both. */
export const AI_SPEND_QUERY_KEY = ['ai-credits', 'summary'] as const;

function barColor(s: AiSpendSummary) {
  if (s.exhausted) return 'danger';
  if (s.warning || s.usedPct >= s.warnPct) return 'caution';
  return 'primary';
}

/**
 * Dashboard header, top right: today's AI spend in credits. Hover (or tap) opens today / this week
 * / this month, the monthly quota with a bar, top-up credits, and Buy extra credits or Upgrade plan.
 * Internal (exempt) workspaces see used / ∞ and no buy button; own-key workspaces see a short note.
 */
export function AiSpendWidget() {
  const { t } = useT();
  const role = useAuthStore((s) => String(s.userProfile?.role || '').toLowerCase());
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const { hasPermission } = usePermissions();
  const allowed = role === 'owner' || role === 'admin';
  const canBill = hasPermission(Permission.MANAGE_BILLING);
  const [opened, setOpened] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { data } = useQuery({
    queryKey: [...AI_SPEND_QUERY_KEY, orgId],
    queryFn: aiCreditsService.summary,
    enabled: allowed && !!orgId,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  // Loading or a failed load stays out of the way: the header is not the place for an error.
  if (!allowed || !data) return null;

  const open = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpened(true);
  };
  const closeSoon = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpened(false), CLOSE_DELAY_MS);
  };
  const hover = { onMouseEnter: open, onMouseLeave: closeSoon };

  const ownKey = data.mode === 'own_key';
  const internal = data.mode === 'internal';
  const metered = data.mode === 'metered';
  const tone = metered ? barColor(data) : 'neutral';
  const label = ownKey ? t('webAiCredits.widget.ownKeyShort') : t('webAiCredits.widget.today', { n: fmt(data.today) });
  const aria = t('webAiCredits.widget.aria', { n: fmt(data.today) });
  const Icon = ownKey ? IconKey : internal ? IconInfinity : IconSparkles;
  const billingHref = (hash: string) => `/dashboard/settings/billing#${hash}`;

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-end"
      withArrow
      shadow="md"
      radius="md"
      width={300}
      trapFocus={false}
      returnFocus
    >
      <Popover.Target>
        <Box {...hover}>
          {/* Phone: icon only. Wider: a pill with today's spend. */}
          <ActionIcon
            hiddenFrom="sm"
            variant={tone === 'neutral' || tone === 'primary' ? 'subtle' : 'light'}
            color={tone === 'primary' ? 'neutral' : tone}
            size="lg"
            radius="xl"
            aria-label={aria}
            aria-expanded={opened}
            onClick={() => setOpened((o) => !o)}
          >
            <Icon size={20} stroke={1.5} />
          </ActionIcon>
          <UnstyledButton
            visibleFrom="sm"
            aria-label={aria}
            aria-expanded={opened}
            onClick={() => setOpened((o) => !o)}
            onFocus={open}
            onBlur={closeSoon}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 32,
              padding: '0 12px',
              borderRadius: 999,
              border: '1px solid var(--color-border-default)',
              background: tone === 'neutral' || tone === 'primary' ? 'transparent' : `var(--mantine-color-${tone}-light)`,
              color: tone === 'neutral' || tone === 'primary' ? 'var(--mantine-color-text)' : `var(--mantine-color-${tone}-light-color)`,
              whiteSpace: 'nowrap',
            }}
          >
            <Icon size={16} stroke={1.6} />
            <Text component="span" size="sm" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {label}
            </Text>
          </UnstyledButton>
        </Box>
      </Popover.Target>
      <Popover.Dropdown {...hover} p="md">
        <Stack gap="sm">
          <Group justify="space-between" gap="xs" wrap="nowrap">
            <Text fw={700} size="sm">
              {t('webAiCredits.widget.title')}
            </Text>
            {internal ? (
              <Badge size="sm" variant="light" color="neutral">
                {t('webAiCredits.widget.internal')}
              </Badge>
            ) : ownKey ? (
              <Badge size="sm" variant="light" color="neutral">
                {t('webAiCredits.widget.ownKeyShort')}
              </Badge>
            ) : null}
          </Group>

          {ownKey ? (
            <Text size="sm" c="dimmed">
              {t('webAiCredits.ownKey')}
            </Text>
          ) : (
            <Stack gap={4}>
              {(
                [
                  ['webAiCredits.widget.todayLabel', data.today],
                  ['webAiCredits.widget.weekLabel', data.week],
                  ['webAiCredits.widget.monthLabel', data.month],
                ] as const
              ).map(([key, n]) => (
                <Group key={key} justify="space-between" gap="xs" wrap="nowrap">
                  <Text size="sm" c="dimmed">
                    {t(key)}
                  </Text>
                  <Text size="sm" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {t('webAiCredits.widget.credits', { n: fmt(n) })}
                  </Text>
                </Group>
              ))}
            </Stack>
          )}

          {metered && data.quotaTotal != null ? (
            <>
              <Divider />
              <Stack gap={6}>
                <Group justify="space-between" gap="xs" wrap="nowrap">
                  <Text size="sm" c="dimmed">
                    {t(data.creditPeriod === 'trial' ? 'webAiCredits.widget.quotaTrial' : 'webAiCredits.widget.quotaMonth')}
                  </Text>
                  <Text size="sm" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {data.quotaUsed.toLocaleString('en-IN')} / {data.quotaTotal.toLocaleString('en-IN')}
                  </Text>
                </Group>
                <Progress
                  value={Math.min(100, data.usedPct)}
                  color={barColor(data)}
                  size="sm"
                  radius="xl"
                  aria-label={`${Math.round(data.usedPct)}%`}
                />
                <Group justify="space-between" gap="xs" wrap="nowrap">
                  <Text size="xs" c={data.warning || data.exhausted ? `${barColor(data)}.7` : 'dimmed'} fw={data.warning || data.exhausted ? 600 : 400}>
                    {t('webAiCredits.widget.remaining', { n: (data.remaining ?? 0).toLocaleString('en-IN') })}
                  </Text>
                  {data.resetsAt ? (
                    <Text size="xs" c="dimmed">
                      {t('webAiCredits.widget.resets', { date: dayjs(data.resetsAt).format('D MMM') })}
                    </Text>
                  ) : null}
                </Group>
              </Stack>
            </>
          ) : null}

          {internal ? (
            <>
              <Divider />
              <Group justify="space-between" gap="xs" wrap="nowrap">
                <Text size="sm" c="dimmed">
                  {t(data.creditPeriod === 'trial' ? 'webAiCredits.widget.quotaTrial' : 'webAiCredits.widget.quotaMonth')}
                </Text>
                <Text size="sm" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {data.quotaUsed.toLocaleString('en-IN')} / ∞
                </Text>
              </Group>
              <Text size="xs" c="dimmed">
                {t('webAiCredits.widget.internalBody')}
              </Text>
            </>
          ) : null}

          {data.mode === 'not_enforced' ? (
            <Text size="xs" c="dimmed">
              {t('webAiCredits.widget.notEnforced')}
            </Text>
          ) : null}

          {!ownKey && data.topupBalance > 0 ? (
            <Group justify="space-between" gap="xs" wrap="nowrap">
              <Text size="sm" c="dimmed">
                {t('webAiCredits.widget.topup')}
              </Text>
              <Text size="sm" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {data.topupBalance.toLocaleString('en-IN')}
              </Text>
            </Group>
          ) : null}

          {metered && data.cta !== 'none' ? (
            canBill ? (
              <Group gap="xs" grow>
                <Button
                  component={Link}
                  href={billingHref(data.cta === 'topup' ? 'ai-credits' : 'choose-plan')}
                  size="xs"
                  color={data.exhausted ? 'danger' : 'primary'}
                  onClick={() => setOpened(false)}
                >
                  {t(data.cta === 'topup' ? 'webAiCredits.widget.buyExtra' : 'webAiCredits.upgrade')}
                </Button>
                <Button component={Link} href={billingHref('ai-credits')} size="xs" variant="default" onClick={() => setOpened(false)}>
                  {t('webAiCredits.widget.details')}
                </Button>
              </Group>
            ) : data.warning || data.exhausted ? (
              <Text size="xs" c="dimmed">
                {t('webAiCredits.askOwner')}
              </Text>
            ) : null
          ) : null}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
