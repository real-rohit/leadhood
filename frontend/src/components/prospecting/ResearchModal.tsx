'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Group, Modal, NumberInput, SimpleGrid, Stack, TagsInput, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSparkles } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { errorMessage } from '@/components/email-marketing/types';
import { BASE, type ResearchBrief } from './shared';

const LIST_FIELDS = ['industries', 'companyTypes', 'cities', 'buyerTitles', 'keywords', 'exclude'] as const;

/**
 * Find companies with AI: the seller's goal → the AI's target profile (editable) → a research
 * list, saved as a draft or started (web searches from the org's AI credits).
 */
export function ResearchModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const [goal, setGoal] = useState('');
  const [brief, setBrief] = useState<ResearchBrief | null>(null);
  const [searches, setSearches] = useState(0);
  const [name, setName] = useState('');
  const [maxCompanies, setMaxCompanies] = useState(30);

  const reset = () => {
    setGoal('');
    setBrief(null);
    setName('');
    setMaxCompanies(30);
  };

  const draft = useMutation({
    mutationFn: () => api.post<{ brief: ResearchBrief; searches: number }>(`${BASE}/research/draft`, { goal }),
    onSuccess: (r) => {
      setBrief(r.brief);
      setSearches(r.searches);
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const create = useMutation({
    mutationFn: async (start: boolean) => {
      const l = await api.post<{ id: string }>(`${BASE}/research/lists`, { name: name.trim(), brief: { ...brief, goal }, maxCompanies });
      if (start) await api.post(`${BASE}/lists/${l.id}/start`);
      return l;
    },
    onSuccess: (l) => {
      qc.invalidateQueries({ queryKey: ['prospect-lists'] });
      onClose();
      reset();
      router.push(`/dashboard/prospecting/${l.id}`);
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const set = (k: keyof ResearchBrief, v: unknown) => setBrief((b) => (b ? { ...b, [k]: v } : b));
  const ready = !!brief && !!name.trim() && (brief.industries.length > 0 || brief.companyTypes.length > 0);

  return (
    <Modal opened={opened} onClose={onClose} title={t('webProspecting.research.title')} size="xl">
      <Stack gap="sm">
        <Textarea
          autosize
          minRows={3}
          label={t('webProspecting.research.goal')}
          description={t('webProspecting.research.goalHelp')}
          placeholder={t('webProspecting.research.goalPlaceholder')}
          value={goal}
          onChange={(e) => setGoal(e.currentTarget.value)}
        />
        <Group justify="flex-end">
          <Button variant="light" leftSection={<IconSparkles size={16} />} disabled={goal.trim().length < 10} loading={draft.isPending} onClick={() => draft.mutate()}>
            {brief ? t('webProspecting.research.redraft') : t('webProspecting.research.draft')}
          </Button>
        </Group>

        {brief && (
          <>
            <Text fw={600}>{t('webProspecting.research.profile')}</Text>
            <Text size="sm" c="dimmed">{t('webProspecting.research.profileHelp')}</Text>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput label={t('webProspecting.research.country')} value={brief.country} onChange={(e) => set('country', e.currentTarget.value)} />
              <TextInput label={t('webProspecting.research.companySize')} value={brief.companySize} onChange={(e) => set('companySize', e.currentTarget.value)} />
              {LIST_FIELDS.map((k) => (
                <TagsInput key={k} label={t(`webProspecting.research.${k}` as any)} value={brief[k]} onChange={(v) => set(k, v)} maxTags={15} clearable />
              ))}
            </SimpleGrid>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput label={t('webProspecting.form.name')} placeholder={t('webProspecting.research.namePlaceholder')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
              <NumberInput
                label={t('webProspecting.research.maxCompanies')}
                min={1}
                max={100}
                value={maxCompanies}
                onChange={(v) => setMaxCompanies(Math.min(100, Math.max(1, Number(v) || 30)))}
              />
            </SimpleGrid>
            <Text size="xs" c="dimmed">{t('webProspecting.research.cost', { n: searches })}</Text>
          </>
        )}

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button variant="light" disabled={!ready} loading={create.isPending} onClick={() => create.mutate(false)}>
            {t('webProspecting.form.saveDraft')}
          </Button>
          <Button disabled={!ready} loading={create.isPending} onClick={() => void askConfirm(t('webProspecting.research.startConfirm', { n: searches })).then((ok) => ok && create.mutate(true))}>
            {t('webProspecting.research.createStart')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
