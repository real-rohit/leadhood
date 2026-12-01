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
import { IconPlus, IconTrash, IconStar } from '@tabler/icons-react';
import { AiMagicBox } from './AiMagicBox';
import { useT } from '@/i18n/app';

export default function ReviewsPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);

  const { data: reviews, isLoading } = useQuery({
    queryKey: ['testimonials'],
    queryFn: () => KnowledgeSourcesService.getTestimonials(),
  });

  const form = useForm({
    initialValues: {
      title: '',
      content: '',
      approved: true,
    },
  });

  const createMutation = useMutation({
    mutationFn: (values: typeof form.values) => KnowledgeSourcesService.createTestimonial(values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['testimonials'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.reviews.added'), color: 'success' });
      setOpened(false);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('webAi.reviews.addFailed'), color: 'danger' });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => KnowledgeSourcesService.deleteTestimonial(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['testimonials'] });
      notifications.show({ title: t('app.done'), message: t('webAi.reviews.deleted'), color: 'success' });
    }
  });

  return (
    <div>
      <Group justify="space-between" mb="lg">
        <div>
          <Title order={2} mb="xs">{t('webAi.reviews.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webAi.reviews.intro')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setOpened(true)} color="primary">
          {t('webAi.reviews.add')}
        </Button>
      </Group>

      {isLoading ? (
        <Stack>
          <Skeleton height={80} radius="md" />
          <Skeleton height={80} radius="md" />
        </Stack>
      ) : reviews?.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">{t('webAi.reviews.empty')}</Text>
      ) : (
        <Stack gap="md">
          {reviews?.map((review: any) => (
            <Card key={review.id} withBorder shadow="sm" radius="md">
              <Group justify="space-between" align="flex-start">
                <div style={{ flex: 1 }}>
                  <Group mb="xs">
                    <IconStar size={20} color="var(--mantine-color-caution-5)" fill="var(--mantine-color-caution-5)" />
                    <Text fw={600} size="lg">{review.title}</Text>
                    <Badge color={review.approved ? 'success' : 'neutral'}>{review.approved ? t('webAi.battlecards.active') : t('webAi.battlecards.draft')}</Badge>
                  </Group>
                  <Text size="sm" mb="xs" style={{ whiteSpace: 'pre-wrap' }}>
                    "{review.content}"
                  </Text>
                </div>
                <ActionIcon color="danger" variant="subtle" onClick={() => deleteMutation.mutate(review.id)}>
                  <IconTrash size={18} />
                </ActionIcon>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <Modal opened={opened} onClose={() => setOpened(false)} title={t('webAi.reviews.modalTitle')} size="lg" radius="lg">
        <AiMagicBox 
          type="review"
          placeholder={t('webAi.reviews.magicPlaceholder')}
          onGenerated={(data: any) => {
            form.setValues({
              title: data.title || form.values.title,
              content: data.content || form.values.content,
            });
          }}
        />
        <form onSubmit={form.onSubmit((values) => createMutation.mutate(values))}>
          <Stack gap="md">
            <TextInput
              label={t('webAi.reviews.reviewTitle')}
              placeholder={t('webAi.reviews.reviewTitlePh')}
              {...form.getInputProps('title')}
              required
            />
            <Textarea
              label={t('webAi.reviews.content')}
              minRows={4}
              autosize
              placeholder={t('webAi.reviews.contentPh')}
              {...form.getInputProps('content')}
              required
            />
            <Switch
              label={t('webAi.battlecards.approved')}
              {...form.getInputProps('approved', { type: 'checkbox' })}
            />
            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => setOpened(false)}>{t('app.cancel')}</Button>
              <Button type="submit" color="primary" loading={createMutation.isPending}>{t('webAi.reviews.save')}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </div>
  );
}
