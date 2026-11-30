'use client';

import React, { useState } from 'react';
import { Badge, Button, Card, Group, NumberInput, Select, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

export type MissedTaskFallbackPolicy = {
  missedTaskFallbackEnabled: boolean;
  fallbackAfterHours: number;
  fallbackInstanceId: string | null;
  fallbackMaxPerDay: number;
  fallbackRepeatDays: number;
  fallbackScope: 'personal_only' | 'all_chats';
  fallbackDefaultTemplateId: string | null;
};

type FallbackLog = { summary: { total: number; sent: number; replied: number; skipped: number } };
type TemplateOptions = { instances: Array<{ id: string; name: string | null; phoneNumber: string | null }> };
type TemplateRow = { id: string; name: string; category: string; status: string };

/**
 * Missed task → DoubleTick fallback (PRD 2026-10-25): a lead task overdue N hours with no agent
 * work gets one approved Utility template from the official number. Part of the follow-up policy
 * (saved with "Save follow-up policy").
 */
export function MissedTaskFallbackCard({
  policy,
  onChange,
  onSave,
  saving,
}: {
  policy: MissedTaskFallbackPolicy;
  onChange: (patch: Partial<MissedTaskFallbackPolicy>) => void;
  onSave: () => void;
  saving?: boolean;
}) {
  const { t } = useT();
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const [from] = useState(() => new Date(Date.now() - 7 * 86400_000).toISOString());
  const { data: log } = useQuery<FallbackLog>({
    queryKey: ['missed-task-fallbacks', from],
    queryFn: () => api.get(`/v1/followups/missed-task-fallbacks?from=${encodeURIComponent(from)}&limit=500`),
    refetchInterval: 120000,
  });
  const { data: options } = useQuery<TemplateOptions>({
    queryKey: ['whatsapp-template-options', orgId],
    queryFn: () => api.get(`/organizations/${orgId}/whatsapp-templates/options`),
    enabled: !!orgId,
  });
  const instanceId = policy.fallbackInstanceId || options?.instances?.[0]?.id || null;
  const { data: templateList } = useQuery<{ templates: TemplateRow[] }>({
    queryKey: ['missed-fallback-templates', instanceId],
    queryFn: () => api.get(`/organizations/${orgId}/whatsapp-templates?instanceId=${instanceId}&status=APPROVED`),
    enabled: !!orgId && !!instanceId,
  });
  const disabled = !policy.missedTaskFallbackEnabled;
  const s = log?.summary;

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div>
            <Title order={4}>{t('webAi.fallback.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webAi.fallback.intro')}
            </Text>
          </div>
          <Switch
            checked={policy.missedTaskFallbackEnabled}
            onChange={(e) => onChange({ missedTaskFallbackEnabled: e.currentTarget.checked })}
          />
        </Group>

        {s && s.total > 0 && (
          <Group gap="xs">
            <Text size="xs" c="dimmed">
              {t('webAi.fallback.last7')}
            </Text>
            <Badge variant="light" color="info">{t('webAi.fallback.sentN', { n: s.sent })}</Badge>
            <Badge variant="light" color="success">{t('webAi.fallback.repliedN', { n: s.replied })}</Badge>
            <Badge variant="light" color="neutral">{t('webAi.fallback.skippedN', { n: s.skipped })}</Badge>
          </Group>
        )}

        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <NumberInput
            label={t('webAi.fallback.afterHours')}
            value={policy.fallbackAfterHours}
            onChange={(v) => typeof v === 'number' && onChange({ fallbackAfterHours: v })}
            min={24}
            max={168}
            suffix={t('webAi.page.hrsSuffix')}
            disabled={disabled}
          />
          <NumberInput
            label={t('webAi.fallback.maxPerDay')}
            description={t('webAi.fallback.maxPerDayDesc')}
            value={policy.fallbackMaxPerDay}
            onChange={(v) => typeof v === 'number' && v >= 0 && onChange({ fallbackMaxPerDay: v })}
            min={0}
            max={500}
            disabled={disabled}
          />
          <NumberInput
            label={t('webAi.fallback.repeatDays')}
            value={policy.fallbackRepeatDays}
            onChange={(v) => typeof v === 'number' && v > 0 && onChange({ fallbackRepeatDays: v })}
            min={1}
            max={60}
            suffix={t('webAi.buckets.daysSuffix')}
            disabled={disabled}
          />
        </SimpleGrid>

        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <Select
            label={t('webWaCloud.fallback.number')}
            placeholder={t('webWaCloud.fallback.numberDefault')}
            data={(options?.instances || []).map((i) => ({
              value: i.id,
              label: [i.name, i.phoneNumber].filter(Boolean).join(' · ') || i.id,
            }))}
            value={policy.fallbackInstanceId}
            onChange={(v) => onChange({ fallbackInstanceId: v || null })}
            clearable
            disabled={disabled}
          />
          <Select
            label={t('webAi.fallback.scope')}
            data={[
              { value: 'personal_only', label: t('webAi.fallback.scopePersonal') },
              { value: 'all_chats', label: t('webAi.fallback.scopeAll') },
            ]}
            value={policy.fallbackScope}
            onChange={(v) => v && onChange({ fallbackScope: v as MissedTaskFallbackPolicy['fallbackScope'] })}
            allowDeselect={false}
            disabled={disabled}
          />
          <Select
            label={t('webAi.fallback.defaultTemplate')}
            placeholder="fu_requirement_check"
            data={(templateList?.templates || [])
              .filter((tpl) => tpl.category === 'UTILITY')
              .map((tpl) => ({ value: tpl.id, label: tpl.name }))}
            value={policy.fallbackDefaultTemplateId}
            onChange={(v) => onChange({ fallbackDefaultTemplateId: v || null })}
            searchable
            clearable
            disabled={disabled}
          />
        </SimpleGrid>

        <Text size="xs" c="dimmed">
          {t('webAi.fallback.rules')}
        </Text>
        <Group justify="flex-end">
          <Button onClick={onSave} loading={saving}>
            {t('webAi.page.savePolicy')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
