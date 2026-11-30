'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Grid,
  List,
  NumberInput,
  PasswordInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  IconAlertTriangle,
  IconBuildingSkyscraper,
  IconCircleCheck,
  IconClockHour4,
  IconKey,
  IconUserPlus,
  IconUserShield,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useInvalidateAdmin } from '../components/hooks';
import { PageHeader } from '../components/ui';

export default function OnboardTenantPage() {
  const invalidate = useInvalidateAdmin();
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [createdOrgId, setCreatedOrgId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const form = useForm({
    initialValues: {
      organizationName: '',
      ownerName: '',
      ownerEmail: '',
      ownerPassword: '',
      accountType: 'awaiting',
      trialDays: 1,
      plan: 'custom',
      notes: '',
      workspaceType: 'business',
    },
    validate: {
      organizationName: (value) => (value.trim().length < 2 ? 'Company name must be at least 2 characters' : null),
      ownerName: (value) => (value.length < 2 ? 'Owner name must be at least 2 characters' : null),
      ownerEmail: (value) => (/^\S+@\S+$/.test(value) ? null : 'Invalid email'),
      // Empty = the email already has a login; that person also becomes this org's owner.
      ownerPassword: (value) =>
        value.length > 0 && value.length < 6 ? 'Password must be at least 6 characters' : null,
      trialDays: (value, values) =>
        values.accountType === 'trial' && (!Number.isInteger(value) || value < 1 || value > 365)
          ? 'Trial must be between 1 and 365 days'
          : null,
    },
  });

  const onboardMutation = useMutation({
    mutationFn: (values: typeof form.values) => {
      const { accountType, trialDays, plan, ownerPassword, ...details } = values;
      return api.post<any>('/admin/organizations/onboard', {
        ...details,
        ...(ownerPassword ? { ownerPassword } : {}),
        ...(accountType === 'awaiting'
          ? { awaitingPayment: true }
          : { plan: accountType === 'trial' ? 'trial' : plan, ...(accountType === 'trial' ? { trialDays } : {}) }),
      });
    },
    onSuccess: (response: any) => {
      const trial = response?.subscription;
      const trialNote =
        trial?.status === 'trial'
          ? ` · ${trial.hoursRemaining ?? 24}h trial`
          : ' · Permanent account (no trial expiry)';
      const ownerNote = response.owner?.existingAccount
        ? ' (existing login, now also owner here)'
        : '';
      setSuccessMsg(
        `Successfully onboarded "${response.name}"! Owner: ${response.owner.email}${ownerNote}${trialNote}`,
      );
      setCreatedOrgId(typeof response?.id === 'string' ? response.id : null);
      setErrorMsg(null);
      form.reset();
      void invalidate();
    },
    onError: (err: any) => {
      setErrorMsg(err.message || 'Failed to onboard organization');
      setSuccessMsg(null);
      setCreatedOrgId(null);
    },
  });

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconUserPlus size={22} />}
        title="Onboard tenant"
        description="Create a new organization and hand it to its first owner."
      />

      <Grid gap="lg">
        <Grid.Col span={{ base: 12, md: 7 }}>
          <Card padding="lg">
            {successMsg ? (
              <Alert color="success" variant="light" icon={<IconCircleCheck size={18} />} mb="md" withCloseButton onClose={() => setSuccessMsg(null)}>
                <Text size="sm">{successMsg}</Text>
                {createdOrgId ? (
                  <Anchor component={Link} href={`/admin/organizations/${createdOrgId}`} size="sm" fw={600}>
                    Open organization
                  </Anchor>
                ) : null}
              </Alert>
            ) : null}
            {errorMsg ? (
              <Alert color="danger" variant="light" icon={<IconAlertTriangle size={18} />} mb="md" withCloseButton onClose={() => setErrorMsg(null)}>
                <Text size="sm">{errorMsg}</Text>
              </Alert>
            ) : null}

            <form onSubmit={form.onSubmit((values) => onboardMutation.mutate(values))}>
              <Stack gap="md">
                <TextInput
                  required
                  label="Company name"
                  description="The same name used in Business Identity and the admin console."
                  placeholder="e.g. Acme Transport"
                  maxLength={255}
                  {...form.getInputProps('organizationName')}
                />
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                  <TextInput required label="Owner name" placeholder="e.g. Harshit Choudhary" {...form.getInputProps('ownerName')} />
                  <TextInput required label="Owner email" placeholder="owner@acme.com" {...form.getInputProps('ownerEmail')} />
                </SimpleGrid>
                <PasswordInput
                  label="Owner password"
                  description="Leave empty if this email already has a Leadhood login: they become owner of this org too and keep their password."
                  placeholder="••••••••"
                  {...form.getInputProps('ownerPassword')}
                />
                <Select
                  label="Workspace type"
                  description="Colony: housing society (sales areas off, Colony on). Business: a normal Leadhood workspace."
                  data={[
                    { value: 'business', label: 'Business' },
                    { value: 'colony', label: 'Colony (housing society)' },
                  ]}
                  allowDeselect={false}
                  {...form.getInputProps('workspaceType')}
                />
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                  <Select
                    label="Account type"
                    description="Pays online: locked until the owner buys a plan (no trial). Permanent: no expiry."
                    data={[
                      { value: 'awaiting', label: 'Pays online (no trial)' },
                      { value: 'trial', label: 'Free trial' },
                      { value: 'permanent', label: 'Permanent account' },
                    ]}
                    allowDeselect={false}
                    {...form.getInputProps('accountType')}
                  />
                  {form.values.accountType === 'awaiting' ? null : form.values.accountType === 'trial' ? (
                    <NumberInput
                      label="Trial days"
                      description="Days before the workspace locks"
                      min={1}
                      max={365}
                      allowDecimal={false}
                      {...form.getInputProps('trialDays')}
                    />
                  ) : (
                    <Select
                      label="Plan"
                      description="Billing plan for the permanent account."
                      data={[
                        { value: 'starter', label: 'Starter' },
                        { value: 'growth', label: 'Growth' },
                        { value: 'business', label: 'Business' },
                        { value: 'custom', label: 'Custom' },
                      ]}
                      allowDeselect={false}
                      {...form.getInputProps('plan')}
                    />
                  )}
                </SimpleGrid>
                <Textarea
                  label="Notes (internal)"
                  placeholder="Optional Super Admin notes"
                  autosize
                  minRows={2}
                  maxRows={6}
                  {...form.getInputProps('notes')}
                />
                <Button
                  type="submit"
                  mt="xs"
                  loading={onboardMutation.isPending}
                  leftSection={<IconUserPlus size={16} />}
                  style={{ alignSelf: 'flex-end' }}
                >
                  Onboard organization
                </Button>
              </Stack>
            </form>
          </Card>
        </Grid.Col>

        <Grid.Col span={{ base: 12, md: 5 }}>
          <Card padding="lg" style={{ background: 'var(--color-bg-subtle)' }}>
            <Text fw={600} mb={4}>
              What onboarding creates
            </Text>
            <Text size="sm" c="dimmed" mb="md">
              One step sets up everything a new customer needs to sign in.
            </Text>
            <List
              spacing="md"
              size="sm"
              center
              icon={
                <ThemeIcon color="primary" variant="light" size={26} radius="xl">
                  <IconBuildingSkyscraper size={14} />
                </ThemeIcon>
              }
            >
              <List.Item>
                <Text size="sm" fw={600}>
                  A new organization
                </Text>
                <Text size="xs" c="dimmed">
                  With its own slug, settings and empty workspace.
                </Text>
              </List.Item>
              <List.Item
                icon={
                  <ThemeIcon color="info" variant="light" size={26} radius="xl">
                    <IconUserShield size={14} />
                  </ThemeIcon>
                }
              >
                <Text size="sm" fw={600}>
                  Its owner
                </Text>
                <Text size="xs" c="dimmed">
                  A new login, or an existing login that also becomes owner here.
                </Text>
              </List.Item>
              <List.Item
                icon={
                  <ThemeIcon color="caution" variant="light" size={26} radius="xl">
                    <IconClockHour4 size={14} />
                  </ThemeIcon>
                }
              >
                <Text size="sm" fw={600}>
                  A subscription
                </Text>
                <Text size="xs" c="dimmed">
                  Pays online (locked until the first plan payment), a free trial, or a permanent plan.
                </Text>
              </List.Item>
              <List.Item
                icon={
                  <ThemeIcon color="success" variant="light" size={26} radius="xl">
                    <IconKey size={14} />
                  </ThemeIcon>
                }
              >
                <Text size="sm" fw={600}>
                  Sign-in details
                </Text>
                <Text size="xs" c="dimmed">
                  Share the email and password with the owner. Existing logins keep their password.
                </Text>
              </List.Item>
            </List>
          </Card>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
