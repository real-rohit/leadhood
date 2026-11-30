'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button, CopyButton, Divider, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconCheck, IconCopy, IconFileText, IconLink, IconLinkOff } from '@tabler/icons-react';
import { VastuService } from '@/services/vastu.service';
import { useT } from '@/i18n/app';

type Props = {
  opened: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
  /** The project's token when it was loaded (null = not shared). */
  initialToken: string | null;
};

/** Share a project with the customer (public read-only link, WhatsApp) and open the printable report. */
export function ShareModal({ opened, onClose, projectId, projectName, initialToken }: Props) {
  const { t } = useT();
  const [token, setToken] = useState<string | null>(initialToken);
  const [busy, setBusy] = useState(false);
  const url = token && typeof window !== 'undefined' ? `${window.location.origin}/vastu/view/${token}` : '';

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch {
      notifications.show({ color: 'red', message: t('webVastu.share.failed') });
    } finally {
      setBusy(false);
    }
  };
  const create = () => run(async () => { setToken((await VastuService.share(projectId)).token); });
  const stop = () => run(async () => {
    await VastuService.unshare(projectId);
    setToken(null);
    notifications.show({ message: t('webVastu.share.stopped') });
  });
  const whatsapp = () => {
    const text = `${t('webVastu.share.waText', { name: projectName })} ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('webVastu.share.title')} centered>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">{t('webVastu.share.hint')}</Text>
        {token ? (
          <>
            <TextInput value={url} readOnly onFocus={e => e.currentTarget.select()} aria-label={t('webVastu.share.copy')} />
            <Group gap="xs" grow>
              <CopyButton value={url}>
                {({ copied, copy }) => (
                  <Button variant="light" leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />} onClick={copy}>
                    {copied ? t('webVastu.share.copied') : t('webVastu.share.copy')}
                  </Button>
                )}
              </CopyButton>
              <Button color="green" leftSection={<IconBrandWhatsapp size={16} />} onClick={whatsapp}>{t('webVastu.share.whatsapp')}</Button>
            </Group>
            <Button variant="subtle" color="red" leftSection={<IconLinkOff size={16} />} loading={busy} onClick={() => void stop()}>{t('webVastu.share.stop')}</Button>
          </>
        ) : (
          <Button leftSection={<IconLink size={16} />} loading={busy} onClick={() => void create()}>{t('webVastu.share.create')}</Button>
        )}
        <Divider />
        <Button component={Link} href={`/dashboard/vastu/${projectId}/report`} target="_blank" variant="default" leftSection={<IconFileText size={16} />}>
          {t('webVastu.share.report')}
        </Button>
      </Stack>
    </Modal>
  );
}
