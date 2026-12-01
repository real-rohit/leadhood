'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  FileButton,
  Group,
  Loader,
  Menu,
  Modal,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Textarea,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconBook2,
  IconCopy,
  IconDots,
  IconFileUpload,
  IconPencil,
  IconPlus,
  IconSparkles,
  IconTrash,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  STUDIO_SKILLS_KEY,
  emptySkillDraft,
  studioLibraryService,
  type StudioSkill,
  type StudioSkillDraft,
} from '@/services/video-studio-library.service';
import { cssVar } from '@/theme/tokens.generated';
import { SkillEditor } from './SkillEditor';

type Editing = { draft: StudioSkillDraft; skill: StudioSkill | null; notes: string[] } | null;

/** One skill as a card: name, what it makes, its parts, and Copy (starters) or Edit / Delete. */
function SkillCard({
  skill,
  onEdit,
  onCopy,
  onDelete,
  copying,
}: {
  skill: StudioSkill;
  onEdit: () => void;
  onCopy: () => void;
  onDelete: () => void;
  copying: boolean;
}) {
  const { t } = useT();
  const parts = [
    skill.outputSteps.length && t('webStudioSkills.skills.partSteps', { n: skill.outputSteps.length }),
    skill.promptTemplates.length && t('webStudioSkills.skills.partTemplates', { n: skill.promptTemplates.length }),
    skill.brandRules.length && t('webStudioSkills.skills.partRules', { n: skill.brandRules.length }),
    skill.assets.length && t('webStudioSkills.skills.partImages', { n: skill.assets.length }),
  ].filter(Boolean) as string[];
  return (
    <Paper withBorder radius="md" p="md" h="100%">
      <Stack gap="sm" h="100%" justify="space-between">
        <Stack gap={6}>
          <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
            <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
              <ThemeIcon variant="light" radius="md" size={36} color={skill.starter ? 'accent' : 'primary'}>
                <IconBook2 size={20} />
              </ThemeIcon>
              <Box style={{ minWidth: 0 }}>
                <Text fw={600} size="sm" lineClamp={2}>{skill.name}</Text>
                {skill.starter && <Badge size="xs" variant="light" color="accent">{t('webStudioSkills.skills.starterBadge')}</Badge>}
              </Box>
            </Group>
            {!skill.starter && (
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <ActionIcon variant="subtle" color="neutral" aria-label={t('webStudioSkills.skills.more', { name: skill.name })}>
                    <IconDots size={16} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item leftSection={<IconPencil size={14} />} onClick={onEdit}>{t('webStudioSkills.skills.edit')}</Menu.Item>
                  <Menu.Item color="danger" leftSection={<IconTrash size={14} />} onClick={onDelete}>{t('webStudioSkills.skills.delete')}</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
          {skill.description && <Text size="sm" c="dimmed" lineClamp={3}>{skill.description}</Text>}
          {parts.length > 0 && <Text size="xs" c="dimmed">{parts.join(' · ')}</Text>}
        </Stack>
        {skill.starter ? (
          <Button variant="light" size="xs" leftSection={<IconCopy size={14} />} loading={copying} onClick={onCopy}>
            {t('webStudioSkills.skills.copy')}
          </Button>
        ) : (
          <Button variant="default" size="xs" leftSection={<IconPencil size={14} />} onClick={onEdit}>
            {t('webStudioSkills.skills.edit')}
          </Button>
        )}
      </Stack>
    </Paper>
  );
}

/**
 * Studio → Skills: the org's skills and the starters. Add one by importing a zip / SKILL.md
 * (parsed, then reviewed in SkillEditor before anything is saved), by writing it in a form, or by
 * describing it to the AI.
 */
export function SkillsPanel() {
  const { t } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Editing>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiText, setAiText] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: STUDIO_SKILLS_KEY,
    queryFn: () => studioLibraryService.listSkills(),
    retry: false,
  });
  const skills = data?.skills ?? [];
  const own = skills.filter((s) => !s.starter);
  const starters = skills.filter((s) => s.starter);
  const limit = data?.limits.maxSkills ?? 0;
  const full = !!data && own.length >= limit;
  const refresh = () => qc.invalidateQueries({ queryKey: STUDIO_SKILLS_KEY });

  const parse = useMutation({
    mutationFn: (file: File) => studioLibraryService.parseSkill(file),
    onSuccess: (r) => setEditing({ draft: r.draft, skill: null, notes: r.notes }),
    onError: (e: Error) => notifications.show({ color: 'danger', title: t('webStudioSkills.skills.importFailed'), message: e.message }),
  });
  const draftAi = useMutation({
    mutationFn: () => studioLibraryService.draftSkillWithAi(aiText.trim()),
    onSuccess: (r) => {
      setAiOpen(false);
      setEditing({ draft: r.draft, skill: null, notes: r.notes });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const copy = useMutation({
    mutationFn: (s: StudioSkill) => studioLibraryService.copySkill(s.id),
    onSuccess: (s) => {
      void refresh();
      notifications.show({ color: 'success', message: t('webStudioSkills.skills.copied', { name: s.name }) });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const remove = useMutation({
    mutationFn: (s: StudioSkill) => studioLibraryService.deleteSkill(s.id),
    onSuccess: () => void refresh(),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const zipMb = data?.limits.maxSkillZipMb ?? 0;
  const pickFile = (file: File | null) => {
    if (!file) return;
    if (zipMb && file.size > zipMb * 1024 * 1024) {
      notifications.show({ color: 'danger', message: t('webStudioSkills.skills.tooBig', { mb: zipMb }) });
      return;
    }
    parse.mutate(file);
  };

  const card = (s: StudioSkill) => (
    <SkillCard
      key={s.id}
      skill={s}
      copying={copy.isPending && copy.variables?.id === s.id}
      onCopy={() => copy.mutate(s)}
      onEdit={() => setEditing({ draft: s, skill: s, notes: [] })}
      onDelete={() => {
        void askConfirm(t('webStudioSkills.skills.deleteConfirm', { name: s.name }), { danger: true }).then((ok) => ok && remove.mutate(s));
      }}
    />
  );

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <Box maw={620}>
          <Title order={4}>{t('webStudioSkills.skills.title')}</Title>
          <Text size="sm" c="dimmed">{t('webStudioSkills.skills.subtitle')}</Text>
        </Box>
        <Group gap="xs" wrap="wrap">
          <FileButton onChange={pickFile} accept=".zip,.md,.markdown,.txt,application/zip,text/markdown,text/plain">
            {(props) => (
              <Button {...props} leftSection={<IconFileUpload size={16} />} loading={parse.isPending} disabled={full}>
                {t('webStudioSkills.skills.import')}
              </Button>
            )}
          </FileButton>
          <Button variant="default" leftSection={<IconSparkles size={16} />} disabled={full} onClick={() => setAiOpen(true)}>
            {t('webStudioSkills.skills.aiDraft')}
          </Button>
          <Button
            variant="default"
            leftSection={<IconPlus size={16} />}
            disabled={full}
            onClick={() => setEditing({ draft: emptySkillDraft(), skill: null, notes: [] })}
          >
            {t('webStudioSkills.skills.write')}
          </Button>
        </Group>
      </Group>

      {data && (
        <Text size="xs" c={full ? 'danger' : 'dimmed'}>
          {full ? t('webStudioSkills.skills.full', { max: limit }) : t('webStudioSkills.skills.count', { n: own.length, max: limit })}
        </Text>
      )}

      {isError ? (
        <Alert color="danger" title={t('webStudio.error.loadTitle')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{(error as Error)?.message}</Text>
            <Button size="xs" variant="light" onClick={() => refetch()}>{t('webStudio.action.retry')}</Button>
          </Stack>
        </Alert>
      ) : isLoading ? (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          {[0, 1, 2].map((i) => <Skeleton key={i} h={150} radius="md" />)}
        </SimpleGrid>
      ) : (
        <>
          <Stack gap="xs">
            <Text size="sm" fw={600}>{t('webStudioSkills.skills.mine')}</Text>
            {own.length ? (
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">{own.map(card)}</SimpleGrid>
            ) : (
              <Paper withBorder radius="md" p="lg" bg={cssVar.bg.subtle} style={{ borderStyle: 'dashed' }}>
                <Stack gap={4} align="center" ta="center">
                  <IconBook2 size={28} color={cssVar.text.muted} />
                  <Text fw={600} size="sm">{t('webStudioSkills.skills.emptyTitle')}</Text>
                  <Text size="sm" c="dimmed" maw={460}>{t('webStudioSkills.skills.emptyBody')}</Text>
                </Stack>
              </Paper>
            )}
          </Stack>
          {starters.length > 0 && (
            <Stack gap="xs">
              <Text size="sm" fw={600}>{t('webStudioSkills.skills.starters')}</Text>
              <Text size="xs" c="dimmed">{t('webStudioSkills.skills.startersHelp')}</Text>
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">{starters.map(card)}</SimpleGrid>
            </Stack>
          )}
        </>
      )}

      <Modal opened={aiOpen} onClose={() => !draftAi.isPending && setAiOpen(false)} title={<Text fw={700}>{t('webStudioSkills.skills.aiTitle')}</Text>} size="lg">
        <Stack gap="md">
          <Text size="sm" c="dimmed">{t('webStudioSkills.skills.aiIntro')}</Text>
          <Textarea
            aria-label={t('webStudioSkills.skills.aiTitle')}
            placeholder={t('webStudioSkills.skills.aiPlaceholder')}
            autosize
            minRows={4}
            maxRows={10}
            maxLength={2000}
            value={aiText}
            onChange={(e) => setAiText(e.currentTarget.value)}
            data-autofocus
          />
          <Group justify="flex-end" gap="sm">
            {draftAi.isPending && (
              <Group gap={6} role="status">
                <Loader size="xs" />
                <Text size="sm" c="dimmed">{t('webStudioSkills.skills.aiWorking')}</Text>
              </Group>
            )}
            <Button variant="default" onClick={() => setAiOpen(false)} disabled={draftAi.isPending}>{t('webStudio.action.cancel')}</Button>
            <Button leftSection={<IconSparkles size={16} />} loading={draftAi.isPending} disabled={aiText.trim().length < 10} onClick={() => draftAi.mutate()}>
              {t('webStudioSkills.skills.aiSubmit')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <SkillEditor
        opened={!!editing}
        onClose={() => setEditing(null)}
        initial={editing?.draft ?? null}
        skill={editing?.skill}
        notes={editing?.notes}
        onSaved={() => {
          setEditing(null);
          void refresh();
        }}
      />
    </Stack>
  );
}
