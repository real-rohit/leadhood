'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useCallback, useEffect, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  NavLink,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useElementSize } from '@mantine/hooks';
import Link from 'next/link';
import {
  IconArrowBackUp,
  IconInbox,
  IconMail,
  IconPencil,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconAlertOctagon,
  IconArrowLeft,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  EmailAttachments,
  EmailHtmlFrame,
  formatAddress,
} from '@/components/email/EmailParts';

type Mailbox = {
  id: string;
  address: string;
  displayName?: string | null;
  organizationName?: string;
  personal: boolean;
  unread: number;
};
type MailRow = {
  id: string;
  direction: 'in' | 'out';
  fromAddress: string;
  fromName?: string | null;
  to: Array<{ address: string; name?: string }>;
  subject?: string | null;
  preview: string;
  hasAttachments: boolean;
  sendStatus?: string | null;
  readAt?: string | null;
  receivedAt: string;
};

const FOLDER_KEYS = {
  inbox: 'webMail.folderInbox',
  sent: 'webMail.folderSent',
  spam: 'webMail.folderSpam',
  trash: 'webMail.folderTrash',
} as const;

function when(iso: string, locale: string) {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

/** Mail: the member's own username@ventaiq.si and shared boxes they may open. */
export default function MailPage() {
  const { t, locale } = useT();
  const role = useAuthStore((st) => st.userProfile?.role);
  const canSetUp = role === 'owner' || role === 'admin';
  const [boxes, setBoxes] = useState<Mailbox[] | null>(null);
  const [boxId, setBoxId] = useState<string | null>(null);
  const [folder, setFolder] = useState('inbox');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<MailRow[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const [open, setOpen] = useState<any | null>(null);
  const [compose, setCompose] = useState<{
    to: string;
    subject: string;
    text: string;
    replyToMessageId?: string;
  } | null>(null);
  const [sending, setSending] = useState(false);
  // Columns follow the page's own width, so it also fits a desktop window, not just the screen.
  const { ref: rootRef, width: rootWidth } = useElementSize();
  const wide = rootWidth >= 1100;
  const mid = rootWidth === 0 || rootWidth >= 700;

  const loadBoxes = useCallback(async () => {
    try {
      const list = await api.get<Mailbox[]>('/mailboxes');
      setBoxes(list);
      setBoxId((cur) => cur || list[0]?.id || null);
    } catch (err: any) {
      setBoxes([]);
      notifications.show({
        color: 'red',
        message: err.message || t('webMail.loadBoxesFailed'),
      });
    }
  }, [t]);

  const loadRows = useCallback(async () => {
    if (!boxId) return;
    setLoadingRows(true);
    try {
      const q = new URLSearchParams({
        folder,
        ...(search.trim() ? { search: search.trim() } : {}),
      });
      const res = await api.get<{ items: MailRow[] }>(
        `/mailboxes/${boxId}/messages?${q}`,
      );
      setRows(res.items);
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || t('webMail.loadMailFailed'),
      });
    } finally {
      setLoadingRows(false);
    }
  }, [boxId, folder, search, t]);

  useEffect(() => {
    loadBoxes();
  }, [loadBoxes]);
  useEffect(() => {
    setOpen(null);
    loadRows();
  }, [loadRows]);

  const openMail = async (id: string) => {
    try {
      const mail = await api.get<any>(`/mailboxes/messages/${id}`);
      setOpen(mail);
      setRows((r) =>
        r.map((x) => (x.id === id ? { ...x, readAt: mail.readAt } : x)),
      );
      loadBoxes();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || t('webMail.openFailed'),
      });
    }
  };

  const move = async (id: string, target: string) => {
    try {
      await api.patch(`/mailboxes/messages/${id}`, { folder: target });
      setOpen(null);
      loadRows();
    } catch (err: any) {
      notifications.show({ color: 'red', message: err.message || t('webMail.actionFailed') });
    }
  };
  const remove = async (id: string, forGood: boolean) => {
    if (forGood && !(await askConfirm(t('webMail.deleteForGoodConfirm'), { danger: true }))) return;
    try {
      await api.delete(`/mailboxes/messages/${id}`);
      setOpen(null);
      loadRows();
    } catch (err: any) {
      notifications.show({ color: 'red', message: err.message || t('webMail.actionFailed') });
    }
  };

  const send = async () => {
    if (!compose || !boxId) return;
    setSending(true);
    try {
      const res = await api.post<any>(`/mailboxes/${boxId}/send`, {
        to: compose.to,
        subject: compose.subject,
        text: compose.text,
        replyToMessageId: compose.replyToMessageId,
      });
      notifications.show({
        color: res.ok ? 'green' : 'orange',
        message: res.ok ? t('webMail.sent') : t('webMail.partlySent'),
      });
      setCompose(null);
      if (folder === 'sent') loadRows();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || t('webMail.sendFailed'),
      });
    } finally {
      setSending(false);
    }
  };

  if (boxes === null) {
    return (
      <Box p="xl">
        <Loader />
      </Box>
    );
  }
  if (!boxes.length) {
    return (
      <Paper p="xl" m="md" withBorder radius="md">
        <Stack align="center" gap="xs">
          <IconMail size={36} />
          <Title order={4}>{t('webMail.noMailboxTitle')}</Title>
          <Text c="dimmed" size="sm" ta="center" maw={420}>
            {canSetUp ? t('webMail.noMailboxOwner') : t('webMail.noMailboxMember')}
          </Text>
          {canSetUp && (
            <Button component={Link} href="/dashboard/settings/email" variant="light" mt="xs">
              {t('webMail.openEmailSettings')}
            </Button>
          )}
        </Stack>
      </Paper>
    );
  }

  const box = boxes.find((b) => b.id === boxId);

  return (
    <Box p="md" ref={rootRef}>
      <Group justify="space-between" mb="md">
        <Title order={3}>{t('webMail.title')}</Title>
        <Button
          leftSection={<IconPencil size={16} />}
          onClick={() => setCompose({ to: '', subject: '', text: '' })}
        >
          {t('webMail.newMail')}
        </Button>
      </Group>
      {!wide && boxes.length > 1 && (
        <Select
          mb="sm"
          data={boxes.map((b) => ({
            value: b.id,
            label: `${b.address}${b.unread ? ` (${b.unread})` : ''}`,
          }))}
          value={boxId}
          onChange={(v) => v && setBoxId(v)}
          allowDeselect={false}
        />
      )}
      <Box
        style={{
          display: 'grid',
          gridTemplateColumns: wide
            ? 'minmax(180px, 220px) minmax(260px, 360px) 1fr'
            : mid
              ? 'minmax(240px, 320px) 1fr'
              : '1fr',
          gap: 12,
          alignItems: 'start',
        }}
      >
        {wide && (
          <Paper withBorder radius="md" p={4}>
            {boxes.map((b) => (
              <NavLink
                key={b.id}
                active={b.id === boxId}
                label={b.address}
                description={b.personal ? t('webMail.yourMailbox') : b.organizationName}
                leftSection={<IconInbox size={16} />}
                rightSection={
                  b.unread ? <Badge size="xs">{b.unread}</Badge> : null
                }
                onClick={() => setBoxId(b.id)}
              />
            ))}
          </Paper>
        )}

        {(mid || !open) && (
          <Paper withBorder radius="md" p="xs">
            <SegmentedControl
              fullWidth
              size="xs"
              data={(Object.keys(FOLDER_KEYS) as (keyof typeof FOLDER_KEYS)[]).map((f) => ({
                value: f,
                label: t(FOLDER_KEYS[f]),
              }))}
              value={folder}
              onChange={setFolder}
              mb="xs"
            />
            <Group gap={6} mb="xs" wrap="nowrap">
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                placeholder={t('webMail.searchPlaceholder')}
                leftSection={<IconSearch size={14} />}
                value={search}
                onChange={(e) => setSearch(e.currentTarget.value)}
              />
              <Tooltip label={t('webMail.refresh')}>
                <ActionIcon
                  variant="subtle"
                  onClick={loadRows}
                  aria-label={t('webMail.refresh')}
                >
                  <IconRefresh size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
            <ScrollArea.Autosize mah="max(320px, calc(100dvh - 300px))">
              {loadingRows && <Loader size="sm" m="sm" />}
              {!loadingRows && !rows.length && (
                <Text c="dimmed" size="sm" p="sm">
                  {t('webMail.emptyFolder')}
                </Text>
              )}
              {rows.map((r) => (
                <Box
                  key={r.id}
                  p="xs"
                  onClick={() => openMail(r.id)}
                  style={{
                    cursor: 'pointer',
                    borderRadius: 6,
                    background:
                      open?.id === r.id
                        ? 'var(--mantine-color-default-hover)'
                        : undefined,
                    borderBottom:
                      '1px solid var(--mantine-color-default-border)',
                  }}
                >
                  <Group justify="space-between" wrap="nowrap" gap={6}>
                    <Text
                      size="sm"
                      fw={r.readAt || r.direction === 'out' ? 400 : 700}
                      truncate
                    >
                      {r.direction === 'out'
                        ? t('webMail.toList', { list: r.to.map((x) => x.address).join(', ') })
                        : r.fromName || r.fromAddress}
                    </Text>
                    <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                      {when(r.receivedAt, locale)}
                    </Text>
                  </Group>
                  <Text
                    size="sm"
                    fw={r.readAt || r.direction === 'out' ? 400 : 600}
                    truncate
                  >
                    {r.subject || t('webMail.noSubject')}
                  </Text>
                  <Text size="xs" c="dimmed" lineClamp={1}>
                    {r.sendStatus === 'failed' ? t('webMail.notDeliveredPrefix') : ''}
                    {r.preview}
                  </Text>
                </Box>
              ))}
            </ScrollArea.Autosize>
          </Paper>
        )}

        {(mid || open) && (
          <Paper withBorder radius="md" p="md" style={{ minHeight: 300 }}>
            {!mid && (
              <Button
                size="xs"
                variant="subtle"
                leftSection={<IconArrowLeft size={14} />}
                mb="xs"
                onClick={() => setOpen(null)}
              >
                {t('webMail.back')}
              </Button>
            )}
            {!open ? (
              <Text c="dimmed" size="sm">
                {box ? t('webMail.pickMail', { address: box.address }) : ''}
              </Text>
            ) : (
              <Stack gap="xs">
                <Group justify="space-between" align="flex-start">
                  <Title order={4}>{open.subject || t('webMail.noSubject')}</Title>
                  <Group gap={4}>
                    {open.direction === 'in' && (
                      <Button
                        size="xs"
                        variant="light"
                        leftSection={<IconArrowBackUp size={14} />}
                        onClick={() =>
                          setCompose({
                            to: open.fromAddress,
                            subject: /^re:/i.test(open.subject || '')
                              ? open.subject
                              : `Re: ${open.subject || ''}`,
                            text: '',
                            replyToMessageId: open.id,
                          })
                        }
                      >
                        {t('webMail.reply')}
                      </Button>
                    )}
                    {open.folder !== 'spam' && open.direction === 'in' && (
                      <Tooltip label={t('webMail.spam')}>
                        <ActionIcon
                          variant="subtle"
                          onClick={() => move(open.id, 'spam')}
                          aria-label={t('webMail.moveToSpam')}
                        >
                          <IconAlertOctagon size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                    {open.folder === 'spam' && (
                      <Button
                        size="xs"
                        variant="subtle"
                        onClick={() => move(open.id, 'inbox')}
                      >
                        {t('webMail.notSpam')}
                      </Button>
                    )}
                    <Tooltip
                      label={
                        open.folder === 'trash' ? t('webMail.deleteForGood') : t('webMail.delete')
                      }
                    >
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        onClick={() => remove(open.id, open.folder === 'trash')}
                        aria-label={open.folder === 'trash' ? t('webMail.deleteForGood') : t('webMail.delete')}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Group>
                <Text size="sm">
                  <b>{t('webMail.from')}</b>{' '}
                  {formatAddress({
                    address: open.fromAddress,
                    name: open.fromName,
                  })}
                </Text>
                <Text size="sm">
                  <b>{t('webMail.to')}</b> {(open.to || []).map(formatAddress).join(', ')}
                </Text>
                {!!open.cc?.length && (
                  <Text size="sm">
                    <b>{t('webMail.cc')}</b> {open.cc.map(formatAddress).join(', ')}
                  </Text>
                )}
                <Text size="xs" c="dimmed">
                  {new Date(open.receivedAt).toLocaleString(locale)}
                  {open.sendStatus === 'failed' &&
                    ` · ${t('webMail.notDelivered', { error: open.sendError || '' })}`}
                </Text>
                <EmailAttachments attachments={open.attachments} />
                <EmailHtmlFrame
                  html={open.html}
                  text={open.text}
                  attachments={open.attachments}
                  minHeight={460}
                />
              </Stack>
            )}
          </Paper>
        )}
      </Box>

      <Modal
        opened={!!compose}
        onClose={() => setCompose(null)}
        title={
          compose?.replyToMessageId
            ? t('webMail.reply')
            : t('webMail.composeFrom', { address: box?.address || '' })
        }
        size="lg"
      >
        {compose && (
          <Stack>
            <TextInput
              label={t('webMail.toLabel')}
              placeholder="name@example.com, other@example.com"
              value={compose.to}
              onChange={(e) =>
                setCompose({ ...compose, to: e.currentTarget.value })
              }
            />
            <TextInput
              label={t('webMail.subjectLabel')}
              value={compose.subject}
              onChange={(e) =>
                setCompose({ ...compose, subject: e.currentTarget.value })
              }
            />
            <Textarea
              label={t('webMail.messageLabel')}
              autosize
              minRows={8}
              value={compose.text}
              onChange={(e) =>
                setCompose({ ...compose, text: e.currentTarget.value })
              }
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setCompose(null)}>
                {t('webMail.cancel')}
              </Button>
              <Button
                loading={sending}
                onClick={send}
                disabled={!compose.to.trim() || !compose.text.trim()}
              >
                {t('webMail.send')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Box>
  );
}
