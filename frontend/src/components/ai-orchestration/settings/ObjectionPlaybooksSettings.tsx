'use client';

import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { BusinessRulesService } from '@/services/business-rules.service';
import { useForm } from '@mantine/form';
import { 
  Button, 
  Group, 
  Text, 
  Title, 
  Badge, 
  Modal, 
  Stack, 
  TextInput, 
  Switch,
  Textarea,
  Skeleton,
  Accordion,
  ActionIcon,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash, IconPencil } from '@tabler/icons-react';
import { AiMagicBox } from './AiMagicBox';
import { useT } from '@/i18n/app';

const DEFAULT_PLAYBOOKS: Record<string, any> = {
  PRICE: {
    objectionType: 'PRICE',
    responseFramework: 'Acknowledge -> Isolate -> Reframe (Value/ROI) -> Tie-down',
    goal: 'Shift focus from cost to ROI and isolate if price is the ONLY objection.',
    instructions: 'Acknowledge budget concerns empathetically. Ask if there are any other concerns besides price. Reframe the cost in terms of time/money saved or revenue generated.',
    isCustom: false,
    isActive: true,
  },
  TRUST: {
    objectionType: 'TRUST',
    responseFramework: 'Empathize -> Provide Social Proof -> Offer Reassurance -> Pivot',
    goal: 'Build credibility through social proof and de-risk the decision.',
    instructions: 'Validate their caution. Mention you work with many similar companies (use industry data if available). Offer to share a case study or testimonials.',
    isCustom: false,
    isActive: true,
  },
  TIMING: {
    objectionType: 'TIMING',
    responseFramework: 'Agree -> Explore the "Why" -> Highlight Cost of Inaction (COI) -> Propose micro-commitment',
    goal: 'Create urgency by highlighting the cost of delaying the decision.',
    instructions: 'Agree that timing is important. Ask what happens if they wait. Focus purely on Cost of Inaction (COI). Do NOT offer discounts or make promises to create false urgency. Re-establish value, propose a timeline to regroup.',
    isCustom: false,
    isActive: true,
  },
  COMPETITOR: {
    objectionType: 'COMPETITOR',
    responseFramework: 'Validate -> Differentiate (USP) -> Trap setting -> Feature match',
    goal: 'Position against the competitor by highlighting unique strengths (e.g., WhatsApp-first) without bashing them.',
    instructions: "Praise the competitor for what they do well. Highlight your unique value proposition (e.g. speed, native WhatsApp). Ask what they are hoping to achieve that the competitor isn't delivering.",
    isCustom: false,
    isActive: true,
  },
  FEATURE: {
    objectionType: 'FEATURE',
    responseFramework: 'Clarify need -> Map to existing feature OR present workaround -> Confirm satisfaction',
    goal: 'Ensure they understand how your solution solves their core problem, even if the exact feature looks different.',
    instructions: 'If we have the feature, explain how easy it is to use. If not, suggest a workaround (like webhooks/Zapier) or ask if it is a deal-breaker. Focus on the outcome they want, not just the feature.',
    isCustom: false,
    isActive: true,
  },
  AUTHORITY: {
    objectionType: 'AUTHORITY',
    responseFramework: 'Empower the champion -> Arm them with materials -> Offer multi-threading',
    goal: 'Equip the prospect to sell internally, or get the actual decision maker on a call.',
    instructions: 'Acknowledge the need for approval. Offer to send a 1-page ROI summary. Ask if it would be helpful to jump on a quick 10-minute call with their boss/partner to answer questions directly.',
    isCustom: false,
    isActive: true,
  },
};

