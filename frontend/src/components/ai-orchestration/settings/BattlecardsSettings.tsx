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
  Switch,
  ActionIcon,
  Skeleton,
  TagsInput,
  Alert
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash, IconSword, IconInfoCircle, IconPencil } from '@tabler/icons-react';
import { AiMagicBox } from './AiMagicBox';
import { useT } from '@/i18n/app';

export default function BattlecardsPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);

  const { data: battlecards, isLoading } = useQuery({
    queryKey: ['battlecards'],
    queryFn: () => KnowledgeSourcesService.getBattlecards(),
  });

  const form = useForm({
    initialValues: {
      competitorName: '',
      strengths: [] as string[],
      differentiators: [] as string[],
      approved: true,
    },
  });

  const createMutation = useMutation({
    mutationFn: (values: typeof form.values) => KnowledgeSourcesService.createBattlecard(values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['battlecards'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.battlecards.added'), color: 'success' });
      setOpened(false);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('webAi.battlecards.addFailed'), color: 'danger' });
    }
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string; values: typeof form.values }) =>
      KnowledgeSourcesService.updateBattlecard(id, values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['battlecards'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.battlecards.updated'), color: 'success' });
      setOpened(false);
      setEditingCardId(null);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('webAi.battlecards.updateFailed'), color: 'danger' });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => KnowledgeSourcesService.deleteBattlecard(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['battlecards'] });
      notifications.show({ title: t('app.done'), message: t('webAi.battlecards.deleted'), color: 'success' });
    }
  });

  const handleEdit = (card: any) => {
    setEditingCardId(card.id);
    form.setValues({
      competitorName: card.competitorName,
      strengths: card.strengths || [],
      differentiators: card.differentiators || [],
      approved: card.approved ?? true,
    });
    setOpened(true);
  };

  return (
    <div>
      <Group justify="space-between" mb="lg">
        <div>
          <Title order={2} mb="xs">{t('webAi.battlecards.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webAi.battlecards.intro')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => {
          setEditingCardId(null);
          form.reset();
          setOpened(true);
        }} color="primary">
          {t('webAi.battlecards.add')}
        </Button>
      </Group>

      <Alert variant="light" color="info" title={t('webAi.battlecards.howTitle')} icon={<IconInfoCircle />} mb="xl">
        {t('webAi.battlecards.howBody')}
      </Alert>

      {isLoading ? (
        <Stack>
          <Skeleton height={80} radius="md" />
          <Skeleton height={80} radius="md" />
        </Stack>
      ) : battlecards?.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">{t('webAi.battlecards.empty')}</Text>
      ) : (
        <Stack gap="md">
          {battlecards?.map((card: any) => (
            <Card key={card.id} withBorder shadow="sm" radius="md">
              <Group justify="space-between" align="flex-start">
                <div style={{ flex: 1 }}>
                  <Group mb="xs">
                    <IconSword size={20} color="var(--mantine-color-primary-5)" />
                    <Text fw={600} size="lg">{card.competitorName}</Text>
                    <Badge color={card.approved ? 'success' : 'neutral'}>{card.approved ? t('webAi.battlecards.active') : t('webAi.battlecards.draft')}</Badge>
                  </Group>
                  <Group gap="xl" mt="md" align="flex-start">
                    <div style={{ flex: 1 }}>
                      <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>{t('webAi.battlecards.concernHead')}</Text>
                      <Stack gap="xs">
                        {card.strengths?.map((s: string, i: number) => (
                          <Badge key={i} color="warning" variant="light" style={{ whiteSpace: 'normal', height: 'auto', padding: '4px 8px', textAlign: 'left', textTransform: 'none' }}>
                            {s}
                          </Badge>
                        ))}
                      </Stack>
                    </div>
                    <div style={{ flex: 1 }}>
                      <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>{t('webAi.battlecards.answerHead')}</Text>
                      <Stack gap="xs">
                        {card.differentiators?.map((d: string, i: number) => (
                          <Badge key={i} color="success" variant="light" style={{ whiteSpace: 'normal', height: 'auto', padding: '4px 8px', textAlign: 'left', textTransform: 'none' }}>
                            {d}
                          </Badge>
                        ))}
                      </Stack>
                    </div>
                  </Group>
                </div>
                <Group gap="xs">
                  <ActionIcon color="info" variant="subtle" onClick={() => handleEdit(card)}>
                    <IconPencil size={18} />
                  </ActionIcon>
                  <ActionIcon color="danger" variant="subtle" onClick={() => deleteMutation.mutate(card.id)}>
                    <IconTrash size={18} />
                  </ActionIcon>
                </Group>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <Modal opened={opened} onClose={() => {
        setOpened(false);
        setEditingCardId(null);
        form.reset();
      }} title={editingCardId ? t('webAi.battlecards.editTitle') : t('webAi.battlecards.addTitle')} size="lg" radius="lg">
        <AiMagicBox 
          type="faq"
          placeholder={t('webAi.battlecards.magicPlaceholder')}
          onGenerated={(data: any) => {
            form.setValues({
              competitorName: data.competitorName || form.values.competitorName,
              strengths: data.strengths || form.values.strengths,
              differentiators: data.differentiators || form.values.differentiators,
            });
          }}
        />
        <form onSubmit={form.onSubmit((values) => {
          if (editingCardId) {
            updateMutation.mutate({ id: editingCardId, values });
          } else {
            createMutation.mutate(values);
          }
        })}>
          <Stack gap="md">
            <TextInput
              label={t('webAi.battlecards.topic')}
              description={t('webAi.battlecards.topicHint')}
              placeholder={t('webAi.battlecards.topicPh')}
              {...form.getInputProps('competitorName')}
              required
            />
            <TagsInput
              label={t('webAi.battlecards.concerns')}
              description={t('webAi.battlecards.concernsHint')}
              placeholder={t('webAi.battlecards.concernsPh')}
              {...form.getInputProps('strengths')}
            />
            <TagsInput
              label={t('webAi.battlecards.answers')}
              description={t('webAi.battlecards.answersHint')}
              placeholder={t('webAi.battlecards.answersPh')}
              {...form.getInputProps('differentiators')}
            />
            <Switch
              label={t('webAi.battlecards.approved')}
              {...form.getInputProps('approved', { type: 'checkbox' })}
            />
            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => {
                setOpened(false);
                setEditingCardId(null);
                form.reset();
              }}>{t('app.cancel')}</Button>
              <Button type="submit" color="primary" loading={createMutation.isPending || updateMutation.isPending}>
                {editingCardId ? t('webAi.battlecards.update') : t('webAi.battlecards.save')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </div>
  );
}
