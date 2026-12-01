'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Group, Menu, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconPlus } from '@tabler/icons-react';
import { api } from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';

function toList(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as { items?: unknown[]; labels?: unknown[] }).items ??
        (raw as { labels?: unknown[] }).labels ??
        [])
      : [];
  return list.map((l) => String(l)).filter(Boolean);
}

/**
 * Chat labels from the organisation's label catalog (same list as the mobile
 * app). Owner / admin can type a new label here, which joins the catalog too.
 */
export function InboxChatLabels({
  conversationId,
  labels,
  onChange,
}: {
  conversationId: string;
  labels: string[];
  onChange: (labels: string[]) => void;
}) {
  const { t } = useT();
  const [catalog, setCatalog] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const { canCreateTags } = usePermissions();

  useEffect(() => {
    api
      .get('/inbox/labels/catalog')
      .then((res) => setCatalog(toList(res)))
      .catch(() => setCatalog([]));
  }, []);

  const save = async (next: string[]) => {
    const previous = labels;
    onChange(next);
    try {
      await api.put(`/inbox/conversations/${conversationId}/labels`, { labels: next });
    } catch {
      onChange(previous);
      notifications.show({ title: t('webWork.inboxUi.labelsNotSaved'), message: t('app.tryAgain'), color: 'danger' });
    }
  };

  const addNew = async () => {
    const name = draft.trim();
    if (!name) return;
    setDraft('');
    if (!catalog.includes(name)) {
      try {
        setCatalog(toList(await api.put('/inbox/labels/catalog', { labels: [...catalog, name] })));
      } catch {
        notifications.show({ title: t('webWork.inboxUi.labelNotAdded'), message: t('app.tryAgain'), color: 'danger' });
        return;
      }
    }
    if (!labels.includes(name)) await save([...labels, name]);
  };

  const options = [...new Set([...catalog, ...labels])];

  return (
    <Stack gap={6}>
      <Group justify="space-between">
        <Text className="inbox-side-label" mb={0}>
          {t('webWork.inboxUi.chatLabels')}
        </Text>
        <Menu shadow="md" width={230} position="bottom-end" closeOnItemClick={false}>
          <Menu.Target>
            <Button size="compact-xs" variant="subtle" color="neutral">
              {t('webWork.inboxUi.manage')}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>{t('webWork.inboxUi.toggleLabels')}</Menu.Label>
            {options.length === 0 && (
              <Text size="xs" c="dimmed" px="sm" py={4}>
                {t('webWork.inboxUi.noLabelsYet')}
              </Text>
            )}
            {options.map((name) => {
              const has = labels.includes(name);
              return (
                <Menu.Item
                  key={name}
                  onClick={() => void save(has ? labels.filter((l) => l !== name) : [...labels, name])}
                  leftSection={has ? <IconCheck size={14} color="var(--color-action-primary)" /> : <div style={{ width: 14 }} />}
                >
                  {name}
                </Menu.Item>
              );
            })}
            {canCreateTags && (
              <>
                <Menu.Divider />
                <Group gap={4} px={6} py={4} wrap="nowrap">
                  <TextInput
                    size="xs"
                    placeholder={t('webWork.inboxUi.newLabel')}
                    value={draft}
                    onChange={(e) => setDraft(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void addNew();
                    }}
                    style={{ flex: 1 }}
                  />
                  <Button size="compact-xs" variant="light" onClick={() => void addNew()} aria-label={t('webWork.inboxUi.addLabel')}>
                    <IconPlus size={14} />
                  </Button>
                </Group>
              </>
            )}
          </Menu.Dropdown>
        </Menu>
      </Group>
      {labels.length > 0 ? (
        <Group gap={6}>
          {labels.map((lbl) => (
            <Badge key={lbl} size="xs" color="neutral" variant="light" style={{ textTransform: 'none' }}>
              {lbl}
            </Badge>
          ))}
        </Group>
      ) : (
        <Text size="xs" c="dimmed">
          {t('app.none')}
        </Text>
      )}
    </Stack>
  );
}
