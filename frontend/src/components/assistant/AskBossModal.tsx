'use client';

import { useEffect, useState } from 'react';
import { Button, Group, Modal, Text, Textarea } from '@mantine/core';
import { IconSend2 } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { AssistantService } from '@/services/assistant.service';

/** A member asks the boss through their agent; the answer comes back in the agent thread. */
export function AskBossModal({
  opened,
  onClose,
  leadIds,
}: {
  opened: boolean;
  onClose: () => void;
  leadIds?: string[];
}) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (opened) setText('');
  }, [opened]);

  const submit = async () => {
    const clean = text.trim();
    if (!clean) return;
    setSaving(true);
    try {
      await AssistantService.askBoss({ text: clean, ...(leadIds?.length ? { leadIds } : {}) });
      notifications.show({ color: 'success', message: t('webAgent.question.askedToast') });
      onClose();
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('webAgent.question.askTitle')} centered radius="lg">
      <Text size="sm" c="dimmed" mb={8}>
        {t('webAgent.question.askHelp')}
      </Text>
      <Textarea
        autosize
        minRows={3}
        maxRows={8}
        maxLength={2000}
        data-autofocus
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          }
        }}
        placeholder={t('webAgent.question.askPlaceholder')}
        aria-label={t('webAgent.question.askTitle')}
      />
      <Group justify="flex-end" mt={12} gap={8}>
        <Button variant="subtle" color="neutral" onClick={onClose} disabled={saving}>
          {t('webAgent.question.cancel')}
        </Button>
        <Button
          leftSection={<IconSend2 size={16} />}
          loading={saving}
          disabled={!text.trim()}
          onClick={() => void submit()}
        >
          {t('webAgent.question.askSend')}
        </Button>
      </Group>
    </Modal>
  );
}
