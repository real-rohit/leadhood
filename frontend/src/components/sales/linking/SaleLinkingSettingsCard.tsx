'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Group, NumberInput, Skeleton, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SALE_LINK_KEYS, SaleLinkingService, type SaleLinkingSettings } from '@/services/sale-linking.service';

const cardStyle = { background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' };
const pct = (n: number) => Math.round(n * 100);

/** Settings → Sales: how sales find their customer (confidence levels, AI tie-break, group questions). */
export function SaleLinkingSettingsCard({ canAdmin }: { canAdmin: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SALE_LINK_KEYS.settings, queryFn: () => SaleLinkingService.settings(), retry: false });
  const [d, setD] = useState<SaleLinkingSettings | null>(null);
  useEffect(() => {
    if (q.data) setD(q.data);
  }, [q.data]);
  const save = useMutation({
    mutationFn: (patch: Partial<SaleLinkingSettings>) => SaleLinkingService.updateSettings(patch),
    onSuccess: (next) => {
      qc.setQueryData(SALE_LINK_KEYS.settings, next);
      notifications.show({ color: 'green', message: t('webSalesLedger.settings.saved') });
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesLedger.settings.saveFailed'), message: readableApiErrorMessage(e) }),
  });
  if (q.isLoading || (!d && !q.isError)) return <Skeleton h={160} radius="md" />;
  if (q.isError || !d)
    return (
      <Text size="sm" c="red">
        {readableApiErrorMessage(q.error)}
      </Text>
    );
  const valid = d.suggestAt <= d.autoLinkAt && d.autoLinkAt >= 0.6 && d.autoLinkAt <= 0.99 && d.suggestAt >= 0.2;
  const dirty = !!q.data && (Object.keys(d) as Array<keyof SaleLinkingSettings>).some((k) => d[k] !== q.data![k]);
  return (
    <Card padding="lg" radius="md" style={cardStyle}>
      <Stack gap="md">
        <Stack gap={2}>
          <Text fw={600}>{t('webSaleLinking.settings.title')}</Text>
          <Text size="sm" c="dimmed">
            {t('webSaleLinking.settings.intro')}
          </Text>
        </Stack>
        <Group grow wrap="wrap" align="flex-start">
          <NumberInput
            label={t('webSaleLinking.settings.autoLinkAt')}
            description={t('webSaleLinking.settings.autoLinkAtHint')}
            value={pct(d.autoLinkAt)}
            onChange={(v) => setD({ ...d, autoLinkAt: Number(v || 0) / 100 })}
            min={60}
            max={99}
            suffix="%"
            allowDecimal={false}
            disabled={!canAdmin}
          />
          <NumberInput
            label={t('webSaleLinking.settings.suggestAt')}
            description={t('webSaleLinking.settings.suggestAtHint')}
            value={pct(d.suggestAt)}
            onChange={(v) => setD({ ...d, suggestAt: Number(v || 0) / 100 })}
            min={20}
            max={95}
            suffix="%"
            allowDecimal={false}
            disabled={!canAdmin}
            error={d.suggestAt > d.autoLinkAt ? t('webSaleLinking.settings.orderError') : undefined}
          />
          <NumberInput
            label={t('webSaleLinking.settings.margin')}
            description={t('webSaleLinking.settings.marginHint')}
            value={pct(d.autoLinkMargin)}
            onChange={(v) => setD({ ...d, autoLinkMargin: Number(v || 0) / 100 })}
            min={0}
            max={50}
            suffix="%"
            allowDecimal={false}
            disabled={!canAdmin}
          />
        </Group>
        <Switch
          checked={d.aiTieBreak}
          disabled={!canAdmin}
          onChange={(e) => setD({ ...d, aiTieBreak: e.currentTarget.checked })}
          label={t('webSaleLinking.settings.aiTieBreak')}
          description={t('webSaleLinking.settings.aiTieBreakHint')}
        />
        <Switch
          checked={d.askInGroup}
          disabled={!canAdmin}
          onChange={(e) => setD({ ...d, askInGroup: e.currentTarget.checked })}
          label={t('webSaleLinking.settings.askInGroup')}
          description={t('webSaleLinking.settings.askInGroupHint')}
        />
        <Switch
          checked={d.senderIsSalesperson}
          disabled={!canAdmin}
          onChange={(e) => setD({ ...d, senderIsSalesperson: e.currentTarget.checked })}
          label={t('webSaleLinking.settings.sender')}
          description={t('webSaleLinking.settings.senderHint')}
        />
        {canAdmin && (
          <Group justify="flex-end">
            <Button
              disabled={!dirty || !valid}
              loading={save.isPending}
              onClick={() => {
                save.mutate({
                  autoLinkAt: d.autoLinkAt,
                  suggestAt: d.suggestAt,
                  autoLinkMargin: d.autoLinkMargin,
                  aiTieBreak: d.aiTieBreak,
                  askInGroup: d.askInGroup,
                  senderIsSalesperson: d.senderIsSalesperson,
                });
              }}
            >
              {t('webSalesLedger.settings.save')}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
