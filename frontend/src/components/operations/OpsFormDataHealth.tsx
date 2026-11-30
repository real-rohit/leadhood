'use client';

/**
 * Form data health on the form page (owner / admin / manager): entries on an
 * older version of the questions, numbers saved as text, numbers without a
 * unit, answers under removed questions and numbers far off the usual (a kg
 * value in a ton question). "Fix" puts them right in one go.
 */
import React, { useMemo, useState } from 'react';
import { Alert, Button, Card, Checkbox, Group, List, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconHeartbeat } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { OpsFormsService } from '@/services/operations.service';
import { useT } from '@/i18n/app';

const fmt = (n: number) => String(Number(n.toPrecision(12)));

export function OpsFormDataHealth({ formId, open }: { formId: string; open?: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const key = ['ops-form-data-health', formId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => OpsFormsService.dataHealth(formId),
  });
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [dropRemoved, setDropRemoved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmN, setConfirmN] = useState<number | null>(null);

  const outlierId = (o: { submissionId: string; key: string }) => `${o.submissionId}|${o.key}`;
  const chosen = useMemo(
    () => (data?.outliers ?? []).filter((o) => picked[outlierId(o)]),
    [data, picked],
  );

  if (!data) return null;
  if (data.healthy) {
    return open ? (
      <Alert color="success" icon={<IconHeartbeat size={16} />} title={t('webFormHealth.title')}>
        {t('webFormHealth.healthy', { n: data.total })}
      </Alert>
    ) : null;
  }

  const body = () => ({
    dropRemoved,
    outliers: chosen.map((o) => ({
      submissionId: o.submissionId,
      key: o.key,
      factor: o.factor,
    })),
  });

  // Count first (nothing saved), then ask.
  const run = async () => {
    setBusy(true);
    try {
      const dry = await OpsFormsService.fixDataHealth(formId, { ...body(), dryRun: true });
      setConfirmN(dry.fixed);
    } catch (err: any) {
      notifications.show({ title: t('app.failed'), message: err?.message, color: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setConfirmN(null);
    setBusy(true);
    try {
      const res = await OpsFormsService.fixDataHealth(formId, body());
      notifications.show({
        title: t('webFormHealth.fixed', { n: res.fixed }),
        message: res.skipped.length ? t('webFormHealth.skipped', { n: res.skipped.length }) : undefined,
        color: res.failed.length ? 'warning' : 'success',
      });
      setPicked({});
      await queryClient.invalidateQueries({ queryKey: key });
      await queryClient.invalidateQueries({ queryKey: ['ops-form-submissions', formId] });
    } catch (err: any) {
      notifications.show({ title: t('app.failed'), message: err?.message, color: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const canFix = data.fixable > 0 || chosen.length > 0 || (dropRemoved && data.orphanAnswers.length > 0);

  return (
    <Card withBorder p="md">
      <Modal opened={confirmN !== null} onClose={() => setConfirmN(null)} title={t('webFormHealth.title')}>
        <Stack>
          <Text size="sm">{t('webFormHealth.fixConfirm', { n: confirmN ?? 0 })}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmN(null)}>
              {t('app.cancel')}
            </Button>
            <Button onClick={confirm} disabled={!confirmN}>
              {t('webFormHealth.fix', { n: confirmN ?? 0 })}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Stack gap="xs">
        <Group gap="xs">
          <IconHeartbeat size={18} />
          <Text fw={600}>{t('webFormHealth.title')}</Text>
        </Group>
        <Text size="sm" c="dimmed">
          {t('webFormHealth.intro')}
        </Text>
        <List size="sm" spacing={2}>
          {data.oldVersion > 0 && (
            <List.Item>{t('webFormHealth.oldVersion', { n: data.oldVersion })}</List.Item>
          )}
          {data.textNumbers.convertible > 0 && (
            <List.Item>{t('webFormHealth.textNumbers', { n: data.textNumbers.convertible })}</List.Item>
          )}
          {data.missingUnits > 0 && (
            <List.Item>{t('webFormHealth.missingUnits', { n: data.missingUnits })}</List.Item>
          )}
          {data.textNumbers.notNumbersCount > 0 && (
            <List.Item>
              {t('webFormHealth.notNumbers', { n: data.textNumbers.notNumbersCount })}
              <Text size="xs" c="dimmed">
                {data.textNumbers.notNumbers
                  .slice(0, 8)
                  .map((x) => `${x.label || x.submissionId.slice(0, 8)} · ${x.key} = "${x.value}"`)
                  .join(' | ')}
              </Text>
            </List.Item>
          )}
        </List>

        {data.orphanAnswers.length > 0 && (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('webFormHealth.orphans')}
            </Text>
            <Text size="xs" c="dimmed">
              {data.orphanAnswers
                .map((o) => t('webFormHealth.orphanLine', { key: o.key, n: o.entries }))
                .join(' | ')}
            </Text>
            <Checkbox
              size="xs"
              checked={dropRemoved}
              onChange={(e) => setDropRemoved(e.currentTarget.checked)}
              label={t('webFormHealth.dropRemoved')}
            />
          </Stack>
        )}

        {data.outliers.length > 0 && (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('webFormHealth.outliers')}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webFormHealth.outlierHint')}
            </Text>
            {data.outliers.map((o) => (
              <Checkbox
                key={outlierId(o)}
                size="xs"
                checked={!!picked[outlierId(o)]}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  setPicked((p) => ({ ...p, [outlierId(o)]: on }));
                }}
                label={t('webFormHealth.outlierLine', {
                  label: o.label || o.submissionId.slice(0, 8),
                  question: o.question,
                  value: fmt(o.value),
                  unit: o.unit ?? '',
                  usual: fmt(o.usual),
                  fixed: fmt(o.value / o.factor),
                })}
              />
            ))}
          </Stack>
        )}

        <Group>
          <Button size="xs" loading={busy} disabled={!canFix} onClick={run}>
            {t('webFormHealth.fix', { n: data.fixable })}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
