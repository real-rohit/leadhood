'use client';

import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Image, Loader, Modal, Select, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconPhoto } from '@tabler/icons-react';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { BROWSER_HANDS_KEYS, BrowserHandsService, type TextRefView } from '@/services/browser-hands.service';

/** A member of the org, for the owner / admin member filter and pickers. */
export interface Member {
  id: string;
  name: string;
  /** Members invited by WhatsApp number may have no email. */
  email?: string | null;
  role?: string;
}

export const memberName = (members: Member[] | undefined, userId: string | null | undefined, t: AppT) =>
  (userId && members?.find((m) => m.id === userId)?.name) || (userId ? t('webBrowserHands.someone') : '—');

/** Text for `key`, or `fallback` when the key has no entry (server kinds the page does not know yet). */
export function tryT(t: AppT, key: string, params: Record<string, string | number | null | undefined> | undefined, fallback: string) {
  const out = t(key as AppKey, params);
  return out === key ? fallback : out;
}

export function useWhen() {
  const { locale } = useT();
  return (iso: string | null | undefined) =>
    iso
      ? new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
      : '—';
}

/** "3 min ago" for last-seen times; the full date after a day. */
export function useAgo() {
  const { t } = useT();
  const when = useWhen();
  return (iso: string | null | undefined) => {
    if (!iso) return t('webBrowserHands.never');
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return t('webBrowserHands.justNow');
    if (s < 3600) return t('webBrowserHands.minutesAgo', { n: Math.round(s / 60) });
    if (s < 86_400) return t('webBrowserHands.hoursAgo', { n: Math.round(s / 3600) });
    return when(iso);
  };
}

const STATUS_COLOR: Record<string, string> = {
  awaiting_start: 'warning',
  running: 'primary',
  done: 'success',
  failed: 'danger',
  stopped: 'neutral',
  declined: 'neutral',
  expired: 'neutral',
  paused: 'warning',
  queued: 'neutral',
  leased: 'primary',
  cancelled: 'neutral',
  lost: 'danger',
  pending: 'warning',
  approved: 'success',
  executed: 'success',
  rejected: 'danger',
  stale: 'warning',
  offline: 'neutral',
  online: 'primary',
  attended: 'success',
};

/** A status badge: `webBrowserHands.status.<status>`, colours from the theme. */
export function StatusBadge({ status }: { status: string }) {
  const { t } = useT();
  return (
    <Badge color={STATUS_COLOR[status] ?? 'neutral'} variant="light">
      {tryT(t, `webBrowserHands.status.${status}`, undefined, status)}
    </Badge>
  );
}

/** A server text (TextRef kind + params) in the reader's language: `webBrowserHands.text.<kind>`. */
export function textRefLabel(t: AppT, ref: TextRefView | string | null | undefined, fallback = ''): string {
  if (!ref) return fallback;
  if (typeof ref === 'string') return ref;
  const params: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(ref.params ?? {})) {
    if (Array.isArray(v)) params[k] = v.map((x) => tryT(t, `webBrowserHands.diff.${x}`, undefined, String(x))).join(', ');
    else if (v === null || v === undefined) params[k] = null;
    else params[k] = typeof v === 'number' ? v : String(v);
  }
  if (typeof params.tool === 'string') params.tool = toolLabel(t, params.tool);
  if (typeof params.reason === 'string') params.reason = tryT(t, `webBrowserHands.revoke.${params.reason}`, undefined, params.reason);
  return tryT(t, `webBrowserHands.text.${ref.kind}`, params, fallback || ref.kind);
}

/** browser_click → "Click" (`webBrowserHands.tool.click`). */
export function toolLabel(t: AppT, tool: string | null | undefined): string {
  if (!tool) return '—';
  const short = tool.replace(/^browser_/, '');
  return tryT(t, `webBrowserHands.tool.${short}`, undefined, tool);
}

/** Member filter for owner / admin ("Everyone" or one member). */
export function MemberFilter({
  members,
  value,
  onChange,
  label,
  placeholder,
}: {
  members: Member[] | undefined;
  value: string | null;
  onChange: (v: string | null) => void;
  label?: string;
  placeholder?: string;
}) {
  const { t } = useT();
  return (
    <Select
      label={label ?? t('webBrowserHands.member')}
      placeholder={placeholder ?? t('webBrowserHands.everyone')}
      data={(members ?? []).map((m) => ({ value: m.id, label: m.name || m.email || m.id }))}
      value={value}
      onChange={onChange}
      clearable
      searchable
      w={220}
    />
  );
}

/**
 * A screenshot the helper took (blurred before upload). Loads the signed link; on local disk storage
 * (no link) it loads the image through the API with the login header.
 */
export function ScreenshotThumb({ screenshotId, size = 96 }: { screenshotId: string; size?: number }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: BROWSER_HANDS_KEYS.screenshot(screenshotId),
    queryFn: async () => {
      const meta = await BrowserHandsService.screenshotUrl(screenshotId);
      if (meta.url) return { ...meta, blob: null as Blob | null };
      return { ...meta, blob: await BrowserHandsService.screenshotImage(screenshotId) };
    },
    // Signed links last 10 minutes.
    staleTime: 8 * 60_000,
    gcTime: 9 * 60_000,
    retry: false,
  });
  // A local-storage image comes as bytes: one object URL per mounted thumbnail, freed on unmount.
  const blob = q.data?.blob ?? null;
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setBlobUrl(null);
    const u = URL.createObjectURL(blob);
    setBlobUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  const src = q.data?.url ?? blobUrl;

  if (q.isLoading) return <Loader size="xs" />;
  if (q.isError || !src)
    return (
      <Text size="xs" c="dimmed">
        <IconPhoto size={14} /> {t('webBrowserHands.shot.gone')}
      </Text>
    );
  return (
    <>
      <UnstyledButton onClick={() => setOpen(true)} aria-label={t('webBrowserHands.shot.open')}>
        <Image src={src} alt={t('webBrowserHands.shot.alt')} w={size} h={Math.round(size * 0.62)} fit="cover" radius="sm" />
      </UnstyledButton>
      <Modal opened={open} onClose={() => setOpen(false)} size="xl" title={t('webBrowserHands.shot.title')}>
        <Stack gap="xs">
          <Image src={src} alt={t('webBrowserHands.shot.alt')} radius="sm" />
          <Text size="xs" c="dimmed">
            {q.data?.origin ? `${q.data.origin} · ` : ''}
            {t('webBrowserHands.shot.blurred', { n: q.data?.blurredFields ?? 0 })}
          </Text>
        </Stack>
      </Modal>
    </>
  );
}
