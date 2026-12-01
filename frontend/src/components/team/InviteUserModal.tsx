'use client';

import { useState } from 'react';
import {
  Modal,
  Button,
  TextInput,
  Select,
  Group,
  Stack,
  Text,
  CopyButton,
  Code,
  SegmentedControl,
} from '@mantine/core';
import { IconBrandWhatsapp } from '@tabler/icons-react';
import { useForm } from '@mantine/form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TeamService, type InviteResult } from '@/services/team.service';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';

type Mode = 'phone' | 'email';

/** Digits of a phone number with country code (10 digits = India), or null. */
function invitePhoneDigits(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

/**
 * Invite a teammate by WhatsApp number (most salesmen have no email) or by email. A phone
 * invite goes out from the org's QR-linked number; without one, a WhatsApp share link is shown.
 */
export function InviteUserModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { t } = useT();
  const roleOptions = [
    { value: 'agent', label: t('webSettings.role.agent') },
    { value: 'manager', label: t('webSettings.role.manager') },
    { value: 'admin', label: t('webSettings.role.admin') },
  ];
  const [result, setResult] = useState<InviteResult | null>(null);
  const form = useForm({
    initialValues: { mode: 'phone' as Mode, name: '', phone: '', email: '', role: 'agent' },
    validate: {
      phone: (value: string, values) =>
        values.mode !== 'phone' || invitePhoneDigits(value) ? null : t('webSettings.invite.badPhone'),
      email: (value: string, values) =>
        values.mode !== 'email' || /^\S+@\S+$/.test(value) ? null : t('webSettings.invite.badEmail'),
      role: (value: string) => (value ? null : t('webSettings.invite.roleReq')),
    },
  });

  const mutation = useMutation({
    mutationFn: (values: typeof form.values) =>
      TeamService.inviteUser({
        role: values.role,
        name: values.name.trim() || undefined,
        ...(values.mode === 'phone' ? { phone: values.phone.trim() } : { email: values.email.trim() }),
      }),
    onSuccess: (res) => {
      notifications.show({
        title: t('webSettings.invite.created'),
        message:
          res?.whatsapp === 'queued'
            ? t('webSettings.invite.sentOnWhatsapp')
            : res?.inviteUrl
              ? t('webSettings.invite.copyAndSend')
              : t('webSettings.invite.createdShort'),
        color: 'success',
      });
      queryClient.invalidateQueries({ queryKey: ['team'] });
      if (res?.inviteUrl) {
        setResult(res);
      } else {
        form.reset();
        onClose();
      }
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webSettings.invite.failed'),
        color: 'danger',
      });
    },
  });

  const handleClose = () => {
    setResult(null);
    form.reset();
    onClose();
  };

  const mode = form.values.mode;
  const who = form.values.name.trim() || (mode === 'phone' ? form.values.phone : form.values.email);

  return (
    <Modal opened={opened} onClose={handleClose} title={t('webSettings.invite.title')} centered>
      {result?.inviteUrl ? (
        <Stack gap="md">
          {mode === 'phone' ? (
            <Text size="sm">
              {result.whatsapp === 'queued'
                ? t('webSettings.invite.phoneSent', { name: who })
                : t('webSettings.invite.phoneNotSent', { name: who })}
            </Text>
          ) : (
            <Text size="sm">{t('webSettings.invite.sendTo', { email: form.values.email })}</Text>
          )}
          <Code block>{result.inviteUrl}</Code>
          <Group justify="flex-end">
            {result.shareUrl ? (
              <Button
                component="a"
                href={result.shareUrl}
                target="_blank"
                rel="noreferrer"
                variant={result.whatsapp === 'queued' ? 'default' : 'filled'}
                leftSection={<IconBrandWhatsapp size={16} />}
              >
                {t('webSettings.invite.forwardOnWhatsapp')}
              </Button>
            ) : null}
            <CopyButton value={result.inviteUrl}>
              {({ copied, copy }) => (
                <Button variant="light" onClick={copy}>
                  {copied ? t('app.copied') : t('webSettings.androidApp.copyLink')}
                </Button>
              )}
            </CopyButton>
            <Button variant="default" onClick={handleClose}>
              {t('app.done')}
            </Button>
          </Group>
        </Stack>
      ) : (
        <form onSubmit={form.onSubmit((values) => mutation.mutate(values))}>
          <Stack gap="md">
            <SegmentedControl
              fullWidth
              value={form.values.mode}
              onChange={(v) => form.setFieldValue('mode', v as Mode)}
              data={[
                { value: 'phone', label: t('webSettings.invite.byPhone') },
                { value: 'email', label: t('webSettings.invite.byEmail') },
              ]}
            />
            <Text size="sm" c="dimmed">
              {mode === 'phone' ? t('webSettings.invite.phoneHelp') : t('webSettings.invite.help')}
            </Text>
            <TextInput
              label={t('webSettings.team.fullName')}
              placeholder={t('webSettings.invite.namePh')}
              {...form.getInputProps('name')}
            />
            {mode === 'phone' ? (
              <TextInput
                label={t('webSettings.invite.byPhone')}
                placeholder="+91 98765 43210"
                withAsterisk
                inputMode="tel"
                {...form.getInputProps('phone')}
              />
            ) : (
              <TextInput
                label={t('webSettings.invite.email')}
                placeholder="user@example.com"
                withAsterisk
                {...form.getInputProps('email')}
              />
            )}
            <Select
              label={t('webSettings.phoneNumbers.role')}
              placeholder={t('webSettings.invite.rolePh')}
              data={roleOptions}
              allowDeselect={false}
              withAsterisk
              {...form.getInputProps('role')}
            />
            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={handleClose}>
                {t('app.cancel')}
              </Button>
              <Button type="submit" loading={mutation.isPending}>
                {mode === 'phone' ? t('webSettings.invite.sendPhone') : t('webSettings.invite.create')}
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}
