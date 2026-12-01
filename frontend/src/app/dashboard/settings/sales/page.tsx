'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  SegmentedControl,
  Skeleton,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconReceipt } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { readableApiErrorMessage } from '@/utils/api';
import { SALES_KEYS, SalesService, type SalesSettings } from '@/services/sales.service';
import { useSalesSettings } from '@/components/sales/sales-format';
import { SaleLinkingSettingsCard } from '@/components/sales/linking/SaleLinkingSettingsCard';
import { SalesValueSettingsCard } from '@/components/sales/SalesValueSettingsCard';

const cardStyle = { background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' };

/** Settings → Sales: the sales ledger switch, auto-Won, the owner's Won notice, repeat-sale gap and currency (owner / admin change them). */
export default function SalesSettingsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const canAdmin = isSuperAdmin || role === 'owner' || role === 'admin';
  const q = useSalesSettings();
  const [draft, setDraft] = useState<SalesSettings | null>(null);
  useEffect(() => {
    if (q.data) setDraft(q.data);
  }, [q.data]);

  const formsQ = useQuery({
    queryKey: SALES_KEYS.forms,
    queryFn: () => SalesService.forms(),
    enabled: Boolean(q.data?.moduleOn),
    retry: false,
  });

  const save = useMutation({
    mutationFn: (patch: Partial<SalesSettings>) => SalesService.updateSettings(patch),
    onSuccess: (next) => {
      qc.setQueryData(SALES_KEYS.settings, next);
      qc.invalidateQueries({ queryKey: SALES_KEYS.all });
      notifications.show({ color: 'green', message: t('webSalesLedger.settings.saved') });
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesLedger.settings.saveFailed'), message: readableApiErrorMessage(e) }),
  });

  const gapOk = draft ? Number.isInteger(draft.repeatSaleGapDays) && draft.repeatSaleGapDays >= 1 && draft.repeatSaleGapDays <= 365 : false;
  const curOk = draft ? /^[A-Z]{3}$/.test(draft.defaultCurrency) : false;
  const dirty =
    !!draft &&
    !!q.data &&
    (draft.autoMarkWon !== q.data.autoMarkWon ||
      draft.repeatSaleGapDays !== q.data.repeatSaleGapDays ||
      draft.defaultCurrency !== q.data.defaultCurrency);
  const recording = (formsQ.data ?? []).filter((f) => f.recordsSale);

  return (
    <Stack gap="lg" maw={760}>
      <Stack gap={4}>
        <Group gap="sm">
          <IconReceipt size={22} />
          <Title order={3}>{t('webSalesLedger.settings.title')}</Title>
        </Group>
        <Text size="sm" c="dimmed">
          {t('webSalesLedger.settings.intro')}
        </Text>
      </Stack>

      {!canAdmin && (
        <Alert variant="light" color="gray">
          {t('webSalesLedger.settings.readOnly')}
        </Alert>
      )}

      {q.isLoading || (!draft && !q.isError) ? (
        <Skeleton h={220} radius="md" />
      ) : q.isError || !draft ? (
        <Alert color="red" variant="light" title={t('webSalesLedger.settings.loadFailed')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{readableApiErrorMessage(q.error)}</Text>
            <Button size="xs" variant="default" onClick={() => q.refetch()}>
              {t('webSalesLedger.page.retry')}
            </Button>
          </Stack>
        </Alert>
      ) : (
        <>
          <Card padding="lg" radius="md" style={cardStyle}>
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Stack gap={2}>
                <Text fw={600}>{t('webSalesLedger.settings.moduleOn')}</Text>
                <Text size="sm" c="dimmed">
                  {t('webSalesLedger.settings.moduleOnHint')}
                </Text>
                {draft.moduleOn && (
                  <Anchor component={Link} href="/dashboard/sales" size="sm" mt={4}>
                    {t('webSalesLedger.settings.openSales')}
                  </Anchor>
                )}
              </Stack>
              <Switch
                size="md"
                checked={draft.moduleOn}
                disabled={!canAdmin || save.isPending}
                onChange={(e) => save.mutate({ moduleOn: e.currentTarget.checked })}
                aria-label={t('webSalesLedger.settings.moduleOn')}
              />
            </Group>
          </Card>

          {draft.moduleOn && (
            <>
              <Card padding="lg" radius="md" style={cardStyle}>
                <Stack gap="md">
                  <Switch
                    checked={draft.autoMarkWon}
                    disabled={!canAdmin}
                    onChange={(e) => setDraft({ ...draft, autoMarkWon: e.currentTarget.checked })}
                    label={t('webSalesLedger.settings.autoWon')}
                    description={t('webSalesLedger.settings.autoWonHint')}
                  />
                  <NumberInput
                    label={t('webSalesLedger.settings.gap')}
                    description={t('webSalesLedger.settings.gapHint')}
                    value={draft.repeatSaleGapDays}
                    onChange={(v) => setDraft({ ...draft, repeatSaleGapDays: v === '' ? 0 : Math.round(Number(v)) })}
                    min={1}
                    max={365}
                    allowDecimal={false}
                    disabled={!canAdmin}
                    error={!gapOk ? '1–365' : undefined}
                    maw={320}
                  />
                  <TextInput
                    label={t('webSalesLedger.settings.currency')}
                    description={t('webSalesLedger.settings.currencyHint')}
                    value={draft.defaultCurrency}
                    onChange={(e) => setDraft({ ...draft, defaultCurrency: e.currentTarget.value.toUpperCase().slice(0, 3) })}
                    maxLength={3}
                    disabled={!canAdmin}
                    error={!curOk ? 'INR' : undefined}
                    maw={320}
                  />
                  {canAdmin && (
                    <Group justify="flex-end">
                      <Button
                        disabled={!dirty || !gapOk || !curOk}
                        loading={save.isPending}
                        onClick={() =>
                          save.mutate({
                            autoMarkWon: draft.autoMarkWon,
                            repeatSaleGapDays: draft.repeatSaleGapDays,
                            defaultCurrency: draft.defaultCurrency,
                          })
                        }
                      >
                        {t('webSalesLedger.settings.save')}
                      </Button>
                    </Group>
                  )}
                </Stack>
              </Card>

              <Card padding="lg" radius="md" style={cardStyle}>
                <Stack gap="md">
                  <Switch
                    checked={draft.wonNoticeOn}
                    disabled={!canAdmin || save.isPending}
                    onChange={(e) => save.mutate({ wonNoticeOn: e.currentTarget.checked })}
                    label={t('webSalesLedger.settings.wonNotice')}
                    description={t('webSalesLedger.settings.wonNoticeHint')}
                  />
                  {draft.wonNoticeOn && (
                    <>
                      <Stack gap={4}>
                        <Text size="sm" fw={500}>
                          {t('webSalesLedger.settings.wonNoticeTo')}
                        </Text>
                        <SegmentedControl
                          value={draft.wonNoticeTo}
                          disabled={!canAdmin || save.isPending}
                          onChange={(v) => save.mutate({ wonNoticeTo: v as SalesSettings['wonNoticeTo'] })}
                          data={[
                            { value: 'owner', label: t('webSalesLedger.settings.wonNoticeToOwner') },
                            { value: 'owner_admins', label: t('webSalesLedger.settings.wonNoticeToAdmins') },
                          ]}
                          maw={360}
                        />
                      </Stack>
                      <Stack gap={4}>
                        <Text size="sm" fw={500}>
                          {t('webSalesLedger.settings.wonNoticeChannel')}
                        </Text>
                        <SegmentedControl
                          value={draft.wonNoticeChannel}
                          disabled={!canAdmin || save.isPending}
                          onChange={(v) => save.mutate({ wonNoticeChannel: v as SalesSettings['wonNoticeChannel'] })}
                          data={[
                            { value: 'inapp', label: t('webSalesLedger.settings.wonNoticeInApp') },
                            { value: 'inapp_whatsapp', label: t('webSalesLedger.settings.wonNoticeWhatsApp') },
                          ]}
                          maw={360}
                        />
                        <Text size="xs" c="dimmed">
                          {t('webSalesLedger.settings.wonNoticeWhatsAppHint')}
                        </Text>
                      </Stack>
                    </>
                  )}
                </Stack>
              </Card>

              <SaleLinkingSettingsCard canAdmin={canAdmin} />
              <SalesValueSettingsCard canAdmin={canAdmin} />

              <Card padding="lg" radius="md" style={cardStyle}>
                <Stack gap="xs">
                  <Text fw={600}>{t('webSalesLedger.settings.forms')}</Text>
                  <Text size="sm" c="dimmed">
                    {t('webSalesLedger.settings.formsHint')}
                  </Text>
                  {formsQ.isLoading ? (
                    <Skeleton h={24} />
                  ) : formsQ.isError ? (
                    <Text size="sm" c="red">
                      {t('webSalesLedger.form.loadFailed')}
                    </Text>
                  ) : recording.length === 0 ? (
                    <Text size="sm" c="dimmed">
                      {t('webSalesLedger.settings.formsNone')}
                    </Text>
                  ) : (
                    <Group gap="xs">
                      {recording.map((f) => (
                        <Badge
                          key={f.formId}
                          component={Link}
                          href={`/dashboard/operations/forms/builder?id=${f.formId}`}
                          variant="light"
                          style={{ cursor: 'pointer', textTransform: 'none' }}
                        >
                          {f.name}
                        </Badge>
                      ))}
                    </Group>
                  )}
                </Stack>
              </Card>
            </>
          )}
        </>
      )}
    </Stack>
  );
}
