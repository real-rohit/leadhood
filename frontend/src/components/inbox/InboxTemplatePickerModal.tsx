'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconInfoCircle, IconRefresh, IconSend } from '@tabler/icons-react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

type PickerTemplate = {
  id: string;
  name: string;
  category: string;
  purpose: string | null;
  language: string;
  bodyText: string;
  bodyVariables: string[];
  headerFormat: string | null;
  headerMediaUrl: string | null;
  /** missing: variables the lead cannot fill (a date, a time) — the person types them. */
  preview: { values: string[]; fallbacks: string[]; missing?: string[]; text: string };
};

type PickerResponse = {
  window: { open: boolean; lastCustomerAt: string | null; closesAt: string | null };
  instanceId: string | null;
  templates: PickerTemplate[];
};

function fill(body: string, variables: string[], values: string[]) {
  return body.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (whole, name) => {
    const i = variables.indexOf(name);
    return i >= 0 && values[i] ? values[i] : whole;
  });
}

/**
 * Inbox chat: send an approved official WhatsApp template — the only way to message a
 * DoubleTick customer once 24h have passed since their last message.
 */
export function InboxTemplatePickerModal({
  opened,
  onClose,
  onSent,
  conversationId,
}: {
  opened: boolean;
  onClose: () => void;
  onSent?: () => void;
  conversationId: string;
}) {
  const { t: tr, locale } = useT();
  const { userProfile } = useAuthStore();
  const orgId = userProfile?.organizationId;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const canSync = !!userProfile?.role && userProfile.role !== 'agent';

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['inbox-template-picker', orgId, conversationId],
    queryFn: () =>
      api.get<PickerResponse>(`/organizations/${orgId}/whatsapp-templates/conversations/${conversationId}`),
    enabled: opened && !!orgId && !!conversationId,
    // Templates change outside this dialog (sync, Meta review): never show an old empty list.
    staleTime: 0,
  });

  useEffect(() => {
    if (!opened) return;
    setSelectedId(null);
    setValues({});
    setSending(false);
    if (orgId && conversationId) void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, conversationId]);

  /** Pull this number's templates from Meta / DoubleTick, then reload the list. */
  const syncFromProvider = async () => {
    if (!orgId) return;
    setSyncing(true);
    try {
      let instanceIds = data?.instanceId ? [data.instanceId] : [];
      if (!instanceIds.length) {
        const options = await api.get<{ instances: Array<{ id: string }> }>(
          `/organizations/${orgId}/whatsapp-templates/options`,
        );
        instanceIds = (options.instances || []).map((i) => i.id);
      }
      let synced = 0;
      for (const instanceId of instanceIds) {
        const out = await api.post<{ synced: number }>(`/organizations/${orgId}/whatsapp-templates/sync`, {
          instanceId,
        });
        synced += out?.synced || 0;
      }
      notifications.show({
        title: tr('webWork.inboxUi.templatesSynced', { count: synced }),
        message: '',
        color: 'success',
      });
      await refetch();
    } catch (err: any) {
      notifications.show({ title: tr('webWork.inboxUi.templatesSyncFailed'), message: err?.message, color: 'danger' });
    } finally {
      setSyncing(false);
    }
  };

  const templates = data?.templates || [];
  const selected = templates.find((t) => t.id === selectedId) || null;

  // Pre-fill the inputs with what the lead data gives; a slot the lead cannot fill (a date)
  // stays empty so the person types it — never a stand-in like "you".
  useEffect(() => {
    if (!selected) return;
    const missing = selected.preview.missing || [];
    setValues(
      Object.fromEntries(
        selected.bodyVariables.map((v, i) => [v, missing.includes(v) ? '' : selected.preview.values[i] || '']),
      ),
    );
  }, [selected]);

  const previewText = useMemo(() => {
    if (!selected) return '';
    const vals = selected.bodyVariables.map((v) => values[v] || '');
    return fill(selected.bodyText, selected.bodyVariables, vals);
  }, [selected, values]);

  const send = async () => {
    if (!selected || !orgId) return;
    setSending(true);
    try {
      await api.post(`/organizations/${orgId}/whatsapp-templates/${selected.id}/send`, {
        conversationId,
        values,
      });
      notifications.show({ title: tr('webWork.inboxUi.templateSent'), message: selected.name, color: 'success' });
      onSent?.();
      onClose();
    } catch (err: any) {
      notifications.show({ title: tr('webWork.inboxUi.templateNotSent'), message: err?.message, color: 'danger' });
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={<Text fw={600}>{tr('webWork.inboxUi.sendWaTemplate')}</Text>} size="lg" centered>
      <Stack gap="sm">
        {data &&
          (data.window.open ? (
            <Text size="xs" c="dimmed">
              {tr('webWork.inboxUi.windowOpen', {
                time: data.window.closesAt ? new Date(data.window.closesAt).toLocaleString(locale) : '',
              })}
            </Text>
          ) : (
            <Alert color="caution" variant="light" icon={<IconInfoCircle size={16} />} py={6}>
              <Text size="xs">
                {tr('webWork.inboxUi.windowClosed')}
              </Text>
            </Alert>
          ))}

        {isLoading || (isFetching && !templates.length) ? (
          <Group justify="center" py="lg">
            <Loader size="sm" />
          </Group>
        ) : error ? (
          <Text c="danger" size="sm">
            {(error as Error).message}
          </Text>
        ) : templates.length === 0 ? (
          <Stack align="center" gap="xs" py="lg">
            <Text c="dimmed" ta="center" size="sm">
              {tr('webWork.inboxUi.noTemplates')}
            </Text>
            {canSync && (
              <Button
                size="xs"
                variant="light"
                leftSection={<IconRefresh size={14} />}
                loading={syncing}
                onClick={syncFromProvider}
              >
                {tr('webWork.inboxUi.syncFromMeta')}
              </Button>
            )}
          </Stack>
        ) : (
          <ScrollArea.Autosize mah={260}>
            <Stack gap={6}>
              {templates.map((t) => (
                <UnstyledButton
                  key={t.id}
                  onClick={() => setSelectedId(t.id)}
                  style={{
                    border: `1px solid ${t.id === selectedId ? 'var(--color-border-strong)' : 'var(--color-border-default)'}`,
                    borderRadius: 8,
                    padding: 8,
                    background: t.id === selectedId ? 'var(--color-bg-subtle)' : undefined,
                  }}
                >
                  <Group gap="xs" mb={2}>
                    <Text size="sm" fw={600}>
                      {t.name}
                    </Text>
                    <Badge size="xs" variant="outline" color={t.category === 'MARKETING' ? 'warning' : 'neutral'}>
                      {t.category}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed" lineClamp={2}>
                    {t.preview.text}
                  </Text>
                </UnstyledButton>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        )}

        {selected && (
          <Stack gap={6}>
            {selected.bodyVariables.map((v) => {
              const missing = (selected.preview.missing || []).includes(v);
              return (
                <TextInput
                  key={v}
                  size="xs"
                  label={`{{${v}}}`}
                  withAsterisk={missing}
                  placeholder={missing ? tr('webWork.inboxUi.typeTemplateValue') : undefined}
                  description={missing ? tr('webWork.inboxUi.templateValueNotOnLead') : undefined}
                  value={values[v] || ''}
                  onChange={(e) => {
                    const next = e.currentTarget.value;
                    setValues((prev) => ({ ...prev, [v]: next }));
                  }}
                  error={
                    !missing &&
                    selected.preview.fallbacks.includes(v) &&
                    values[v] === selected.preview.values[selected.bodyVariables.indexOf(v)]
                      ? tr('webWork.inboxUi.noLeadValue')
                      : undefined
                  }
                />
              );
            })}
            {selected.headerFormat && selected.headerFormat !== 'TEXT' && !selected.headerMediaUrl && (
              <Text size="xs" c="danger">
                {tr('webWork.inboxUi.needsHeaderMedia')}
              </Text>
            )}
            <Text size="xs" fw={600}>
              {tr('webWork.inboxUi.customerWillGet')}
            </Text>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
              {previewText}
            </Text>
          </Stack>
        )}

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {tr('app.cancel')}
          </Button>
          <Button
            leftSection={<IconSend size={14} />}
            onClick={send}
            loading={sending}
            disabled={
              !selected ||
              selected.bodyVariables.some((v) => !String(values[v] || '').trim()) ||
              (!!selected.headerFormat && selected.headerFormat !== 'TEXT' && !selected.headerMediaUrl)
            }
          >
            {tr('webWork.inboxUi.sendTemplate')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

