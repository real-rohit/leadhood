'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Group, Modal, NumberInput, Select, Stack, Switch, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp } from '@tabler/icons-react';
import type { AppT } from '@/i18n/app';
import {
  DEFAULT_BOT_REVIEW_OPTIONS,
  SUPPORT_DESK_KEYS,
  supportDeskService,
  type BotReviewActionFormat,
  type BotReviewOptions,
  type SupportGroupRow,
  type SupportSettingsResponse,
} from '@/services/support-desk.service';
import { errMsg } from './shared';

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }));

/**
 * Support desk → Settings → Bot review options (F3), one row per review group: how the team answers
 * a new-AI card (numbered replies, a poll, or experimental buttons), the daily new-AI summary and its
 * hour, and a test card (Leadhood owner / super admin). Saves each change at once.
 */
export function BotReviewWorkspaces({
  t,
  groups,
  reviewGroupIds,
  workspaces,
  canSendTestCard,
}: {
  t: AppT;
  groups: SupportGroupRow[];
  reviewGroupIds: string[];
  workspaces: Record<string, BotReviewOptions>;
  canSendTestCard: boolean;
}) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<SupportGroupRow | null>(null);
  const rows = groups.filter((g) => reviewGroupIds.includes(g.id) && g.supportOrgId);

  const save = useMutation({
    mutationFn: (body: { tenantOrgId: string } & Partial<BotReviewOptions>) => supportDeskService.updateBotReviewWorkspace(body),
    onSuccess: (r: SupportSettingsResponse) => {
      qc.setQueryData(SUPPORT_DESK_KEYS.settings, r);
      notifications.show({ color: 'success', message: t('webSupportDesk.botReview.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errMsg(e) }),
  });

  const test = useMutation({
    mutationFn: (groupId: string) => supportDeskService.sendBotReviewTestCard(groupId),
    onSuccess: (r) => {
      setConfirm(null);
      if (r.sent) notifications.show({ color: 'success', message: t(r.engine === 'v3' ? 'webSupportDesk.botReview.testSentV3' : 'webSupportDesk.botReview.testSentOld') });
      else notifications.show({ color: 'caution', message: r.error || t('webSupportDesk.botReview.testNotSent') });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  const formatOptions: Array<{ value: BotReviewActionFormat; label: string }> = [
    { value: 'numbered', label: t('webSupportDesk.botReview.formatNumbered') },
    { value: 'poll', label: t('webSupportDesk.botReview.formatPoll') },
    { value: 'buttons', label: t('webSupportDesk.botReview.formatButtons') },
  ];

  return (
    <Card withBorder radius="md" padding="lg" maw={720}>
      <Stack gap="md">
        <div>
          <Title order={4}>{t('webSupportDesk.botReview.title')}</Title>
          <Text c="dimmed" size="sm">{t('webSupportDesk.botReview.help')}</Text>
        </div>
        {!rows.length && <Text size="sm" c="dimmed">{t('webSupportDesk.botReview.none')}</Text>}
        {rows.map((g) => {
          const org = String(g.supportOrgId).toLowerCase();
          const o = workspaces[org] ?? DEFAULT_BOT_REVIEW_OPTIONS;
          const busy = save.isPending && save.variables?.tenantOrgId === g.supportOrgId;
          return (
            <Card key={g.id} withBorder radius="sm" padding="md">
              <Stack gap="sm">
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <div>
                    <Text fw={600} size="sm">{g.subject || g.id}</Text>
                    <Text size="xs" c="dimmed">{g.supportOrgName || g.supportOrgId}</Text>
                  </div>
                  {o.actionFormat === 'buttons' && <Badge color="caution" variant="light">{t('webSupportDesk.botReview.experimental')}</Badge>}
                </Group>
                <Select
                  label={t('webSupportDesk.botReview.format')}
                  description={t(
                    o.actionFormat === 'poll'
                      ? 'webSupportDesk.botReview.formatPollHelp'
                      : o.actionFormat === 'buttons'
                        ? 'webSupportDesk.botReview.formatButtonsHelp'
                        : 'webSupportDesk.botReview.formatNumberedHelp',
                  )}
                  data={formatOptions}
                  value={o.actionFormat}
                  allowDeselect={false}
                  disabled={busy}
                  onChange={(v) => v && save.mutate({ tenantOrgId: g.supportOrgId!, actionFormat: v as BotReviewActionFormat })}
                />
                <Group align="flex-end" gap="md" wrap="wrap">
                  <Switch
                    label={t('webSupportDesk.botReview.daily')}
                    description={t('webSupportDesk.botReview.dailyHelp')}
                    checked={o.dailySummary}
                    disabled={busy}
                    onChange={(e) => save.mutate({ tenantOrgId: g.supportOrgId!, dailySummary: e.currentTarget.checked })}
                    style={{ flex: '1 1 260px' }}
                  />
                  <Select
                    label={t('webSupportDesk.botReview.hour')}
                    data={HOURS}
                    value={String(o.dailySummaryHour)}
                    allowDeselect={false}
                    disabled={busy || !o.dailySummary}
                    onChange={(v) => v && save.mutate({ tenantOrgId: g.supportOrgId!, dailySummaryHour: Number(v) })}
                    w={120}
                  />
                </Group>
                <Group align="flex-end" gap="md" wrap="wrap">
                  <Switch
                    label={t('webBotReviewGroup.screenshot')}
                    description={t('webBotReviewGroup.screenshotHelp')}
                    checked={o.screenshot !== false}
                    disabled={busy}
                    onChange={(e) => save.mutate({ tenantOrgId: g.supportOrgId!, screenshot: e.currentTarget.checked })}
                    style={{ flex: '1 1 260px' }}
                  />
                  <NumberInput
                    label={t('webBotReviewGroup.messages')}
                    min={6}
                    max={30}
                    value={o.screenshotMessages ?? 20}
                    disabled={busy || o.screenshot === false}
                    onBlur={(e) => {
                      const n = Math.min(30, Math.max(6, Number(e.currentTarget.value) || 20));
                      if (n !== (o.screenshotMessages ?? 20)) save.mutate({ tenantOrgId: g.supportOrgId!, screenshotMessages: n });
                    }}
                    w={160}
                  />
                </Group>
                <Switch
                  label={t('webBotReviewGroup.knowBox')}
                  description={t('webBotReviewGroup.knowBoxHelp')}
                  checked={o.knowBox !== false}
                  disabled={busy || o.screenshot === false}
                  onChange={(e) => save.mutate({ tenantOrgId: g.supportOrgId!, knowBox: e.currentTarget.checked })}
                />
                {canSendTestCard && (
                  <Group justify="flex-end">
                    <Button variant="default" size="xs" leftSection={<IconBrandWhatsapp size={14} />} onClick={() => setConfirm(g)}>
                      {t('webSupportDesk.botReview.test')}
                    </Button>
                  </Group>
                )}
              </Stack>
            </Card>
          );
        })}
      </Stack>
      <Modal opened={!!confirm} onClose={() => setConfirm(null)} title={t('webSupportDesk.botReview.testTitle')} centered>
        <Stack gap="md">
          <Text size="sm">{t('webSupportDesk.botReview.testConfirm', { group: confirm?.subject || '' })}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirm(null)}>{t('app.cancel')}</Button>
            <Button loading={test.isPending} onClick={() => confirm && test.mutate(confirm.id)}>{t('webSupportDesk.botReview.testSend')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
