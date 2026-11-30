'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Group, Modal, Select, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSparkles } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { errorMessage, type EmailBlock } from './types';

type Written = { subject: string; preheader: string; blocks: EmailBlock[]; fillIns: string[] };

/** "Write with AI": the AI drafts subject, preheader and blocks for a goal; the owner reviews them. */
export function AiWriteButton({ onWritten, disabled, initialGoal }: { onWritten: (w: Written) => void; disabled?: boolean; initialGoal?: string | null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState(initialGoal || '');
  const [language, setLanguage] = useState('english');
  const write = useMutation({
    mutationFn: () => api.post<Written>('/v1/email-marketing/ai-write', { goal, language }),
    onSuccess: (w) => {
      onWritten(w);
      setOpen(false);
      if (w.fillIns?.length) notifications.show({ color: 'info', autoClose: 12_000, title: t('webEmailMarketing.ai.fillInsTitle'), message: w.fillIns.join(' · ') });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });
  return (
    <>
      <Button size="xs" variant="light" leftSection={<IconSparkles size={14} />} disabled={disabled} onClick={() => setOpen(true)}>
        {t('webEmailMarketing.ai.write')}
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webEmailMarketing.ai.write')}>
        <Stack gap="sm">
          <Textarea autosize minRows={3} label={t('webEmailMarketing.newCampaign.goal')} placeholder={t('webEmailMarketing.newCampaign.goalPlaceholder')} value={goal} onChange={(e) => setGoal(e.currentTarget.value)} />
          <Select
            label={t('webEmailMarketing.newCampaign.language')}
            value={language}
            onChange={(v) => setLanguage(v || 'english')}
            data={[
              { value: 'english', label: 'English' },
              { value: 'hinglish', label: 'Hinglish' },
              { value: 'hindi', label: 'हिन्दी' },
            ]}
          />
          <Text size="xs" c="dimmed">{t('webEmailMarketing.ai.replaceNote')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpen(false)}>{t('app.cancel')}</Button>
            <Button loading={write.isPending} disabled={goal.trim().length < 5} leftSection={<IconSparkles size={14} />} onClick={() => write.mutate()}>{t('webEmailMarketing.ai.go')}</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
