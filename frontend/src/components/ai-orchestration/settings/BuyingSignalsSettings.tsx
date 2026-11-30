'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { BusinessRulesService } from '@/services/business-rules.service';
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
  Switch,
  ActionIcon,
  Textarea,
  Skeleton,
  Table,
  TextInput,
  Slider,
  Alert
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash, IconInfoCircle, IconTrendingUp, IconRocket, IconFlame, IconBrain } from '@tabler/icons-react';
import { AiMagicBox } from './AiMagicBox';
import { useT } from '@/i18n/app';

export function IntentScoringRule() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [testText, setTestText] = useState('');
  const [testResult, setTestResult] = useState<{ intent: string; score: number; confidence: number } | null>(null);

  const { data: dbIntents, isLoading } = useQuery({
    queryKey: ['custom-intents'],
    queryFn: () => BusinessRulesService.getCustomIntents(),
  });

  const intents = dbIntents || [];

  const form = useForm({
    initialValues: {
      intentName: '',
      description: '',
      scoreWeight: 20,
      isActive: true,
    },
    validate: {
      intentName: (value) => (value.trim().length === 0 ? t('webAi.signals.nameRequired') : null),
      description: (value) => (value.trim().length === 0 ? t('webAi.signals.descRequired') : null),
    }
  });

  const createMutation = useMutation({
    mutationFn: (values: any) => BusinessRulesService.createCustomIntent(values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['custom-intents'] });
      notifications.show({ title: t('webAi.signals.success'), message: t('webAi.signals.added'), color: 'success' });
      setOpened(false);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('webAi.signals.error'), message: error.message || t('webAi.signals.addFailed'), color: 'danger' });
    }
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string, values: any }) => BusinessRulesService.updateCustomIntent(id, values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['custom-intents'] });
      notifications.show({ title: t('webAi.signals.success'), message: t('webAi.signals.updated'), color: 'success' });
      setOpened(false);
      setEditingId(null);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('webAi.signals.error'), message: error.message || t('webAi.signals.updateFailed'), color: 'danger' });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => BusinessRulesService.deleteCustomIntent(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['custom-intents'] });
      notifications.show({ title: t('webAi.signals.success'), message: t('webAi.signals.deleted'), color: 'success' });
    }
  });

  const seedMutation = useMutation({
    mutationFn: () => BusinessRulesService.seedCustomIntents(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['custom-intents'] });
      notifications.show({ title: t('webAi.signals.success'), message: t('webAi.signals.seeded'), color: 'success' });
    }
  });

  const testMutation = useMutation({
    mutationFn: (text: string) => BusinessRulesService.testCustomIntent(text),
    onSuccess: (data) => {
      setTestResult(data);
    }
  });

  const handleSubmit = (values: typeof form.values) => {
    const formattedValues = {
      ...values,
      intentName: values.intentName.toUpperCase().replace(/\s+/g, '_'),
    };
    if (editingId) {
      updateMutation.mutate({ id: editingId, values: formattedValues });
    } else {
      createMutation.mutate(formattedValues);
    }
  };

  const openEdit = (intent: any) => {
    setEditingId(intent.id);
    form.setValues({
      intentName: intent.intentName,
      description: intent.description,
      scoreWeight: intent.scoreWeight,
      isActive: intent.isActive,
    });
    setOpened(true);
  };

  return (
    <div>
      <Group justify="space-between" mb="lg">
        <div>
          <Title order={2} mb="xs">{t('webAi.signals.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webAi.signals.intro')}
          </Text>
        </div>
        <Group>
          <Button 
            variant="light" 
            leftSection={<IconRocket size={16} />} 
            onClick={() => seedMutation.mutate()}
            loading={seedMutation.isPending}
          >
            {t('webAi.signals.seed')}
          </Button>
          <Button leftSection={<IconPlus size={16} />} onClick={() => {
            setEditingId(null);
            form.reset();
            setOpened(true);
          }}>
            {t('webAi.signals.addIntent')}
          </Button>
        </Group>
      </Group>

      <Alert variant="light" color="primary" title={t('webAi.signals.smartTitle')} icon={<IconBrain />} mb="xl">
        {t('webAi.signals.smartBody')}
      </Alert>

      <Card withBorder shadow="sm" radius="md" mb="xl">
        <Title order={4} mb="md">{t('webAi.signals.testTitle')}</Title>
        <Group align="flex-start">
          <Textarea
            placeholder={t('webAi.signals.testPlaceholder')}
            value={testText}
            onChange={(e) => setTestText(e.currentTarget.value)}
            style={{ flex: 1 }}
            minRows={3}
          />
          <Button 
            onClick={() => testMutation.mutate(testText)} 
            loading={testMutation.isPending}
            disabled={!testText.trim()}
            leftSection={<IconBrain size={16} />}
          >
            {t('webAi.signals.analyze')}
          </Button>
        </Group>

        {testResult && (
          <Card withBorder mt="md" radius="sm">
            <Group justify="space-between" align="flex-start">
              <Stack gap="xs">
                <Group>
                  <IconFlame color="var(--mantine-color-warning-6)" />
                  <Text fw={700}>{t('webAi.signals.detected', { intent: testResult.intent })}</Text>
                </Group>
                <Text size="sm" c="dimmed">
                  {t('webAi.signals.confidence', { n: Math.round(testResult.confidence * 100) })}
                </Text>
                <Text size="sm" c="dimmed">
                  {t('webAi.signals.scoreApplied', { n: testResult.score })}
                </Text>
              </Stack>
              {testResult.score >= 25 && <Badge color="warning" variant="filled">{t('webAi.signals.highIntent')}</Badge>}
            </Group>
          </Card>
        )}
      </Card>

      <Card withBorder shadow="sm" radius="md">
        <Title order={4} mb="md">{t('webAi.signals.activeTitle')}</Title>
        
        {isLoading ? (
          <Stack>
            <Skeleton height={40} />
            <Skeleton height={40} />
            <Skeleton height={40} />
          </Stack>
        ) : !intents || intents.length === 0 ? (
          <Text c="dimmed" ta="center" py="xl">{t('webAi.signals.empty')}</Text>
        ) : (
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webAi.signals.signalName')}</Table.Th>
                <Table.Th>{t('webAi.signals.looksFor')}</Table.Th>
                <Table.Th>{t('webAi.signals.scoreBoost')}</Table.Th>
                <Table.Th>{t('app.status')}</Table.Th>
                <Table.Th>{t('webAi.signals.actions')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {intents.map((intent: any) => (
                <Table.Tr key={intent.id}>
                  <Table.Td fw={500}><Badge variant="outline" color="primary">{intent.intentName}</Badge></Table.Td>
                  <Table.Td>
                    <Text size="sm" lineClamp={2}>{intent.description}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge color="info" variant="light">+{intent.scoreWeight}</Badge>
                  </Table.Td>
                  <Table.Td>
                    <Switch 
                      checked={intent.isActive} 
                      onChange={(e) => updateMutation.mutate({ id: intent.id, values: { isActive: e.currentTarget.checked } })}
                      color="success"
                      size="sm"
                    />
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs">
                      <Button variant="subtle" size="xs" onClick={() => openEdit(intent)}>{t('app.edit')}</Button>
                      <ActionIcon color="danger" variant="subtle" onClick={() => deleteMutation.mutate(intent.id)}>
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>

      <Modal opened={opened} onClose={() => setOpened(false)} title={editingId ? t('webAi.signals.editSignal') : t('webAi.signals.addSignalTitle')} radius="md" size="lg">
        <AiMagicBox 
          type="intent"
          placeholder={t('webAi.signals.magicPlaceholder')}
          onGenerated={(data: any) => {
            form.setValues({
              intentName: data.intentName || form.values.intentName,
              description: data.description || form.values.description,
              scoreWeight: data.scoreWeight || form.values.scoreWeight,
            });
          }}
        />
        <form onSubmit={form.onSubmit(handleSubmit)}>
          <Stack gap="md">
            <TextInput
              label={t('webAi.signals.signalName')}
              description={t('webAi.signals.nameDesc')}
              placeholder="FACTORY_VISIT"
              {...form.getInputProps('intentName')}
              required
            />
            
            <Textarea
              label={t('webAi.signals.lookForLabel')}
              description={t('webAi.signals.lookForDesc')}
              placeholder={t('webAi.signals.lookForPlaceholder')}
              minRows={3}
              {...form.getInputProps('description')}
              required
            />

            <div>
              <Text size="sm" fw={500} mb="xs">{t('webAi.signals.scoreWeight', { n: form.values.scoreWeight })}</Text>
              <Slider
                min={5}
                max={50}
                step={5}
                {...form.getInputProps('scoreWeight')}
                marks={[
                  { value: 10, label: '10' },
                  { value: 25, label: '25' },
                  { value: 50, label: '50' },
                ]}
                pb="xl"
              />
            </div>

            <Switch
              label={t('webAi.signals.active')}
              {...form.getInputProps('isActive', { type: 'checkbox' })}
            />

            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => setOpened(false)}>{t('app.cancel')}</Button>
              <Button type="submit" loading={createMutation.isPending || updateMutation.isPending}>
                {editingId ? t('webAi.signals.saveChanges') : t('webAi.signals.addSignal')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </div>
  );
}

export default function IntentScoringPage() {
  return <IntentScoringRule />;
}
