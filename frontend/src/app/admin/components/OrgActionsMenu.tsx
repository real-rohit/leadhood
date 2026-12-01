'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ActionIcon, Loader, Menu, Text } from '@mantine/core';
import {
  IconArrowsJoin,
  IconBan,
  IconCircleCheck,
  IconClockPlus,
  IconDots,
  IconExternalLink,
  IconFileDescription,
  IconHourglassOff,
} from '@tabler/icons-react';
import { ConfirmModal } from './ui';
import { useSubscriptionMutation } from './hooks';
import type { AdminSubscription } from './types';

/** The one row-action menu used for an organization everywhere in the console. */
export default function OrgActionsMenu({
  org,
  onViewTenant,
  onMerge,
  opening,
  showDetails = true,
}: {
  org: { id: string; name: string; subscription?: AdminSubscription | null };
  onViewTenant: () => void;
  onMerge: () => void;
  opening?: boolean;
  showDetails?: boolean;
}) {
  const subscription = useSubscriptionMutation();
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [confirmEndTrial, setConfirmEndTrial] = useState(false);
  const status = org.subscription?.status ?? 'active';
  const plan = org.subscription?.plan;

  const stop = (e: React.MouseEvent | React.KeyboardEvent) => e.stopPropagation();

  return (
    <>
      <Menu position="bottom-end" withinPortal shadow="md" width={220}>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="neutral"
            aria-label={`Actions for ${org.name}`}
            onClick={stop}
            onKeyDown={stop}
          >
            {opening || subscription.isPending ? <Loader size={14} /> : <IconDots size={18} />}
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown onClick={stop}>
          <Menu.Label>{org.name}</Menu.Label>
          <Menu.Item leftSection={<IconExternalLink size={16} />} onClick={onViewTenant} disabled={opening}>
            View tenant
          </Menu.Item>
          {showDetails ? (
            <Menu.Item
              leftSection={<IconFileDescription size={16} />}
              component={Link}
              href={`/admin/organizations/${org.id}`}
            >
              Open details
            </Menu.Item>
          ) : null}
          <Menu.Item leftSection={<IconArrowsJoin size={16} />} onClick={onMerge}>
            Merge accounts
          </Menu.Item>
          <Menu.Divider />
          <Menu.Label>Subscription</Menu.Label>
          <Menu.Item
            leftSection={<IconClockPlus size={16} />}
            onClick={() =>
              subscription.mutate({
                id: org.id,
                body: { trialDays: 14 },
                successMessage: `${org.name}: trial extended by 14 days.`,
              })
            }
          >
            Extend trial 14 days
          </Menu.Item>
          <Menu.Item
            leftSection={<IconHourglassOff size={16} />}
            color="caution"
            disabled={status !== 'trial' && status !== 'expired'}
            onClick={() => setConfirmEndTrial(true)}
          >
            End trial now
          </Menu.Item>
          <Menu.Item
            leftSection={<IconCircleCheck size={16} />}
            color="success"
            disabled={status === 'active'}
            onClick={() =>
              subscription.mutate({
                id: org.id,
                body: {
                  status: 'active',
                  plan: plan && plan !== 'trial' ? (plan as 'starter' | 'growth' | 'business' | 'custom') : 'starter',
                },
                successMessage: `${org.name} is now active.`,
              })
            }
          >
            Mark active
          </Menu.Item>
          <Menu.Item
            leftSection={<IconBan size={16} />}
            color="danger"
            disabled={status === 'suspended'}
            onClick={() => setConfirmSuspend(true)}
          >
            Suspend
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>

      <div onClick={stop}>
        <ConfirmModal
          opened={confirmEndTrial}
          title={`End the trial for ${org.name}?`}
          confirmLabel="End trial now"
          loading={subscription.isPending}
          onClose={() => setConfirmEndTrial(false)}
          onConfirm={() =>
            subscription.mutate(
              {
                id: org.id,
                body: { status: 'expired' },
                successMessage: `${org.name}: trial ended. The workspace is locked until it pays.`,
              },
              { onSuccess: () => setConfirmEndTrial(false) },
            )
          }
        >
          <Text size="sm" span>
            The workspace locks right away and its owner sees the payment screen. The plan and data are kept. Use
            Extend trial to open it again.
          </Text>
        </ConfirmModal>
        <ConfirmModal
          opened={confirmSuspend}
          title={`Suspend ${org.name}?`}
          confirmLabel="Suspend organization"
          loading={subscription.isPending}
          onClose={() => setConfirmSuspend(false)}
          onConfirm={() =>
            subscription.mutate(
              {
                id: org.id,
                body: { status: 'suspended' },
                successMessage: `${org.name} is suspended.`,
              },
              { onSuccess: () => setConfirmSuspend(false) },
            )
          }
        >
          <Text size="sm" span>
            Members of this organization lose access to Leadhood until it is marked active again. Data is kept.
          </Text>
        </ConfirmModal>
      </div>
    </>
  );
}
