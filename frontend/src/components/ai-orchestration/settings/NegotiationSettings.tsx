'use client';

import { useEffect } from 'react';
import { useForm } from '@mantine/form';
import { useQuery, useMutation } from '@tanstack/react-query';
import { BusinessRulesService } from '@/services/business-rules.service';
import { notifications } from '@mantine/notifications';
import {
  Skeleton,
  Stack,
  Card,
  Button,
  Title,
  Text,
  Group,
  NumberInput,
  Switch,
  Alert,
  Paper,
  Slider,
  Box,
} from '@mantine/core';
import { IconDeviceFloppy, IconAlertTriangle, IconInfoCircle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { SalesLimitsCard } from './SalesLimitsCard';

export function NegotiationRuleComponent() {
  const { t } = useT();
  const { data: rule, isLoading } = useQuery({
    queryKey: ['negotiation-rule'],
    queryFn: () => BusinessRulesService.getNegotiationRule(),
  });

  const form = useForm({
    initialValues: {
      maxDiscountPercent: 10,
      autoApprovalDiscountPercent: 5,
      approvalRequiredAmount: 0,
      allowCustomPricing: false,
      allowProductSubstitution: true,
      allowPaymentPlanNegotiation: true,
    },
    validate: {
      maxDiscountPercent: (value) => (value < 0 || value > 100 ? t('webAi.negotiation.between0and100') : null),
      autoApprovalDiscountPercent: (value, values) => {
        if (value < 0 || value > 100) return t('webAi.negotiation.between0and100');
        if (value > values.maxDiscountPercent) return t('webAi.negotiation.notAboveMax');
        return null;
      },
      approvalRequiredAmount: (value) => ((value as any) === '' || (value as number) < 0 ? t('webAi.negotiation.invalidAmount') : null),
    }
  });

  useEffect(() => {
    if (rule) {
      form.setValues({
        maxDiscountPercent: rule.maxDiscountPercent ? Number(rule.maxDiscountPercent) : 10,
        autoApprovalDiscountPercent: rule.autoApprovalDiscountPercent ? Number(rule.autoApprovalDiscountPercent) : 5,
        approvalRequiredAmount: rule.approvalRequiredAmount ? Number(rule.approvalRequiredAmount) : 0,
        allowCustomPricing: rule.allowCustomPricing ?? false,
        allowProductSubstitution: rule.allowProductSubstitution ?? true,
        allowPaymentPlanNegotiation: rule.allowPaymentPlanNegotiation ?? true,
      });
    }
  }, [rule]);

  const updateMutation = useMutation({
    mutationFn: (values: typeof form.values) => BusinessRulesService.upsertNegotiationRule(values),
    onSuccess: () => {
      notifications.show({ title: t('app.saved'), message: t('webAi.negotiation.saved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error?.message || t('webAi.negotiation.saveFailed'), color: 'danger' });
    },
  });

  if (isLoading) {
    return (
      <Stack gap="md">
        <Skeleton height={40} width={250} />
        <Skeleton height={200} />
      </Stack>
    );
  }

  const { maxDiscountPercent, autoApprovalDiscountPercent, approvalRequiredAmount } = form.values;
  const previewText = `"${t('webAi.negotiation.preview', { auto: autoApprovalDiscountPercent, max: maxDiscountPercent })}${
    approvalRequiredAmount && approvalRequiredAmount > 0
      ? ` ${t('webAi.negotiation.previewBigDeal', { amount: approvalRequiredAmount.toLocaleString() })}`
      : ''
  }"`;

  return (
    <div>
      <Title order={2} mb="xs">{t('webAi.negotiation.title')}</Title>
      <Text c="dimmed" size="sm" mb="xl">
        {t('webAi.negotiation.intro')}
      </Text>

      <Alert icon={<IconAlertTriangle size={16} />} title={t('webAi.negotiation.criticalTitle')} color="warning" mb="xl" variant="light">
        {t('webAi.negotiation.criticalBody')}
      </Alert>

      <Paper withBorder p="md" mb="xl" bg="info.0" darkHidden>
        <Group align="flex-start" wrap="nowrap">
          <IconInfoCircle size={24} color="var(--mantine-color-info-6)" style={{ marginTop: 2 }} />
          <div>
            <Text fw={600} c="info.8" mb={4}>{t('webAi.negotiation.previewTitle')}</Text>
            <Text size="sm" c="info.9">
              {previewText}
            </Text>
          </div>
        </Group>
      </Paper>
      <Paper withBorder p="md" mb="xl" bg="info.9" lightHidden>
        <Group align="flex-start" wrap="nowrap">
          <IconInfoCircle size={24} color="var(--mantine-color-info-4)" style={{ marginTop: 2 }} />
          <div>
            <Text fw={600} c="info.1" mb={4}>{t('webAi.negotiation.previewTitle')}</Text>
            <Text size="sm" c="info.2">
              {previewText}
            </Text>
          </div>
        </Group>
      </Paper>

      <form onSubmit={form.onSubmit((values) => updateMutation.mutate(values))}>
        <Card withBorder radius="md" padding="xl" shadow="sm" mb="xl">
          <Title order={4} mb="md">{t('webAi.negotiation.section1')}</Title>
          <Stack gap="xl">
            <Box>
              <Text size="sm" fw={500} mb={4}>{t('webAi.negotiation.maxLabel')}</Text>
              <Text size="xs" c="dimmed" mb="md">{t('webAi.negotiation.maxHint')}</Text>
              <Group grow>
                <Slider 
                  mb="sm" 
                  min={0} 
                  max={50} 
                  labelAlwaysOn 
                  color="primary" 
                  {...form.getInputProps('maxDiscountPercent')} 
                />
                <NumberInput
                  min={0}
                  max={50}
                  suffix="%"
                  {...form.getInputProps('maxDiscountPercent')}
                />
              </Group>
            </Box>

            <Box>
              <Text size="sm" fw={500} mb={4}>{t('webAi.negotiation.autoLabel')}</Text>
              <Text size="xs" c="dimmed" mb="md">{t('webAi.negotiation.autoHint')}</Text>
              <Group grow>
                <Slider 
                  mb="sm" 
                  min={0} 
                  max={50} 
                  labelAlwaysOn 
                  color="primary" 
                  {...form.getInputProps('autoApprovalDiscountPercent')} 
                />
                <NumberInput
                  min={0}
                  max={50}
                  suffix="%"
                  {...form.getInputProps('autoApprovalDiscountPercent')}
                />
              </Group>
            </Box>

            <NumberInput
              label={t('webAi.negotiation.dealSize')}
              description={t('webAi.negotiation.dealSizeHint')}
              prefix="₹ "
              thousandSeparator
              min={0}
              {...form.getInputProps('approvalRequiredAmount')}
            />
          </Stack>
        </Card>

        <Card withBorder radius="md" padding="xl" shadow="sm" mb="xl">
          <Title order={4} mb="md">{t('webAi.negotiation.section2')}</Title>
          <Stack gap="md">
            <Switch
              label={t('webAi.negotiation.customPricing')}
              description={t('webAi.negotiation.customPricingHint')}
              color="primary"
              {...form.getInputProps('allowCustomPricing', { type: 'checkbox' })}
            />
            <Switch
              label={t('webAi.negotiation.substitute')}
              description={t('webAi.negotiation.substituteHint')}
              color="primary"
              {...form.getInputProps('allowProductSubstitution', { type: 'checkbox' })}
            />
            <Switch
              label={t('webAi.negotiation.emi')}
              description={t('webAi.negotiation.emiHint')}
              color="primary"
              {...form.getInputProps('allowPaymentPlanNegotiation', { type: 'checkbox' })}
            />
          </Stack>
        </Card>

        <Group justify="flex-end">
          <Button
            type="submit"
            loading={updateMutation.isPending}
            leftSection={<IconDeviceFloppy size={16} />}
            size="md"
          >
            {t('webAi.negotiation.save')}
          </Button>
        </Group>
      </form>
    </div>
  );
}

export default function NegotiationPage() {
  return (
    <>
      {/* Chat brain v3 policy store (P3): read by the new reply path only; the rules below stay for today's chat. */}
      <SalesLimitsCard />
      <NegotiationRuleComponent />
    </>
  );
}
