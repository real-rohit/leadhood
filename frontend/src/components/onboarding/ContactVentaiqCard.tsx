'use client';

import { useState } from 'react';
import { Alert, Button, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconHeadset } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { tenantsService } from '@/services/tenants.service';

/**
 * "Contact Leadhood" on the lock screen: raises a request the Leadhood team sees on its Tenants
 * page (and as a lead + notification), so they can give more trial or a custom plan.
 */
export function ContactVentaiqCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({ queryKey: ['contact-ventaiq'], queryFn: tenantsService.myContactRequest });

  if (data?.request) {
    return (
      <Alert color="success" icon={<IconCheck size={16} />} w="100%">
        {t('webTenants.contact.sent')}
      </Alert>
    );
  }

  const send = async () => {
    setBusy(true);
    try {
      await tenantsService.contactVentaiq(message.trim() || undefined);
      await qc.invalidateQueries({ queryKey: ['contact-ventaiq'] });
    } catch (e) {
      notifications.show({ color: 'danger', message: e instanceof Error ? e.message : t('webTenants.contact.failed') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack w="100%" gap="xs">
      <Text ta="center" size="sm" c="dimmed">
        {t('webTenants.contact.hint')}
      </Text>
      {open && (
        <Textarea
          autosize
          minRows={2}
          maxLength={1000}
          value={message}
          onChange={(e) => setMessage(e.currentTarget.value)}
          placeholder={t('webTenants.contact.placeholder')}
        />
      )}
      <Button
        leftSection={<IconHeadset size={16} />}
        variant={open ? 'filled' : 'light'}
        loading={busy}
        onClick={open ? send : () => setOpen(true)}
        fullWidth
      >
        {open ? t('webTenants.contact.send') : t('webTenants.contact.button')}
      </Button>
    </Stack>
  );
}
