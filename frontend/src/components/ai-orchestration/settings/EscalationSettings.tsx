'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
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
  Select, 
  Switch,
  ActionIcon,
  Textarea,
  Skeleton,
  Code
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash, IconAlertTriangle, IconPencil } from '@tabler/icons-react';
import { AiMagicBox } from './AiMagicBox';
import { useT } from '@/i18n/app';

export function EscalationRuleComponent() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const { data: dbRules, isLoading } = useQuery({
    queryKey: ['escalation-rules'],
    queryFn: () => BusinessRulesService.getEscalationRules(),
  });

  const rules = dbRules || [];

  const form = useForm({
    initialValues: {
      rule: '',
      priority: 'high',
      isActive: true,
    },
  });

  const createMutation = useMutation({
    mutationFn: (values: any) => {
      return BusinessRulesService.createEscalationRule({
        rule: values.rule.trim(),
        priority: values.priority,
        isActive: values.isActive,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['escalation-rules'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.escalation.created'), color: 'success' });
      setOpened(false);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('webAi.escalation.createFailed'), color: 'danger' });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => BusinessRulesService.deleteEscalationRule(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['escalation-rules'] });
      notifications.show({ title: t('app.done'), message: t('webAi.escalation.deleted'), color: 'success' });
    }
  });

  const updateMutation = useMutation({
    mutationFn: (values: any) => {
      return BusinessRulesService.updateEscalationRule(editingId!, {
        rule: values.rule.trim(),
        priority: values.priority,
        isActive: values.isActive,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['escalation-rules'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.escalation.updated'), color: 'success' });
      setOpened(false);
      form.reset();
      setEditingId(null);
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('webAi.escalation.updateFailed'), color: 'danger' });
    }
  });

  const openEditor = (rule: any) => {
    setEditingId(rule.id);
    form.setValues({
      rule: rule.rule || '',
      priority: rule.priority,
      isActive: rule.isActive ?? true,
    });
    setOpened(true);
  };

  const openCreator = () => {
    setEditingId(null);
    form.reset();
    setOpened(true);
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'urgent': return 'danger';
      case 'high': return 'warning';
      case 'medium': return 'caution';
      default: return 'info';
    }
  };

  const priorityLabel = (priority: string) => {
    switch (priority) {
      case 'urgent': return t('webAi.escalation.urgent');
      case 'high': return t('webAi.escalation.high');
      case 'medium': return t('webAi.escalation.medium');
      case 'low': return t('webAi.escalation.low');
      default: return priority;
    }
  };

  return (
    <div>
      <Group justify="space-between" mb="lg">
        <div>
          <Title order={2} mb="xs">{t('webAi.escalation.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webAi.escalation.intro')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={openCreator} color="danger.7">
          {t('webAi.escalation.add')}
        </Button>
      </Group>

      {isLoading ? (
        <Stack>
          <Skeleton height={80} radius="md" />
          <Skeleton height={80} radius="md" />
        </Stack>
      ) : rules?.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">{t('webAi.escalation.empty')}</Text>
      ) : (
        <Stack gap="md">
          {rules?.map((rule: any) => (
            <Card key={rule.id} withBorder shadow="sm" radius="md">
              <Group justify="space-between" align="flex-start">
                <div style={{ flex: 1 }}>
                  <Group mb="xs">
                    <IconAlertTriangle size={20} color="var(--mantine-color-danger-6)" />
                    <Text fw={600} size="lg">{t('webAi.escalation.ruleHead')}</Text>
                    <Badge color={getPriorityColor(rule.priority)} variant="light">
                      {t('webAi.escalation.priorityBadge', { priority: priorityLabel(rule.priority) })}
                    </Badge>
                    <Badge color={rule.isActive ? 'success' : 'neutral'}>{rule.isActive ? t('webAi.pricing.active') : t('webAi.pricing.inactive')}</Badge>
                  </Group>
                  <Text size="sm" mb="xs" style={{ whiteSpace: 'pre-wrap' }}>
                    {rule.rule}
                  </Text>
                </div>
                <Group gap="xs">
                  <ActionIcon color="info" variant="subtle" onClick={() => openEditor(rule)}>
                    <IconPencil size={18} />
                  </ActionIcon>
                  <ActionIcon color="danger" variant="subtle" onClick={async () => { if(await askConfirm(t('webAi.pricing.confirmDelete'), { danger: true })) deleteMutation.mutate(rule.id); }}>
                    <IconTrash size={18} />
                  </ActionIcon>
                </Group>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <Modal opened={opened} onClose={() => setOpened(false)} title={editingId ? t('webAi.escalation.editTitle') : t('webAi.escalation.createTitle')} size="lg" radius="lg">
        <AiMagicBox 
          type="escalation"
          placeholder={t('webAi.escalation.magicPlaceholder')}
          onGenerated={(data: any) => {
            form.setValues({
              rule: data.rule || '',
            });
          }}
        />
        <form onSubmit={form.onSubmit((values) => editingId ? updateMutation.mutate(values) : createMutation.mutate(values))}>
          <Stack gap="md">
            <Textarea
              label={t('webAi.escalation.ruleLabel')}
              placeholder={t('webAi.escalation.rulePh')}
              description={t('webAi.escalation.ruleHint')}
              minRows={3}
              {...form.getInputProps('rule')}
              required
            />
            <Select
              label={t('webAi.escalation.priority')}
              data={[
                { value: 'urgent', label: t('webAi.escalation.urgent') },
                { value: 'high', label: t('webAi.escalation.high') },
                { value: 'medium', label: t('webAi.escalation.medium') },
              ]}
              {...form.getInputProps('priority')}
              required
            />
            <Switch
              label={t('webAi.pricing.active')}
              {...form.getInputProps('isActive', { type: 'checkbox' })}
            />
            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => setOpened(false)}>{t('app.cancel')}</Button>
              <Button type="submit" color="danger.7" loading={createMutation.isPending || updateMutation.isPending}>
                {editingId ? t('webAi.pricing.saveChanges') : t('webAi.pricing.createRule')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </div>
  );
}

export default function EscalationRulesPage() {
  return <EscalationRuleComponent />;
}
