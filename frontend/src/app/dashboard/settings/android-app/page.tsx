'use client';

import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  CopyButton,
  Group,
  Loader,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import {
  IconBrandWhatsapp,
  IconCheck,
  IconCopy,
  IconDownload,
  IconInfoCircle,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type Release = {
  buildNumber: number;
  versionName: string;
  sizeBytes: number;
  notes: string;
  uploadedAt: string;
};
type ShareLink = {
  url: string;
  expiresAt: string;
  buildNumber: number;
  versionName: string;
  sizeBytes: number;
};

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;

/**
 * The newest Android app, to install on a new member's phone. Later updates
 * reach the app by themselves; this is only for the first install.
 */
export default function AndroidAppSettingsPage() {
  const [link, setLink] = useState<ShareLink | null>(null);
  const { t } = useT();
  const { data, isLoading } = useQuery({
    queryKey: ['mobile-app-release'],
    queryFn: () => api.get<{ release: Release | null }>('/mobile-app/release'),
  });
  const release = data?.release ?? null;

  const makeLink = useMutation({
    mutationFn: () => api.get<ShareLink>('/mobile-app/release/share-link'),
    onSuccess: (l) => setLink(l),
    onError: (e: Error) =>
      notifications.show({ color: 'red', title: t('webSettings.androidApp.linkFailed'), message: e.message }),
  });

  /** The share link downloads without sign-in, so the browser saves it directly. */
  const download = async () => {
    const l = link ?? (await makeLink.mutateAsync());
    window.location.href = l.url;
  };

  const whatsappText = link
    ? t('webSettings.androidApp.whatsappText', { url: link.url, date: dayjs(link.expiresAt).format('D MMM') })
    : '';

  return (
    <Stack gap="md" maw={720}>
      <div>
        <Title order={3}>{t('webSettings.androidApp.title')}</Title>
        <Text c="dimmed" size="sm">
          {t('webSettings.androidApp.subtitle')}
        </Text>
      </div>

      <Card withBorder radius="md" p="lg">
        {isLoading ? (
          <Loader size="sm" />
        ) : !release ? (
          <Alert icon={<IconInfoCircle size={18} />} color="gray">
            {t('webSettings.androidApp.noBuild')}
          </Alert>
        ) : (
          <Stack gap="sm">
            <Group justify="space-between" align="flex-start">
              <div>
                <Text fw={700} size="lg">
                  {t('webSettings.androidApp.version', { version: release.versionName, build: release.buildNumber })}
                </Text>
                <Text c="dimmed" size="sm">
                  {t('webSettings.androidApp.published', {
                    size: mb(release.sizeBytes),
                    date: dayjs(release.uploadedAt).format('D MMM YYYY, h:mm A'),
                  })}
                </Text>
              </div>
              <Button
                leftSection={<IconDownload size={18} />}
                onClick={download}
                loading={makeLink.isPending && !link}
              >
                {t('webSettings.androidApp.download')}
              </Button>
            </Group>
            {release.notes ? (
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {release.notes}
              </Text>
            ) : null}
          </Stack>
        )}
      </Card>

      {release ? (
        <Card withBorder radius="md" p="lg">
          <Stack gap="sm">
            <Text fw={600}>{t('webSettings.androidApp.shareTitle')}</Text>
            <Text c="dimmed" size="sm">
              {t('webSettings.androidApp.shareHelp')}
            </Text>
            {link ? (
              <>
                <TextInput value={link.url} readOnly onFocus={(e) => e.currentTarget.select()} />
                <Group>
                  <CopyButton value={link.url}>
                    {({ copied, copy }) => (
                      <Button
                        variant="light"
                        leftSection={copied ? <IconCheck size={18} /> : <IconCopy size={18} />}
                        onClick={copy}
                      >
                        {copied ? t('app.copied') : t('webSettings.androidApp.copyLink')}
                      </Button>
                    )}
                  </CopyButton>
                  <Button
                    variant="light"
                    color="green"
                    leftSection={<IconBrandWhatsapp size={18} />}
                    component="a"
                    href={`https://wa.me/?text=${encodeURIComponent(whatsappText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('webSettings.androidApp.sendWhatsapp')}
                  </Button>
                  <Text c="dimmed" size="xs">
                    {t('webSettings.androidApp.worksTill', { date: dayjs(link.expiresAt).format('D MMM, h:mm A') })}
                  </Text>
                </Group>
              </>
            ) : (
              <Group>
                <Button variant="light" onClick={() => makeLink.mutate()} loading={makeLink.isPending}>
                  {t('webSettings.androidApp.makeLink')}
                </Button>
              </Group>
            )}
          </Stack>
        </Card>
      ) : null}
    </Stack>
  );
}
