'use client';

import { useState } from 'react';
import { Alert, Anchor, Button, Card, Group, Stack, Text } from '@mantine/core';
import { IconBrandWhatsapp, IconDownload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { videoStudioService, type StudioProjectDetail, type StudioWhatsappFile } from '@/services/video-studio.service';

type Shareable = Navigator & { canShare?: (data: { files?: File[] }) => boolean };

/** The phone can share this file to WhatsApp through the share sheet (Web Share API level 2). */
export function canShareFile(file: File): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Shareable;
  return typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] });
}

/**
 * FR-33 "Send on WhatsApp / Status": gets the 9:16 MP4 of at most 16 MB (made once by the server),
 * then opens the phone's share sheet with the file (WhatsApp chat or Status). Where the device
 * cannot share a file, WhatsApp opens with the video link (wa.me). Every send is logged.
 */
export function WhatsappShareCard({ detail }: { detail: StudioProjectDetail }) {
  const { t } = useT();
  const { project } = detail;
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<StudioWhatsappFile | null>(null);
  // The file itself, kept so a second tap shares at once (the share sheet needs a fresh tap).
  const [blobFile, setBlobFile] = useState<File | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!project.materialId) {
    return (
      <Card withBorder radius="md" p="sm">
        <Text size="sm" c="dimmed">{t('webStudioTrust.wa.noVideo')}</Text>
      </Card>
    );
  }

  const log = (method: 'web_share' | 'wa_link' | 'download') =>
    void videoStudioService.shareLog(project.id, method).catch(() => undefined);

  const send = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const file = ready ?? (await videoStudioService.whatsappFile(project.id));
      setReady(file);
      const url = resolvePublicMediaUrl(file.url) || file.url;
      let f = blobFile;
      if (!f) {
        try {
          const blob = await fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))));
          f = new File([blob], file.fileName, { type: 'video/mp4' });
          setBlobFile(f);
        } catch {
          f = null;
        }
      }
      let shared = false;
      if (f && canShareFile(f)) {
        try {
          await navigator.share({ files: [f], title: project.title });
          shared = true;
          log('web_share');
        } catch (e) {
          const name = (e as Error)?.name;
          // Closed by the person, or the tap went stale while the file loaded: tap again.
          if (name === 'AbortError' || name === 'NotAllowedError') return;
        }
      }
      if (!shared) {
        setNote(t('webStudioTrust.wa.fallback'));
        log('wa_link');
        window.open(file.waLink, '_blank', 'noopener,noreferrer');
      }
    } catch (e) {
      setError((e as Error)?.message || t('webStudioTrust.wa.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card withBorder radius="md" p="sm" data-testid="studio-whatsapp-card">
      <Stack gap="xs">
        <Group gap="xs" wrap="nowrap">
          <IconBrandWhatsapp size={20} color="var(--mantine-color-success-6)" />
          <Text fw={600}>{t('webStudioTrust.wa.title')}</Text>
        </Group>
        <Text size="xs" c="dimmed">{t('webStudioTrust.wa.help')}</Text>
        <Group gap="xs" wrap="wrap">
          <Button
            color="success"
            leftSection={<IconBrandWhatsapp size={16} />}
            loading={busy}
            onClick={() => void send()}
            data-testid="studio-whatsapp-send"
          >
            {busy && !ready ? t('webStudioTrust.wa.preparing') : t('webStudioTrust.wa.button')}
          </Button>
          {ready && (
            <Button
              component="a"
              href={resolvePublicMediaUrl(ready.url) || ready.url}
              download={ready.fileName}
              variant="default"
              leftSection={<IconDownload size={16} />}
              onClick={() => log('download')}
            >
              {t('webStudioTrust.wa.download')}
            </Button>
          )}
        </Group>
        {ready && (
          <Text size="xs" c="dimmed">
            {t('webStudioTrust.wa.size', { size: (ready.sizeBytes / (1024 * 1024)).toFixed(1) })}
          </Text>
        )}
        {note && ready && (
          <Text size="xs">
            {note}{' '}
            <Anchor href={ready.waLink} target="_blank" rel="noopener noreferrer" size="xs">
              {t('webStudioTrust.wa.openLink')}
            </Anchor>
          </Text>
        )}
        {error && (
          <Alert color="danger" p="xs" title={t('webStudioTrust.wa.failed')}>
            <Text size="sm">{error}</Text>
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