export function ObjectionPlaybooksRule() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [editingType, setEditingType] = useState<string | null>(null);
  const { data: dbPlaybooks, isLoading } = useQuery({
    queryKey: ['objection-playbooks'],
    queryFn: () => BusinessRulesService.getObjectionPlaybooks().then((res: any) => res.data || res),
  });

  const mergedPlaybooks = useMemo(() => {
    const filtered = (dbPlaybooks as any[]) || [];

    if (!filtered || filtered.length === 0) {
      return Object.values(DEFAULT_PLAYBOOKS);
    }

    const dbMap = new Map(filtered.map((p: any) => [p.objectionType, p]));
    const allTypes = new Set([...Object.keys(DEFAULT_PLAYBOOKS), ...dbMap.keys()]);

    const result = Array.from(allTypes).map((type) => {
      if (dbMap.has(type)) {
        return dbMap.get(type);
      }
      return DEFAULT_PLAYBOOKS[type];
    });
    return result;
  }, [dbPlaybooks]);

  const form = useForm({
    initialValues: {
      objectionType: '',
      responseFramework: '',
      goal: '',
      instructions: '',
      isActive: true,
    },
    validate: {
      objectionType: (value) => value.trim().length > 0 ? null : t('webAi.objections.typeRequired'),
      instructions: (value) => value.trim().length > 0 ? null : t('webAi.objections.instructionsRequired'),
    }
  });

  const openEditor = (playbook: any) => {
    setEditingType(playbook.objectionType);
    form.setValues({
      objectionType: playbook.objectionType,
      responseFramework: playbook.responseFramework || '',
      goal: playbook.goal || '',
      instructions: playbook.instructions || '',
      isActive: playbook.isActive ?? true,
    });
    setOpened(true);
  };

  const createNewType = () => {
    setEditingType(null);
    form.reset();
    setOpened(true);
  };

  const upsertMutation = useMutation({
    mutationFn: (values: any) => BusinessRulesService.upsertObjectionPlaybook(values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['objection-playbooks'] });
      notifications.show({ title: t('webAi.objections.success'), message: t('webAi.objections.saved'), color: 'success' });
      setOpened(false);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('webAi.objections.error'), message: error.message || t('webAi.objections.saveFailed'), color: 'danger' });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => BusinessRulesService.deleteObjectionPlaybook(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['objection-playbooks'] });
      notifications.show({ title: t('webAi.objections.success'), message: t('webAi.objections.deleted'), color: 'success' });
    }
  });

  const isPredefined = (type: string) => Object.keys(DEFAULT_PLAYBOOKS).includes(type);

  return (
    <div>
      <Group justify="space-between" mb="lg">
        <div>
          <Title order={2} mb="xs">{t('webAi.objections.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webAi.objections.intro')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={createNewType}>
          {t('webAi.objections.addType')}
        </Button>
      </Group>

      {isLoading ? (
        <Stack>
          <Skeleton height={60} radius="md" />
          <Skeleton height={60} radius="md" />
          <Skeleton height={60} radius="md" />
        </Stack>
      ) : (
        <Accordion variant="separated">
          {mergedPlaybooks.map((playbook: any) => (
            <Accordion.Item key={playbook.objectionType} value={playbook.objectionType}
              style={{
                borderColor: playbook.id ? 'var(--mantine-color-primary-4)' : undefined,
                backgroundColor: playbook.id ? 'var(--mantine-color-primary-light)' : undefined,
              }}
            >
              <Accordion.Control>
                <Group justify="space-between" style={{ flex: 1 }}>
                  <Group>
                    <Text fw={600}>{t('webAi.objections.objectionOf', { type: playbook.objectionType })}</Text>
                    {playbook.id ? (
                      <Badge color="primary" variant="light">{t('webAi.objections.customOverride')}</Badge>
                    ) : (
                      <Badge color="neutral" variant="light">{t('webAi.objections.systemDefault')}</Badge>
                    )}
                    {!playbook.isActive && <Badge color="danger" variant="dot">{t('webAi.objections.inactive')}</Badge>}
                  </Group>
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <Stack gap="md" p="sm" bg="var(--mantine-color-body)" style={{ borderRadius: 'var(--mantine-radius-md)' }}>
                  <Group justify="flex-end" mb="xs">
                    <Button variant="light" size="xs" leftSection={<IconPencil size={14} />} onClick={() => openEditor(playbook)}>
                      {t('app.edit')}
                    </Button>
                    {playbook.id && (
                      <Button variant="subtle" color="danger" size="xs" leftSection={<IconTrash size={14} />} onClick={() => deleteMutation.mutate(playbook.id)}>
                        {isPredefined(playbook.objectionType) ? t('webAi.objections.resetDefault') : t('app.delete')}
                      </Button>
                    )}
                  </Group>
                  
                  <div>
                    <Text fw={600} size="sm" c="dimmed" mb={4}>{t('webAi.objections.frameworkColon')}</Text>
                    <Text>{playbook.responseFramework || t('webAi.objections.na')}</Text>
                  </div>
                  
                  <div>
                    <Text fw={600} size="sm" c="dimmed" mb={4}>{t('webAi.objections.goalColon')}</Text>
                    <Text>{playbook.goal || t('webAi.objections.na')}</Text>
                  </div>
                  
                  <div>
                    <Text fw={600} size="sm" c="dimmed" mb={4}>{t('webAi.objections.scriptColon')}</Text>
                    <Text style={{ whiteSpace: 'pre-wrap' }}>{playbook.instructions}</Text>
                  </div>
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
      )}

      <Modal opened={opened} onClose={() => setOpened(false)} title={editingType ? t('webAi.objections.editTitle', { type: editingType }) : t('webAi.objections.createTitle')} size="lg" radius="lg">
        <form onSubmit={form.onSubmit((values) => upsertMutation.mutate(values))}>
          <Stack gap="md">
            <AiMagicBox
              type="playbook"
              title={t('webAi.objections.magicTitle')}
              placeholder={t('webAi.objections.magicPlaceholder')}
              onGenerated={(res) => {
                form.setValues({
                  ...form.values,
                  objectionType: form.values.objectionType || res.objectionType || '',
                  responseFramework: res.responseFramework || '',
                  goal: res.goal || '',
                  instructions: res.instructions || '',
                });
              }}
            />
            <TextInput
              label={t('webAi.objections.type')}
              description={t('webAi.objections.typeDesc')}
              {...form.getInputProps('objectionType')}
              disabled={!!editingType && isPredefined(editingType)}
              required
            />
            <TextInput
              label={t('webAi.objections.framework')}
              description={t('webAi.objections.frameworkDesc')}
              {...form.getInputProps('responseFramework')}
            />
            <TextInput
              label={t('webAi.objections.goal')}
              description={t('webAi.objections.goalDesc')}
              {...form.getInputProps('goal')}
            />
            <Textarea
              label={t('webAi.objections.script')}
              minRows={5}
              {...form.getInputProps('instructions')}
              required
            />
            <Switch
              label={t('webAi.objections.active')}
              {...form.getInputProps('isActive', { type: 'checkbox' })}
            />
            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => setOpened(false)}>{t('app.cancel')}</Button>
              <Button type="submit" loading={upsertMutation.isPending}>{t('webAi.objections.savePlaybook')}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </div>
  );
}

export default function ObjectionPlaybooksPage() {
  return <ObjectionPlaybooksRule />;
}
