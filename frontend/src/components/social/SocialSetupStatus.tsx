'use client';

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Badge, Button, Card, Collapse, CopyButton, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconChevronDown,
  IconChevronUp,
  IconCircleCheck,
  IconCircleX,
  IconCopy,
  IconHelpCircle,
  IconRefresh,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import { SetupCheck, SetupStatus, SocialService } from '@/services/social.service';
import { APP_MESSAGES, useT, type AppKey, type AppT } from '@/i18n/app';

const KEY = ['social-setup-status'];

const GROUP_ORDER: SetupCheck['group'][] = ['general', 'meta', 'linkedin', 'youtube'];
// Checks that need Facebook to be asked; shown as "press Run live check" until it has run.
const LIVE_IDS = ['meta_permissions', 'meta_subscriptions'];

const ICON: Record<SetupStatus, React.ReactNode> = {
  ok: <IconCircleCheck size={18} color="var(--mantine-color-green-6)" />,
  warn: <IconAlertTriangle size={18} color="var(--mantine-color-orange-6)" />,
  missing: <IconCircleX size={18} color="var(--mantine-color-red-6)" />,
  unknown: <IconHelpCircle size={18} color="var(--mantine-color-gray-5)" />,
};

function when(iso: string | null | undefined, t: AppT): string {
  return iso ? dayjs(iso).format('D MMM YYYY, h:mm A') : t('webMore.social.ssNever');
}

/** Words for one check, from the codes and numbers the server sent. */
function hint(c: SetupCheck, t: AppT): string | null {
  const key = `webMore.social.ssH_${c.id}_${c.status}`;
  if (!(key in APP_MESSAGES)) return null;
  const d = c.data ?? {};
  const source = d.source === 'org' ? t('webMore.social.ssSrcOrg') : t('webMore.social.ssSrcPlatform');
  const accounts = (d.accounts ?? []) as Array<{
    name: string;
    tokenValid?: boolean | null;
    missingScopes?: string[];
    missingFields?: string[] | null;
    tokenApp?: { id: string; name: string | null } | null;
  }>;
  const appOf = (a: (typeof accounts)[number]) =>
    a.tokenApp ? ` — ${t('webMore.social.ssTokenApp', { app: a.tokenApp.name || a.tokenApp.id })}` : '';
  const permissionList = accounts
    .filter((a) => a.tokenValid === false || (a.missingScopes?.length ?? 0) > 0)
    .map((a) =>
      a.tokenValid === false
        ? `${a.name} (${t('webMore.social.ssInvalidToken')})`
        : `${a.name} (${a.missingScopes?.join(', ')})${appOf(a)}`,
    )
    .join('; ');
  const fieldList = accounts
    .filter((a) => (a.missingFields?.length ?? 0) > 0)
    .map((a) => `${a.name} (${a.missingFields?.join(', ')})`)
    .join('; ');
  return t(key as AppKey, {
    list:
      c.id === 'meta_app'
        ? ((d.missing as string[]) ?? []).join(', ')
        : c.id === 'meta_permissions'
          ? permissionList
          : fieldList,
    pages: d.pages,
    instagram: d.instagram,
    n: d.needReconnect,
    names: ((d.names as string[]) ?? []).join(', ') || t('webMore.social.ssNone'),
    when: when(d.lastAt, t),
    days: d.quietDays,
    source,
    status: d.privacyStatus,
    connected: d.connected,
    expired: d.expired,
  });
}

function CheckRow({ c }: { c: SetupCheck }) {
  const { t } = useT();
  const text = hint(c, t);
  return (
    <Group gap="xs" align="flex-start" wrap="nowrap">
      <span style={{ marginTop: 2 }}>{ICON[c.status]}</span>
      <div style={{ minWidth: 0 }}>
        <Text size="sm" fw={500}>
          {t(`webMore.social.ssT_${c.id}` as AppKey)}
        </Text>
        {text && (
          <Text size="xs" c="dimmed">
            {text}
          </Text>
        )}
      </div>
    </Group>
  );
}

