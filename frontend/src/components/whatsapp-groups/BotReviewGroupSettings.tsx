'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Divider, Group, Modal, MultiSelect, NumberInput, Select, Stack, Switch, TagsInput, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { DEFAULT_BOT_REVIEW_OPTIONS, type BotReviewOptions, type BotReviewReason } from '@/services/support-desk.service';

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }));
const REASONS: BotReviewReason[] = ['complaint', 'gate_blocked', 'safe_form', 'fallback', 'handover', 'new_chat', 'photos', 'rate'];

/**
 * WhatsApp Groups → Actions → Bot review (F3): this workspace's AI replies to customers come into the
 * group as cards with a picture of the chat; members answer 1 / 2 / 3. Saved with the group's actions;
 * the test card uses the saved settings.
 */
export function BotReviewGroupSettings({
  groupId,
  value,
  onChange,
  team,
  savedAsBotReview,
}: {
  groupId: string;
  value: BotReviewOptions;
  onChange: (next: BotReviewOptions) => void;
  team: Array<{ id: string; name: string }>;
  /** The group is already saved as a bot review group (the test card needs saved settings). */
  savedAsBotReview: boolean;
}) {
  const { t } = useT();
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const set = (patch: Partial<BotReviewOptions>) => onChange({ ...value, ...patch });

  const sendTest = async () => {
    setSending(true);
    try {
      const r = await api.post<{ sent: boolean; engine: 'v3' | 'old' | null; error?: string }>(`/support-desk/bot-review/own-groups/${groupId}/test-card`, {});
      if (r.sent) notifications.show({ color: 'success', message: t(r.engine === 'v3' ? 'webSupportDesk.botReview.testSentV3' : 'webSupportDesk.botReview.testSentOld') });
      else notifications.show({ color: 'caution', message: r.error || t('webSupportDesk.botReview.testNotSent') });
      setConfirm(false);
    } catch (err: any) {
      notifications.show({ color: 'danger', message: err?.response?.data?.message || err?.message || t('app.tryAgain') });
    } finally {
      setSending(false);
    }
  };

  return (
    <Stack gap="sm">
      <Alert color="primary" variant="light">{t('webBotReviewGroup.help')}</Alert>
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <Select
          label={t('webSupportDesk.botReview.format')}
          description={t(
            value.actionFormat === 'poll'
              ? 'webSupportDesk.botReview.formatPollHelp'
              : value.actionFormat === 'buttons'
                ? 'webSupportDesk.botReview.formatButtonsHelp'
                : 'webSupportDesk.botReview.formatNumberedHelp',
          )}
          data={[
            { value: 'numbered', label: t('webSupportDesk.botReview.formatNumbered') },
            { value: 'poll', label: t('webSupportDesk.botReview.formatPoll') },
            { value: 'buttons', label: t('webSupportDesk.botReview.formatButtons') },
          ]}
          value={value.actionFormat}
          allowDeselect={false}
          onChange={(v) => v && set({ actionFormat: v as BotReviewOptions['actionFormat'] })}
          style={{ flex: '1 1 320px' }}
        />
        {value.actionFormat === 'buttons' && <Badge color="caution" variant="light">{t('webSupportDesk.botReview.experimental')}</Badge>}
      </Group>
      <MultiSelect
        label={t('webBotReviewGroup.reasons')}
        description={t('webBotReviewGroup.reasonsHelp')}
        data={REASONS.map((r) => ({ value: r, label: t(`webBotReviewGroup.reason.${r}` as any) }))}
        value={value.reasons}
        onChange={(v) => set({ reasons: v as BotReviewReason[] })}
      />
      <NumberInput
        label={t('webBotReviewGroup.perHour')}
        description={t('webBotReviewGroup.perHourHelp')}
        min={1}
        max={60}
        value={value.perHour}
        onChange={(v) => set({ perHour: Math.min(60, Math.max(1, Number(v) || 10)) })}
        w={220}
      />
      <Divider label={t('webBotReviewGroup.pictureTitle')} labelPosition="left" />
      <Switch
        label={t('webBotReviewGroup.screenshot')}
        description={t('webBotReviewGroup.screenshotHelp')}
        checked={value.screenshot}
        onChange={(e) => set({ screenshot: e.currentTarget.checked })}
      />
      {value.screenshot && (
        <>
          <NumberInput
            label={t('webBotReviewGroup.messages')}
            description={t('webBotReviewGroup.messagesHelp')}
            min={6}
            max={30}
            value={value.screenshotMessages}
            onChange={(v) => set({ screenshotMessages: Math.min(30, Math.max(6, Number(v) || 20)) })}
            w={220}
          />
          <Switch
            label={t('webBotReviewGroup.knowBox')}
            description={t('webBotReviewGroup.knowBoxHelp')}
            checked={value.knowBox}
            onChange={(e) => set({ knowBox: e.currentTarget.checked })}
          />
        </>
      )}
      <Divider label={t('webSupportDesk.botReview.daily')} labelPosition="left" />
      <Group align="flex-end" gap="md" wrap="wrap">
        <Switch
          label={t('webSupportDesk.botReview.daily')}
          description={t('webSupportDesk.botReview.dailyHelp')}
          checked={value.dailySummary}
          onChange={(e) => set({ dailySummary: e.currentTarget.checked })}
          style={{ flex: '1 1 260px' }}
        />
        <Select
          label={t('webSupportDesk.botReview.hour')}
          data={HOURS}
          value={String(value.dailySummaryHour)}
          allowDeselect={false}
          disabled={!value.dailySummary}
          onChange={(v) => v && set({ dailySummaryHour: Number(v) })}
          w={120}
        />
      </Group>
      <Divider label={t('webBotReviewGroup.approversTitle')} labelPosition="left" />
      <MultiSelect
        label={t('webBotReviewGroup.approvers')}
        description={t('webBotReviewGroup.approversHelp')}
        placeholder={value.approverUserIds.length ? '' : t('webSupportDesk.settings.ownersAdmins')}
        data={team.map((m) => ({ value: m.id, label: m.name }))}
        value={value.approverUserIds}
        onChange={(v) => set({ approverUserIds: v })}
        searchable
        clearable
      />
      <TagsInput
        label={t('webBotReviewGroup.approverPhones')}
        description={t('webBotReviewGroup.approverPhonesHelp')}
        placeholder={t('webSupportDesk.settings.approverPhonesPh')}
        value={value.approverPhones}
        onChange={(v) => set({ approverPhones: v.map((x) => x.replace(/\D/g, '')).filter((x) => x.length >= 10) })}
        clearable
      />
      <Group justify="space-between" wrap="wrap">
        <Text size="xs" c="dimmed">{savedAsBotReview ? '' : t('webBotReviewGroup.saveFirst')}</Text>
        <Button variant="default" size="xs" leftSection={<IconBrandWhatsapp size={14} />} disabled={!savedAsBotReview} onClick={() => setConfirm(true)}>
          {t('webSupportDesk.botReview.test')}
        </Button>
      </Group>
      <Modal opened={confirm} onClose={() => setConfirm(false)} title={t('webSupportDesk.botReview.testTitle')} centered>
        <Stack gap="md">
          <Text size="sm">{t('webBotReviewGroup.testConfirm')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirm(false)}>{t('app.cancel')}</Button>
            <Button loading={sending} onClick={sendTest}>{t('webSupportDesk.botReview.testSend')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

export { DEFAULT_BOT_REVIEW_OPTIONS };
