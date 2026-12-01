'use client';

import { Alert, Button, Group, Text } from '@mantine/core';
import { IconAlertTriangle, IconSparkles } from '@tabler/icons-react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { aiCreditsService } from '@/services/ai-credits.service';

/**
 * Dashboard banner: AI credits at the warning level (80%) or used up. The owner gets
 * Upgrade plan / Buy credits; other members are told to ask the owner.
 */
export function AiCreditsBanner() {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const { data } = useQuery({
    queryKey: ['ai-credits'],
    queryFn: aiCreditsService.status,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
    retry: false,
  });
  if (!data || data.unlimited || !(data.warning || data.exhausted)) return null;
  const canBill = hasPermission(Permission.MANAGE_BILLING);
  const out = !!data.exhausted;
  return (
    <Alert
      color={out ? 'danger' : 'caution'}
      icon={out ? <IconAlertTriangle size={18} /> : <IconSparkles size={18} />}
      title={t(out ? 'webAiCredits.outTitle' : 'webAiCredits.warnTitle')}
      mb="md"
    >
      <Group justify="space-between" gap="sm" wrap="wrap">
        <Text size="sm" style={{ flex: 1, minWidth: 240 }}>
          {out
            ? t('webAiCredits.outBody')
            : t('webAiCredits.warnBody', { pct: Math.round(data.usedPct ?? 0), left: (data.left ?? 0).toLocaleString('en-IN') })}
          {!canBill ? ` ${t('webAiCredits.askOwner')}` : ''}
        </Text>
        {canBill ? (
          <Button component={Link} href="/dashboard/settings/billing#ai-credits" size="xs" color={out ? 'danger' : undefined}>
            {t(data.upsell === 'topup' ? 'webAiCredits.buy' : 'webAiCredits.upgrade')}
          </Button>
        ) : null}
      </Group>
    </Alert>
  );
}
