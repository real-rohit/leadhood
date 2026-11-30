'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Button, Group, Popover, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPencil } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { errorMessage } from '@/components/email-marketing/types';
import { BASE, type Person } from './shared';

/** One contact's opening line ({{opener}} in a cold email): shown under the name, edited in place. */
export function OpenerEditor({ person, listId }: { person: Person; listId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [text, setText] = useState(person.opener || '');
  const save = useMutation({
    mutationFn: (opener: string) => api.patch(`${BASE}/people/${person.id}/opener`, { opener }),
    onSuccess: () => {
      setOpened(false);
      qc.invalidateQueries({ queryKey: ['prospect-people', listId] });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  return (
    <Group gap={4} wrap="nowrap" align="flex-start" maw={360}>
      {person.opener ? (
        <Text size="xs" fs="italic" lineClamp={2} title={person.opener}>
          {person.opener}
        </Text>
      ) : (
        <Text size="xs" c="dimmed">
          {t('webProspecting.opener.none')}
        </Text>
      )}
      <Popover
        opened={opened}
        onChange={setOpened}
        width={340}
        position="bottom-start"
        withinPortal
        trapFocus
      >
        <Popover.Target>
          <ActionIcon
            variant="subtle"
            size="xs"
            aria-label={t('webProspecting.opener.edit')}
            onClick={() => {
              setText(person.opener || '');
              setOpened((o) => !o);
            }}
          >
            <IconPencil size={12} />
          </ActionIcon>
        </Popover.Target>
        <Popover.Dropdown>
          <Stack gap="xs">
            <Textarea
              label={t('webProspecting.opener.label')}
              description={t('webProspecting.opener.help')}
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
              autosize
              minRows={2}
              maxRows={5}
              maxLength={300}
            />
            <Group justify="flex-end" gap="xs">
              <Button size="xs" variant="subtle" onClick={() => setOpened(false)}>
                {t('app.cancel')}
              </Button>
              <Button size="xs" loading={save.isPending} onClick={() => save.mutate(text)}>
                {t('app.save')}
              </Button>
            </Group>
          </Stack>
        </Popover.Dropdown>
      </Popover>
    </Group>
  );
}
