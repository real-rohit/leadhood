'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActionIcon, Box, Button, CopyButton, Group, Loader, Modal, SegmentedControl, Text, TextInput, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconCopy, IconDeviceDesktop, IconDeviceMobile, IconLink, IconLinkOff } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { BlogService, type PostInput } from '@/services/blog.service';
import { siteUrl } from '@/services/sites.service';
import type { PublicPageResponse } from '@/lib/site-public';

type Props = {
  opened: boolean;
  onClose: () => void;
  postId: string;
  /** Unsaved changes in the editor: the preview shows them, nothing is saved. */
  draft: PostInput;
  subdomain: string | null;
};

/**
 * G10.5: the post exactly as it will look on the site — in the site's own theme, on a desktop
 * or a phone — including unsaved changes. A share link lets someone see it before it's published.
 */
export function PreviewModal({ opened, onClose, postId, draft, subdomain }: Props) {
  const { t } = useT();
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [page, setPage] = useState<PublicPageResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [share, setShare] = useState<{ url: string; expiresAt: string } | null>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const ready = useRef(false);
  const linkBase = subdomain ? siteUrl(subdomain, '/').replace(/\/$/, '') : '';

  const send = useCallback(
    (p: PublicPageResponse | null) => {
      if (!p || !ready.current) return;
      frame.current?.contentWindow?.postMessage({ type: 'vq-blog-preview', page: p, linkBase }, window.location.origin);
    },
    [linkBase],
  );

  // The frame says when it can take a page.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'vq-blog-preview-ready') return;
      if (e.source !== frame.current?.contentWindow) return;
      ready.current = true;
      send(page);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [page, send]);

  // Rendered by the server like a save would clean it; refreshed shortly after each change.
  const draftKey = JSON.stringify(draft);
  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      BlogService.preview(postId, JSON.parse(draftKey) as PostInput)
        .then((p) => {
          if (cancelled) return;
          setPage(p);
          send(p);
        })
        .catch((err: Error) => notifications.show({ color: 'red', message: err.message }))
        .finally(() => !cancelled && setLoading(false));
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [opened, postId, draftKey, send]);

  useEffect(() => {
    if (!opened) ready.current = false;
  }, [opened]);

  const makeLink = async () => {
    try {
      const r = await BlogService.sharePreview(postId);
      setShare({ url: `${window.location.origin}/blog-preview/${r.token}`, expiresAt: r.expiresAt });
    } catch (err) {
      notifications.show({ color: 'red', message: (err as Error).message });
    }
  };
  const stopLink = async () => {
    try {
      await BlogService.stopSharingPreview(postId);
      setShare(null);
      notifications.show({ color: 'green', message: t('webBlogPreview.stopped') });
    } catch (err) {
      notifications.show({ color: 'red', message: (err as Error).message });
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen
      padding={0}
      withCloseButton={false}
      transitionProps={{ duration: 0 }}
      styles={{ body: { height: '100%', display: 'flex', flexDirection: 'column' } }}
    >
      <Group justify="space-between" px="md" py="xs" wrap="wrap" gap="xs" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
        <Group gap="sm">
          <Text fw={700}>{t('webBlogPreview.title')}</Text>
          {loading ? <Loader size="xs" /> : null}
          <SegmentedControl
            size="xs"
            value={device}
            onChange={(d) => setDevice(d as 'desktop' | 'mobile')}
            data={[
              { value: 'desktop', label: <IconDeviceDesktop size={16} aria-label={t('webBlogPreview.desktop')} /> },
              { value: 'mobile', label: <IconDeviceMobile size={16} aria-label={t('webBlogPreview.mobile')} /> },
            ]}
          />
        </Group>
        <Group gap="xs" wrap="wrap">
          {share ? (
            <>
              <TextInput size="xs" w={280} readOnly value={share.url} aria-label={t('webBlogPreview.link')} onFocus={(e) => e.currentTarget.select()} />
              <CopyButton value={share.url}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? t('webBlogPreview.copied') : t('webBlogPreview.copy')}>
                    <ActionIcon variant="light" onClick={copy} aria-label={t('webBlogPreview.copy')}>
                      {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                    </ActionIcon>
                  </Tooltip>
                )}
              </CopyButton>
              <Text size="xs" c="dimmed">
                {t('webBlogPreview.until', { date: dayjs(share.expiresAt).format('D MMM') })}
              </Text>
              <Button size="xs" variant="subtle" color="red" leftSection={<IconLinkOff size={14} />} onClick={stopLink}>
                {t('webBlogPreview.stop')}
              </Button>
            </>
          ) : (
            <Tooltip label={t('webBlogPreview.shareHelp')} multiline w={260}>
              <Button size="xs" variant="light" leftSection={<IconLink size={14} />} onClick={makeLink}>
                {t('webBlogPreview.share')}
              </Button>
            </Tooltip>
          )}
          <Button size="xs" variant="default" onClick={onClose}>
            {t('webBlogPreview.close')}
          </Button>
        </Group>
      </Group>
      <Box style={{ flex: 1, background: 'var(--mantine-color-default-hover)', overflow: 'auto', display: 'flex', justifyContent: 'center' }} p={device === 'mobile' ? 'md' : 0}>
        <iframe
          ref={frame}
          title={t('webBlogPreview.title')}
          src="/blog-preview/frame"
          style={{
            border: device === 'mobile' ? '1px solid var(--mantine-color-default-border)' : 0,
            borderRadius: device === 'mobile' ? 16 : 0,
            width: device === 'mobile' ? 390 : '100%',
            height: device === 'mobile' ? 780 : '100%',
            background: 'var(--mantine-color-body)',
          }}
        />
      </Box>
    </Modal>
  );
}
