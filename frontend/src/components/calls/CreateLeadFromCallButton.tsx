'use client';

import { useState } from 'react';
import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconUserPlus } from '@tabler/icons-react';
import { CallsService, type CallLogItem } from '@/services/calls.service';
import { useT } from '@/i18n/app';

/** Non-CRM call → lead. Earlier calls of the number move onto the lead. */
export function CreateLeadFromCallButton({
  call,
  onCreated,
}: {
  call: CallLogItem;
  onCreated: (result: { leadId: string; conversationId: string | null }) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const phone = call.phone || call.leadPhone || '';

  const create = async () => {
    setSaving(true);
    try {
      const res = await CallsService.createLeadFromCall(call.id, name);
      notifications.show({
        title: t('webSales.calls.leadCreated'),
        message: t('webSales.calls.callsMovedToLead'),
        color: 'primary',
      });
      setOpen(false);
      setName('');
      onCreated(res);
    } catch (err: any) {
      notifications.show({
        title: t('webSales.calls.leadNotCreated'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
        color: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        size="xs"
        variant="light"
        color="primary"
        leftSection={<IconUserPlus size={14} />}
        onClick={() => setOpen(true)}
      >
        {t('webSales.calls.createLead')}
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webSales.calls.createLead')} centered>
        <Stack gap="sm">
          <Text size="sm" fw={600}>
            {phone}
          </Text>
          <TextInput
            label={t('webSales.calls.customerNameOptional')}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            data-autofocus
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button onClick={create} loading={saving}>
              {t('webSales.calls.create')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
