'use client';

import React, { useState } from 'react';
import { Button, Modal, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { TaskEngineService } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';

/** PC closes a help slip ("Hal ho gaya"); the blocked task opens again for its people. */
export function ResolveHelpSlipModal({
  slip,
  onClose,
  onDone,
}: {
  slip: { id: string; title: string; description?: string | null } | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTe();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!slip) return;
    setSaving(true);
    try {
      await TaskEngineService.resolveHelpSlip(slip.id, { note: note.trim() || undefined });
      notifications.show({ color: 'success', title: t('work.doneToast'), message: t('slip.resolvedToast') });
      setNote('');
      onDone();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal opened={!!slip} onClose={onClose} title={t('slip.resolveTitle')} centered>
      <Stack>
        <Text size="sm" c="dimmed">
          {slip?.title.replace(/^Help: /, '')}
          {slip?.description ? ` — ${slip.description}` : ''}
        </Text>
        <Textarea
          label={t('slip.resolveLabel')}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          autosize
          minRows={2}
          size="md"
        />
        <Button size="lg" h={52} color="primary" onClick={save} loading={saving}>
          {t('slip.resolveButton')}
        </Button>
      </Stack>
    </Modal>
  );
}
