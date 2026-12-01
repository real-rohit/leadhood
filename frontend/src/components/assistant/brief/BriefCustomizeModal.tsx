'use client';

import { Alert, Button, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n/app';
import { AssistantService, ASSISTANT_KEYS, type BriefPatch, type BriefSection } from '@/services/assistant.service';
import { BriefSectionList } from './BriefSectionList';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * "Customize" on your own Morning Edition: reorder and hide the built-in sections. Sections your
 * manager added (and ones they switched off) are locked. `onSaved` lets the page rebuild today's
 * edition with the new order.
 */
export function BriefCustomizeModal({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const key = ASSISTANT_KEYS.brief('me');
  const { data, isLoading, error } = useQuery({ queryKey: key, queryFn: () => AssistantService.getBrief('me') });
  const [sections, setSections] = useState<BriefSection[] | null>(null);
  useEffect(() => {
    if (data) setSections(data.brief.sections);
  }, [data]);

  const finish = (view: Awaited<ReturnType<typeof AssistantService.updateBrief>>) => {
    queryClient.setQueryData(key, view);
    notifications.show({ message: t('webBrief.customize.saved'), color: 'success' });
    onSaved?.();
    onClose();
  };
  const fail = (err: unknown) => notifications.show({ title: t('app.notSaved'), message: errText(err), color: 'danger' });
  const save = useMutation({
    mutationFn: () => {
      const rows = sections ?? [];
      // With the whole setup in their hands (owner, admin) the order is saved as the setup's own;
      // a member sends only the rows that are theirs to move.
      const body: BriefPatch =
        data?.access === 'full'
          ? {
              sections: rows.map((s) => ({ id: s.id, on: s.on, ...(s.size ? { size: s.size } : {}) })),
              listReplace: ['sections'],
              // A first save must not change the days the brief is written on.
              days: data.brief.days,
            }
          : { sections: rows.filter((s) => !s.locked).map((s) => ({ id: s.id, on: s.on })) };
      return AssistantService.updateBrief('me', body);
    },
    onSuccess: finish,
    onError: fail,
  });
  const reset = useMutation({ mutationFn: () => AssistantService.updateBrief('me', { reset: true }), onSuccess: finish, onError: fail });
  const dirty = !!data && !!sections && JSON.stringify(sections) !== JSON.stringify(data.brief.sections);

  return (
    <Modal opened onClose={onClose} title={t('webBrief.customize.title')} centered>
      {isLoading ? (
        <Group justify="center" py="lg">
          <Loader size="sm" />
        </Group>
      ) : error || !data || !sections ? (
        <Alert variant="light" color="danger">
          {error ? errText(error) : t('webBrief.loadFailed')}
        </Alert>
      ) : (
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            {data.access === 'view' ? t('webBrief.readOnly') : t('webBrief.customize.help')}
          </Text>
          <BriefSectionList sections={sections} disabled={data.access === 'view'} onChange={setSections} />
          {data.access !== 'view' ? (
            <Group justify="space-between" gap="xs" wrap="wrap">
              {data.access === 'own' ? (
                <Button variant="subtle" size="xs" loading={reset.isPending} disabled={save.isPending} onClick={() => reset.mutate()}>
                  {t('webBrief.customize.reset')}
                </Button>
              ) : (
                <span />
              )}
              <Group gap="xs">
                <Button variant="default" onClick={onClose}>
                  {t('webBrief.cancel')}
                </Button>
                <Button loading={save.isPending} disabled={!dirty || reset.isPending} onClick={() => save.mutate()}>
                  {t('webBrief.customize.save')}
                </Button>
              </Group>
            </Group>
          ) : null}
        </Stack>
      )}
    </Modal>
  );
}

/** Can the viewer change their own brief (owner / admin always; a member once their manager allows it)? */
export function useCanCustomizeBrief(): boolean {
  const { data } = useQuery({
    queryKey: ASSISTANT_KEYS.brief('me'),
    queryFn: () => AssistantService.getBrief('me'),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return !!data && data.access !== 'view';
}
