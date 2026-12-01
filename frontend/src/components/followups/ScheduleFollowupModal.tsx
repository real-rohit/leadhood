import { Modal, TextInput, Textarea, Button, Stack, Text, Group, Select } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { MarketingMaterialsService } from '@/services/marketing-materials.service';
import { nativeDateProps } from '@/utils/native-date-input';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';

interface ScheduleFollowupModalProps {
  opened: boolean;
  onClose: () => void;
  insight: {
    id: string;
    name: string;
    next_action: string;
  } | null;
  onSuccess: () => void;
  conversationId?: string | null;
}

export function ScheduleFollowupModal({
  opened,
  onClose,
  insight,
  onSuccess,
  conversationId,
}: ScheduleFollowupModalProps) {
  const { t } = useT();
  const [subject, setSubject] = useState('');
  const [plannedMessage, setPlannedMessage] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [materialId, setMaterialId] = useState<string | null>(null);

  const { data: materials = [] } = useQuery({
    queryKey: ['marketing-materials'],
    queryFn: () => MarketingMaterialsService.list(),
    enabled: opened,
    retry: false,
  });

  useEffect(() => {
    if (insight) {
      setSubject(insight.next_action || '');
      setPlannedMessage('');
      setMaterialId(null);
      // Default to tomorrow same time
      setDueDate(dayjs().add(24, 'hour').format('YYYY-MM-DDTHH:mm'));
    }
  }, [insight, opened]);

  const handleSave = async () => {
    if (!insight) return;
    setIsLoading(true);
    try {
      const resolvedSubject =
        subject.trim() ||
        insight.next_action?.trim() ||
        `Next follow-up — ${insight.name}`;
      await api.post('/v1/followups', {
        leadId: insight.id,
        subject: resolvedSubject,
        plannedMessage: plannedMessage.trim() || null,
        aiRationale: insight.next_action
          ? `User scheduled from AI Suggestion: "${insight.next_action}"`
          : 'User scheduled next follow-up from inbox chat',
        dueAt: new Date(dueDate).toISOString(),
        // A chosen marketing material is sent by the AI at that time.
        type: materialId ? 'ai_initiated' : 'human_initiated',
        ...(materialId ? { marketingMaterialId: materialId } : {}),
        ...(conversationId ? { conversationId } : {}),
      });
      notifications.show({ title: t('webWork.fu.success'), message: t('webWork.fu.scheduled'), color: 'success' });
      onSuccess();
      onClose();
    } catch (err: any) {
      console.error(err);
      notifications.show({
        title: t('app.failed'),
        message: err.response?.data?.message || t('webWork.fu.scheduleFailed'),
        color: 'danger',
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text fw={600}>{t('webWork.fu.nextFollowup')}</Text>}
      centered
      radius="md"
      padding="xl"
    >
      <Stack gap="md">
        <div>
          <Text size="xs" fw={700} tt="uppercase" c="dimmed">{t('webWork.fu.leadName')}</Text>
          <Text fw={600} size="sm">{insight?.name || '-'}</Text>
        </div>

        <TextInput
          label={t('webWork.fu.notesForYou')}
          placeholder={t('webWork.fu.notesForYouHint')}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          variant="filled"
        />

        <Textarea
          label={t('webWork.fu.plannedMessage')}
          placeholder={t('webWork.fu.plannedMessageHint')}
          value={plannedMessage}
          onChange={(e) => setPlannedMessage(e.target.value)}
          rows={3}
          variant="filled"
        />

        <TextInput
          {...nativeDateProps('datetime-local')}
          label={t('webWork.fu.dueDateTime')}
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          required
          variant="filled"
        />

        {materials.length > 0 && (
          <Select
            label={t('webWork.fu.sendMaterial')}
            placeholder={t('app.none')}
            data={materials.map((m) => ({
              value: m.id,
              label: `${m.mediaType === 'video' ? '🎬' : '🖼️'} ${m.name}${m.isActive ? '' : ` ${t('webWork.fu.hiddenFromAi')}`}`,
            }))}
            value={materialId}
            onChange={setMaterialId}
            searchable
            clearable
            variant="filled"
          />
        )}

        <Text size="xs" c="dimmed">
          {materialId
            ? t('webWork.fu.aiWillSend')
            : t('webWork.fu.taskWillBeMade')}
        </Text>

        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={onClose} size="sm">
            {t('app.cancel')}
          </Button>
          <Button
            onClick={handleSave}
            loading={isLoading}
            disabled={!dueDate}
            color="primary"
            size="sm"
          >
            {t('webWork.fu.saveFollowup')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
