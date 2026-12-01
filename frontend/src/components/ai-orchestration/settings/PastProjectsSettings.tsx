'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { KnowledgeSourcesService } from '@/services/knowledge-sources.service';
import { useForm } from '@mantine/form';
import { 
  Button, 
  Card, 
  Group, 
  Text, 
  Title, 
  Badge, 
  Modal, 
  Stack, 
  TextInput, 
  Textarea,
  Switch,
  ActionIcon,
  Skeleton
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash, IconBriefcase } from '@tabler/icons-react';
import { AiMagicBox } from './AiMagicBox';
import { useT } from '@/i18n/app';

export default function ProjectsPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);

  const { data: projects, isLoading } = useQuery({
    queryKey: ['case-studies'],
    queryFn: () => KnowledgeSourcesService.getCaseStudies(),
  });

  const form = useForm({
    initialValues: {
      title: '',
      summary: '',
      approved: true,
    },
  });

  const createMutation = useMutation({
    mutationFn: (values: typeof form.values) => KnowledgeSourcesService.createCaseStudy(values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['case-studies'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.pastProjects.added'), color: 'success' });
      setOpened(false);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('webAi.pastProjects.addFailed'), color: 'danger' });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => KnowledgeSourcesService.deleteCaseStudy(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['case-studies'] });
      notifications.show({ title: t('app.done'), message: t('webAi.pastProjects.deleted'), color: 'success' });
    }
  });

  return (
    <div>
      <Group justify="space-between" mb="lg">
        <div>
          <Title order={2} mb="xs">{t('webAi.pastProjects.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webAi.pastProjects.intro')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setOpened(true)} color="primary">
          {t('webAi.pastProjects.add')}
        </Button>
      </Group>

      {isLoading ? (
        <Stack>
          <Skeleton height={80} radius="md" />
          <Skeleton height={80} radius="md" />
        </Stack>
      ) : projects?.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">{t('webAi.pastProjects.empty')}</Text>
      ) : (
        <Stack gap="md">
          {projects?.map((project: any) => (
            <Card key={project.id} withBorder shadow="sm" radius="md">
              <Group justify="space-between" align="flex-start">
                <div style={{ flex: 1 }}>
                  <Group mb="xs">
                    <IconBriefcase size={20} color="var(--mantine-color-primary-5)" />
                    <Text fw={600} size="lg">{project.title}</Text>
                    <Badge color={project.approved ? 'success' : 'neutral'}>{project.approved ? t('webAi.battlecards.active') : t('webAi.battlecards.draft')}</Badge>
                  </Group>
                  <Text size="sm" mb="xs" style={{ whiteSpace: 'pre-wrap' }}>
                    {project.summary}
                  </Text>
                </div>
                <ActionIcon color="danger" variant="subtle" onClick={() => deleteMutation.mutate(project.id)}>
                  <IconTrash size={18} />
                </ActionIcon>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <Modal opened={opened} onClose={() => setOpened(false)} title={t('webAi.pastProjects.modalTitle')} size="lg" radius="lg">
        <AiMagicBox 
          type="project"
          placeholder={t('webAi.pastProjects.magicPlaceholder')}
          onGenerated={(data: any) => {
            form.setValues({
              title: data.title || form.values.title,
              summary: data.summary || form.values.summary,
            });
          }}
        />
        <form onSubmit={form.onSubmit((values) => createMutation.mutate(values))}>
          <Stack gap="md">
            <TextInput
              label={t('webAi.pastProjects.projectTitle')}
              placeholder={t('webAi.pastProjects.projectTitlePh')}
              {...form.getInputProps('title')}
              required
            />
            <Textarea
              label={t('webAi.pastProjects.summary')}
              description={t('webAi.pastProjects.summaryHint')}
              minRows={4}
              autosize
              {...form.getInputProps('summary')}
              required
            />
            <Switch
              label={t('webAi.battlecards.approved')}
              {...form.getInputProps('approved', { type: 'checkbox' })}
            />
            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => setOpened(false)}>{t('app.cancel')}</Button>
              <Button type="submit" color="primary" loading={createMutation.isPending}>{t('webAi.pastProjects.save')}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </div>
  );
}
