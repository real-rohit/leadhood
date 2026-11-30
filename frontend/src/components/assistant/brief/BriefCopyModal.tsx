'use client';

import { Button, Group, Modal, MultiSelect, Select, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/app';
import { AssistantService, ASSISTANT_KEYS } from '@/services/assistant.service';
import api from '@/utils/api';

type Member = { id: string; name: string };
type Template = { id: string; name: string; config: Record<string, unknown> };

/**
 * Copy a member's saved Morning Brief to other members (their setup is replaced) and / or into a
 * member template (everyone who follows it gets the brief).
 */
export function BriefCopyModal({ fromUserId, raw, onClose }: { fromUserId: string; raw: Record<string, unknown>; onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [userIds, setUserIds] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: members = [] } = useQuery({
    queryKey: ['organization-members', 'brief-copy'],
    queryFn: () => api.get<Member[]>('/organizations/members'),
  });
  const { data: templates = [] } = useQuery({
    queryKey: ['member-templates'],
    queryFn: () => api.get<Template[]>('/organizations/member-templates'),
    // A manager may not see templates: the picker is simply left out then.
    retry: false,
  });

  const run = async () => {
    setBusy(true);
    let done = 0;
    for (const id of userIds) {
      try {
        await AssistantService.updateBrief(id, { copyFromUserId: fromUserId });
        queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.brief(id) });
        queryClient.invalidateQueries({ queryKey: ['member-config', id] });
        done += 1;
      } catch (err) {
        const name = members.find((m) => m.id === id)?.name ?? id;
        notifications.show({ title: t('webBrief.copy.failed', { name }), message: err instanceof Error ? err.message : '', color: 'danger' });
      }
    }
    const template = templates.find((x) => x.id === templateId);
    if (template) {
      try {
        // A template is saved whole: its other keys stay as they are.
        await api.put(`/organizations/member-templates/${template.id}`, { config: { ...template.config, aiAgentBrief: raw } });
        queryClient.invalidateQueries({ queryKey: ['member-templates'] });
        done += 1;
      } catch (err) {
        notifications.show({ title: t('webBrief.copy.failed', { name: template.name }), message: err instanceof Error ? err.message : '', color: 'danger' });
      }
    }
    setBusy(false);
    if (done) {
      notifications.show({ message: t('webBrief.copy.done', { n: done }), color: 'success' });
      onClose();
    }
  };

  return (
    <Modal opened onClose={onClose} title={t('webBrief.copy.title')} centered>
      <Stack gap="sm">
        <Text size="xs" c="dimmed">
          {t('webBrief.copy.help')}
        </Text>
        <MultiSelect
          label={t('webBrief.copy.members')}
          placeholder={t('webBrief.copy.membersPlaceholder')}
          searchable
          value={userIds}
          onChange={setUserIds}
          data={members.filter((m) => m.id !== fromUserId).map((m) => ({ value: m.id, label: m.name }))}
        />
        {templates.length ? (
          <Select
            label={t('webBrief.copy.template')}
            description={t('webBrief.copy.templateHelp')}
            placeholder={t('webBrief.copy.templatePlaceholder')}
            clearable
            value={templateId}
            onChange={setTemplateId}
            data={templates.map((x) => ({ value: x.id, label: x.name }))}
          />
        ) : null}
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t('webBrief.cancel')}
          </Button>
          <Button loading={busy} disabled={!userIds.length && !templateId} onClick={() => void run()}>
            {t('webBrief.copy.run')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
