'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { Alert, Badge, Button, Card, Group, NumberInput, Select, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

export type NotOnWhatsappPolicy = {
  notOnWhatsappAutoTag: boolean;
  notOnWhatsappCheckerInstanceId: string | null;
};

type Instance = {
  id: string;
  name: string | null;
  phoneNumber: string | null;
  provider: string;
  status: string;
  ownedByUserId?: string | null;
};

type ScanResult = {
  dryRun: boolean;
  candidates: number;
  checked: number;
  tagged: number;
  onWhatsapp: number;
  unknown: number;
  recentlyChecked: number;
  untagged: number;
  skippedReason?: string;
  sample: Array<{ conversationId: string; leadName: string | null; phone: string }>;
};

/**
 * "Not in WhatsApp" auto-tag (2026-10-29): numbers behind failed WhatsApp sends are checked with
 * WhatsApp itself (read-only, through an Evolution number) and only the ones WhatsApp says have no
 * account get the tag. Switch + checker number are part of the follow-up policy (saved with "Save
 * follow-up policy"); the scan buttons run POST /v1/followups/not-on-whatsapp/scan right away.
 */
export function NotOnWhatsappCard({
  policy,
  onChange,
  onSave,
  saving,
}: {
  policy: NotOnWhatsappPolicy;
  onChange: (patch: Partial<NotOnWhatsappPolicy>) => void;
  onSave: () => void;
  saving?: boolean;
}) {
  const { t } = useT();
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const [sinceDays, setSinceDays] = useState<number>(30);
  const [result, setResult] = useState<ScanResult | null>(null);

  const { data: instances } = useQuery<Instance[]>({
    queryKey: ['whatsapp-instances', orgId],
    queryFn: () => api.get(`/organizations/${orgId}/whatsapp-instances`),
    enabled: !!orgId,
  });
  const evolution = (instances || []).filter((i) => i.provider === 'evolution' && (i as any).purpose !== 'status_only');

  const scan = useMutation({
    mutationFn: (dryRun: boolean) =>
      api.post<ScanResult>('/v1/followups/not-on-whatsapp/scan', { sinceDays, dryRun }),
    onSuccess: (r) => setResult(r),
    onError: (error: any) =>
      notifications.show({ title: t('app.failed'), message: error.message, color: 'danger' }),
  });

  const runReal = async () => {
    if (await askConfirm(t('webAi.notOnWa.confirmReal', { days: sinceDays }))) scan.mutate(false);
  };

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div>
            <Title order={4}>{t('webAi.notOnWa.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webAi.notOnWa.intro')}
            </Text>
          </div>
          <Switch
            checked={policy.notOnWhatsappAutoTag}
            onChange={(e) => onChange({ notOnWhatsappAutoTag: e.currentTarget.checked })}
          />
        </Group>

        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select
            label={t('webAi.notOnWa.checker')}
            description={t('webAi.notOnWa.checkerDesc')}
            placeholder={t('webAi.notOnWa.checkerDefault')}
            data={evolution.map((i) => ({
              value: i.id,
              label:
                [i.name?.trim(), i.phoneNumber].filter(Boolean).join(' · ') +
                (i.status === 'CONNECTED' ? '' : ` (${t('webAi.notOnWa.disconnected')})`),
            }))}
            value={policy.notOnWhatsappCheckerInstanceId}
            onChange={(v) => onChange({ notOnWhatsappCheckerInstanceId: v || null })}
            searchable
            clearable
          />
        </SimpleGrid>

        <Text size="xs" c="dimmed">
          {t('webAi.notOnWa.rules')}
        </Text>
        <Group justify="flex-end">
          <Button onClick={onSave} loading={saving}>
            {t('webAi.page.savePolicy')}
          </Button>
        </Group>

        <Stack gap="xs">
          <Text fw={600} size="sm">
            {t('webAi.notOnWa.scanTitle')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webAi.notOnWa.scanIntro')}
          </Text>
          <Group align="flex-end">
            <NumberInput
              label={t('webAi.notOnWa.sinceDays')}
              value={sinceDays}
              onChange={(v) => typeof v === 'number' && setSinceDays(v)}
              min={1}
              max={180}
              suffix={t('webAi.buckets.daysSuffix')}
              w={160}
            />
            <Button
              variant="light"
              onClick={() => scan.mutate(true)}
              loading={scan.isPending && scan.variables === true}
              disabled={scan.isPending && scan.variables !== true}
            >
              {t('webAi.notOnWa.dryRun')}
            </Button>
            <Button
              variant="outline"
              color="danger"
              onClick={runReal}
              loading={scan.isPending && scan.variables === false}
              disabled={scan.isPending && scan.variables !== false}
            >
              {t('webAi.notOnWa.runReal')}
            </Button>
          </Group>
          {scan.isPending && (
            <Text size="xs" c="dimmed">
              {t('webAi.notOnWa.running')}
            </Text>
          )}
        </Stack>

        {result && (
          <Stack gap="xs">
            <Group gap="xs">
              <Badge variant="light" color={result.dryRun ? 'neutral' : 'info'}>
                {result.dryRun ? t('webAi.notOnWa.dryRunBadge') : t('webAi.notOnWa.realBadge')}
              </Badge>
              <Badge variant="light" color="danger">{t('webAi.notOnWa.taggedN', { n: result.tagged })}</Badge>
              <Badge variant="light" color="success">{t('webAi.notOnWa.onWaN', { n: result.onWhatsapp })}</Badge>
              <Badge variant="light" color="neutral">{t('webAi.notOnWa.unknownN', { n: result.unknown })}</Badge>
              <Badge variant="light" color="neutral">{t('webAi.notOnWa.recentN', { n: result.recentlyChecked })}</Badge>
              {result.untagged > 0 && (
                <Badge variant="light" color="info">{t('webAi.notOnWa.untaggedN', { n: result.untagged })}</Badge>
              )}
            </Group>
            {result.skippedReason && (
              <Alert color="warning" variant="light">
                {result.skippedReason}
              </Alert>
            )}
            {result.sample.length > 0 && (
              <Stack gap={2}>
                <Text size="xs" c="dimmed">
                  {t('webAi.notOnWa.sampleTitle')}
                </Text>
                {result.sample.slice(0, 15).map((s) => (
                  <Text key={s.conversationId} size="sm">
                    {s.leadName || '—'} · +{s.phone}
                  </Text>
                ))}
              </Stack>
            )}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
