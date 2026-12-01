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
  TextInput, 
  NumberInput, 
  Select, 
  Switch,
  ActionIcon,
  Textarea,
  Skeleton,
  Code
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash, IconPencil } from '@tabler/icons-react';
import { AiMagicBox } from './AiMagicBox';
import { useT } from '@/i18n/app';

export function PricingRuleComponent() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);

  const parseCondition = (raw: string) => {
    let condition: any;
    try {
      condition = JSON.parse(raw);
    } catch {
      throw new Error(t('webAi.pricing.conditionInvalid'));
    }
    if (typeof condition !== 'object' || condition === null || Array.isArray(condition)) {
      throw new Error(t('webAi.pricing.conditionObject'));
    }
    return condition;
  };
  const [editingId, setEditingId] = useState<string | null>(null);

  const { data: dbRules, isLoading } = useQuery({
    queryKey: ['pricing-rules'],
    queryFn: () => BusinessRulesService.getPricingRules(),
  });

  const rules = dbRules || [];

  const form = useForm({
    initialValues: {
      ruleType: 'volume_discount',
      conditionRaw: '{"quantity": { "$gte": 50 }}',
      discountPercentage: 10,
      minimumPrice: 0,
      isActive: true,
    },
  });

  const createMutation = useMutation({
    mutationFn: (values: any) => {
      const condition = parseCondition(values.conditionRaw);
      
      // Omit conditionRaw from the payload sent to the backend
      const { conditionRaw, ...rest } = values;
      
      return BusinessRulesService.createPricingRule({
        ...rest,
        condition,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pricing-rules'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.pricing.created'), color: 'success' });
      setOpened(false);
      form.reset();
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('webAi.pricing.createFailed'), color: 'danger' });
    }
  });

  const updateMutation = useMutation({
    mutationFn: (values: any) => {
      const condition = parseCondition(values.conditionRaw);
      
      const { conditionRaw, ...rest } = values;
      return BusinessRulesService.updatePricingRule(editingId!, {
        ...rest,
        condition,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pricing-rules'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.pricing.updated'), color: 'success' });
      setOpened(false);
      form.reset();
      setEditingId(null);
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('webAi.pricing.updateFailed'), color: 'danger' });
    }
  });

  const openEditor = (rule: any) => {
    setEditingId(rule.id);
    form.setValues({
      ruleType: rule.ruleType,
      conditionRaw: JSON.stringify(rule.condition, null, 2),
      discountPercentage: rule.discountPercentage || 0,
      minimumPrice: rule.minimumPrice || 0,
      isActive: rule.isActive ?? true,
    });
    setOpened(true);
  };

  const openCreator = () => {
    setEditingId(null);
    form.reset();
    setOpened(true);
  };

  const deleteMutation = useMutation({
    mutationFn: (id: string) => BusinessRulesService.deletePricingRule(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pricing-rules'] });
      notifications.show({ title: t('app.done'), message: t('webAi.pricing.deleted'), color: 'success' });
    }
  });

  return (
    <div>
      <Group justify="space-between" mb="lg">
        <div>
          <Title order={2} mb="xs">{t('webAi.pricing.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webAi.pricing.intro')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={openCreator}>
          {t('webAi.pricing.add')}
        </Button>
      </Group>

      {isLoading ? (
        <Stack>
          <Skeleton height={80} radius="md" />
          <Skeleton height={80} radius="md" />
        </Stack>
      ) : rules?.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">{t('webAi.pricing.empty')}</Text>
      ) : (
        <Stack gap="md">
          {rules?.map((rule: any) => (
            <Card key={rule.id} withBorder shadow="sm" radius="md">
              <Group justify="space-between" align="flex-start">
                <div>
                  <Group mb="xs">
                    <Text fw={600} size="lg" className="capitalize">{rule.ruleType.replace('_', ' ')}</Text>
                    <Badge color={rule.isActive ? 'success' : 'neutral'}>{rule.isActive ? t('webAi.pricing.active') : t('webAi.pricing.inactive')}</Badge>
                  </Group>
                  <Text size="sm" c="dimmed" mb="xs">
                    {t('webAi.pricing.condition')} <Code>{JSON.stringify(rule.condition)}</Code>
                  </Text>
                  <Group gap="lg">
                    {rule.discountPercentage > 0 && (
                      <Text size="sm">{t('webAi.pricing.discount')} <b>{rule.discountPercentage}%</b></Text>
                    )}
                    {rule.minimumPrice > 0 && (
                      <Text size="sm">{t('webAi.pricing.minPrice')} <b>${rule.minimumPrice}</b></Text>
                    )}
                  </Group>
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

      <Modal opened={opened} onClose={() => setOpened(false)} title={editingId ? t('webAi.pricing.editTitle') : t('webAi.pricing.createTitle')} size="lg" radius="lg" >
        <AiMagicBox 
          type="pricing"
          placeholder={t('webAi.pricing.magicPlaceholder')}
          onGenerated={(data: any) => {
            form.setValues({
              conditionRaw: data.condition ? JSON.stringify(data.condition, null, 2) : form.values.conditionRaw,
              discountPercentage: data.discountPercentage || form.values.discountPercentage,
            });
          }}
        />
        <form onSubmit={form.onSubmit((values) => editingId ? updateMutation.mutate(values) : createMutation.mutate(values))}>
          <Stack gap="md">
            <Select
              label={t('webAi.pricing.ruleType')}
              data={[
                { value: 'volume_discount', label: t('webAi.pricing.typeVolume') },
                { value: 'margin_floor', label: t('webAi.pricing.typeMargin') },
                { value: 'seasonal_promo', label: t('webAi.pricing.typeSeasonal') },
              ]}
              {...form.getInputProps('ruleType')}
              required
            />
            <Textarea
              label={t('webAi.pricing.triggerLabel')}
              description={t('webAi.pricing.triggerHint')}
              minRows={3}
              {...form.getInputProps('conditionRaw')}
              required
            />
            <Group grow>
              <NumberInput
                label={t('webAi.pricing.discountPct')}
                min={0}
                max={100}
                {...form.getInputProps('discountPercentage')}
              />
              <NumberInput
                label={t('webAi.pricing.minPriceLabel')}
                min={0}
                {...form.getInputProps('minimumPrice')}
              />
            </Group>
            <Switch
              label={t('webAi.pricing.active')}
              {...form.getInputProps('isActive', { type: 'checkbox' })}
            />
            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => setOpened(false)}>{t('app.cancel')}</Button>
              <Button type="submit" loading={createMutation.isPending || updateMutation.isPending}>
                {editingId ? t('webAi.pricing.saveChanges') : t('webAi.pricing.createRule')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </div>
  );
}

export default function PricingRulesPage() {
  return <PricingRuleComponent />;
}
