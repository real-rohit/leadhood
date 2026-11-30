'use client';

import React from 'react';
import {
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Modal,
  PasswordInput,
  Stack,
  Text,
  ThemeIcon,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconChevronDown,
  IconChevronUp,
  IconSelector,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { capitalize, errorMessage, subscriptionColor, trialNote } from './format';
import type { AdminSubscription } from './types';

export function PageHeader({
  icon,
  title,
  description,
  actions,
}: {
  icon: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <Group justify="space-between" align="flex-start" gap="md">
      <Group gap="sm" wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
        <ThemeIcon color="primary" variant="light" size={40} radius="md">
          {icon}
        </ThemeIcon>
        <div style={{ minWidth: 0 }}>
          <Title order={2} lh={1.2}>
            {title}
          </Title>
          {description ? (
            <Text size="sm" c="dimmed" mt={2}>
              {description}
            </Text>
          ) : null}
        </div>
      </Group>
      {actions ? <Group gap="xs">{actions}</Group> : null}
    </Group>
  );
}

/** Headline number with a label, an icon and optional detail beneath. */
export function KpiTile({
  label,
  value,
  icon,
  color = 'primary',
  children,
  alert,
}: {
  label: string;
  value: React.ReactNode;
  icon: React.ReactNode;
  color?: string;
  children?: React.ReactNode;
  alert?: boolean;
}) {
  return (
    <Card
      padding="md"
      style={{
        height: '100%',
        ...(alert ? { borderColor: 'var(--color-status-danger-border)' } : {}),
      }}
    >
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
        <Text size="xs" c="dimmed" tt="uppercase" fw={700} style={{ letterSpacing: '0.06em' }}>
          {label}
        </Text>
        <ThemeIcon color={alert ? 'danger' : color} variant="light" size="md" radius="md">
          {icon}
        </ThemeIcon>
      </Group>
      <Text fw={700} fz={28} lh={1.1} mt={4} c={alert ? 'danger' : undefined}>
        {value}
      </Text>
      {children ? (
        <Stack gap={6} mt={8}>
          {children}
        </Stack>
      ) : null}
    </Card>
  );
}

/** Small label: value line used inside tiles. */
export function TileStat({ label, value, color }: { label: string; value: React.ReactNode; color?: string }) {
  return (
    <Group gap={6} wrap="nowrap">
      <Text size="xs" fw={600} c={color}>
        {value}
      </Text>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    </Group>
  );
}

export function SubscriptionBadges({
  subscription,
  showPlan = true,
  showNote = true,
}: {
  subscription?: AdminSubscription | null;
  showPlan?: boolean;
  showNote?: boolean;
}) {
  const status = subscription?.status ?? 'active';
  const note = showNote ? trialNote(subscription) : null;
  const plan = showPlan && subscription?.plan && subscription.plan !== 'trial' ? capitalize(String(subscription.plan)) : null;
  const urgent = status === 'trial' && (subscription?.daysRemaining ?? 99) <= 2;
  const line = [plan, note].filter(Boolean);
  return (
    <Stack gap={2} align="flex-start">
      <Badge size="sm" variant="light" color={subscriptionColor(status)} style={{ flexShrink: 0 }}>
        {status}
      </Badge>
      {line.length ? (
        <Text size="xs" c={urgent ? 'danger' : 'dimmed'} style={{ whiteSpace: 'nowrap' }}>
          {line.join(' · ')}
        </Text>
      ) : null}
    </Stack>
  );
}

export function LoadingBlock({ label, h = 240 }: { label?: string; h?: number }) {
  return (
    <Center h={h}>
      <Stack align="center" gap="xs">
        <Loader size="md" />
        {label ? (
          <Text size="sm" c="dimmed">
            {label}
          </Text>
        ) : null}
      </Stack>
    </Center>
  );
}

export function ErrorBlock({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <Card padding="lg">
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <ThemeIcon color="danger" variant="light" radius="md">
          <IconAlertTriangle size={18} />
        </ThemeIcon>
        <Stack gap={4} style={{ flex: 1 }}>
          <Text fw={600}>Could not load this page</Text>
          <Text size="sm" c="dimmed">
            {errorMessage(error, 'Make sure you are signed in as a Super Admin.')}
          </Text>
        </Stack>
        {onRetry ? (
          <Button size="xs" variant="light" onClick={onRetry}>
            Retry
          </Button>
        ) : null}
      </Group>
    </Card>
  );
}

export function EmptyState({ icon, title, hint }: { icon: React.ReactNode; title: string; hint?: string }) {
  return (
    <Center py={48}>
      <Stack align="center" gap={6}>
        <ThemeIcon color="neutral" variant="light" size={44} radius="xl">
          {icon}
        </ThemeIcon>
        <Text fw={600}>{title}</Text>
        {hint ? (
          <Text size="sm" c="dimmed" ta="center" maw={360}>
            {hint}
          </Text>
        ) : null}
      </Stack>
    </Center>
  );
}

export type SortDir = 'asc' | 'desc';

/** Clickable column header with a sort arrow. */
export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
}: {
  label: string;
  sortKey: K;
  sort: { key: K; dir: SortDir };
  onSort: (key: K) => void;
  align?: 'left' | 'right';
}) {
  const active = sort.key === sortKey;
  const Icon = active ? (sort.dir === 'asc' ? IconChevronUp : IconChevronDown) : IconSelector;
  return (
    <UnstyledButton
      onClick={() => onSort(sortKey)}
      style={{ display: 'flex', width: '100%', justifyContent: align === 'right' ? 'flex-end' : 'flex-start' }}
      aria-label={`Sort by ${label}`}
    >
      <Group gap={4} wrap="nowrap">
        <Text size="xs" fw={700} c={active ? undefined : 'dimmed'} tt="uppercase" style={{ letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>
          {label}
        </Text>
        <Icon size={13} stroke={1.8} style={{ color: 'var(--color-text-muted)', flexShrink: 0 }} />
      </Group>
    </UnstyledButton>
  );
}

export function ThLabel({ children, align = 'left' }: { children: React.ReactNode; align?: 'left' | 'right' }) {
  return (
    <Text size="xs" fw={700} c="dimmed" tt="uppercase" ta={align} style={{ letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>
      {children}
    </Text>
  );
}

export function ConfirmModal({
  opened,
  title,
  children,
  confirmLabel,
  confirmColor = 'danger',
  loading,
  onConfirm,
  onClose,
}: {
  opened: boolean;
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  confirmColor?: string;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title={<Text fw={600}>{title}</Text>} centered>
      <Stack gap="md">
        <Text size="sm">{children}</Text>
        <Group justify="flex-end" gap="xs">
          <Button variant="default" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button color={confirmColor} size="sm" loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** POST /admin/users/reset-password {email, newPassword}; works for any login. */
export function ResetPasswordModal({ email, onClose }: { email: string | null; onClose: () => void }) {
  const form = useForm({
    initialValues: { newPassword: '' },
    validate: {
      newPassword: (value) => (value.length < 6 ? 'Password must be at least 6 characters' : null),
    },
  });

  const close = () => {
    form.reset();
    onClose();
  };

  const mutation = useMutation({
    mutationFn: (values: { email: string; newPassword: string }) => api.post('/admin/users/reset-password', values),
    onSuccess: (_res, vars) => {
      notifications.show({
        color: 'success',
        title: 'Password reset',
        message: `Password successfully reset for ${vars.email}`,
      });
      close();
    },
    onError: (err) => {
      notifications.show({
        color: 'danger',
        title: 'Could not reset password',
        message: errorMessage(err, 'Failed to reset password'),
      });
    },
  });

  return (
    <Modal opened={email !== null} onClose={close} title={<Text fw={600}>Reset password</Text>} centered>
      <Text size="sm" c="dimmed" mb="md">
        Set a new password for <strong>{email}</strong>. Share it with them over a trusted channel.
      </Text>
      <form
        onSubmit={form.onSubmit((values) => {
          if (email) mutation.mutate({ email, newPassword: values.newPassword });
        })}
      >
        <Stack gap="md">
          <PasswordInput
            required
            data-autofocus
            label="New password"
            placeholder="At least 6 characters"
            {...form.getInputProps('newPassword')}
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={mutation.isPending}>
              Reset password
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