function UrlRow({ label, value }: { label: string; value: string }) {
  const { t } = useT();
  return (
    <Group gap="xs" wrap="nowrap" align="center">
      <div style={{ minWidth: 0, flex: 1 }}>
        <Text size="xs" c="dimmed">
          {label}
        </Text>
        <Text size="xs" ff="monospace" style={{ wordBreak: 'break-all' }}>
          {value}
        </Text>
      </div>
      <CopyButton value={value} timeout={1500}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? t('webMore.social.ssCopied') : t('webMore.social.ssCopy')}>
            <ActionIcon variant="subtle" color={copied ? 'green' : 'gray'} onClick={copy} aria-label={t('webMore.social.ssCopy')}>
              <IconCopy size={16} />
            </ActionIcon>
          </Tooltip>
        )}
      </CopyButton>
    </Group>
  );
}

/**
 * Settings → Setup status (owner / admin): which platform keys exist, whether Facebook and
 * Instagram events are arriving, and (on request) the permissions Facebook has really granted.
 */
export function SocialSetupStatus() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState<boolean | null>(null);
  const { data, isLoading } = useQuery({ queryKey: KEY, queryFn: () => SocialService.setup.status() });
  const [live, setLive] = useState<SetupCheck[] | null>(null);

  const runLive = useMutation({
    mutationFn: () => SocialService.setup.live(),
    onSuccess: (res) => {
      setLive(res.checks);
      queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const checks = useMemo(() => {
    const base = (data?.checks ?? []).filter((c) => !LIVE_IDS.includes(c.id));
    const liveChecks: SetupCheck[] =
      live ?? LIVE_IDS.map((id) => ({ id, group: 'meta' as const, status: 'unknown' as const }));
    return [...base, ...liveChecks];
  }, [data, live]);

  if (isLoading || !data) {
    return (
      <Group justify="center" py="sm">
        <Loader size="xs" />
      </Group>
    );
  }

  const needs = checks.filter((c) => c.status === 'warn' || c.status === 'missing').length;
  const isOpen = opened ?? needs > 0;

  return (
    <Card withBorder radius="md" p="md" mb="md">
      <Group justify="space-between" wrap="nowrap">
        <Group gap="xs">
          <Text size="sm" fw={600}>
            {t('webMore.social.ssTitle')}
          </Text>
          <Badge size="sm" variant="light" color={needs ? 'orange' : 'green'}>
            {needs ? t('webMore.social.ssNeedAttention', { n: needs }) : t('webMore.social.ssAllSet')}
          </Badge>
        </Group>
        <Group gap="xs">
          <Tooltip label={t('webMore.social.ssLiveHelp')} multiline w={260}>
            <Button
              size="xs"
              variant="light"
              leftSection={<IconRefresh size={14} />}
              loading={runLive.isPending}
              onClick={() => runLive.mutate()}
            >
              {t('webMore.social.ssRunLive')}
            </Button>
          </Tooltip>
          <ActionIcon variant="subtle" color="gray" onClick={() => setOpened(!isOpen)} aria-label={t('webMore.social.ssTitle')}>
            {isOpen ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
          </ActionIcon>
        </Group>
      </Group>

      <Collapse expanded={isOpen}>
        <Stack gap="md" mt="md">
          {GROUP_ORDER.map((group) => {
            const rows = checks.filter((c) => c.group === group);
            if (!rows.length) return null;
            return (
              <Stack key={group} gap="xs">
                <Text size="xs" fw={600} c="dimmed" tt="uppercase">
                  {group === 'general'
                    ? t('webMore.social.ssGeneral')
                    : group === 'meta'
                      ? 'Facebook & Instagram'
                      : group === 'linkedin'
                        ? 'LinkedIn'
                        : 'YouTube'}
                </Text>
                {rows.map((c) => (
                  <CheckRow key={c.id} c={c} />
                ))}
              </Stack>
            );
          })}

          <Stack gap="xs">
            <Text size="xs" fw={600} c="dimmed" tt="uppercase">
              {t('webMore.social.ssUrlsTitle')}
            </Text>
            <UrlRow label={t('webMore.social.ssUrlLinkedin')} value={data.urls.linkedinRedirect} />
            <UrlRow label={t('webMore.social.ssUrlYoutube')} value={data.urls.youtubeRedirect} />
            <UrlRow label={t('webMore.social.ssUrlPage')} value={data.urls.pageWebhook} />
            <UrlRow label={t('webMore.social.ssUrlInstagram')} value={data.urls.instagramWebhook} />
            <UrlRow label={t('webMore.social.ssUrlDomain')} value={data.urls.loginDomain} />
          </Stack>
        </Stack>
      </Collapse>
    </Card>
  );
}
