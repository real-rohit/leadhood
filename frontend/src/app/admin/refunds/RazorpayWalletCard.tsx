'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Button,
  Card,
  CopyButton,
  Group,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCheck, IconCopy, IconExternalLink, IconPencil, IconRefresh } from '@tabler/icons-react';
import { QRCodeSVG } from 'qrcode.react';
import api from '@/utils/api';

type TopupAccount = {
  name: string;
  accountNumber: string;
  ifsc: string;
  upiId: string;
  payFromName: string;
  payFromBank: string;
  payFromAccount: string;
};

type Wallet = {
  balance: { current: number; refundCredits: number } | null;
  error: string | null;
  topupAccount: TopupAccount | null;
};

/** Razorpay Dashboard → Payments & Refunds settings → Credits (Add Refund Credits). */
const RAZORPAY_CREDITS_URL = 'https://dashboard.razorpay.com/app/payments-and-refunds-settings/credits';

const EMPTY: TopupAccount = {
  name: '',
  accountNumber: '',
  ifsc: '',
  upiId: '',
  payFromName: '',
  payFromBank: '',
  payFromAccount: '',
};

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function Stat({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <Card withBorder padding="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="xl" fw={700} c={danger ? 'danger' : undefined}>
        {value}
      </Text>
    </Card>
  );
}

function CopyLine({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <Group gap={6} wrap="nowrap" justify="space-between">
      <Text size="sm" c="dimmed" w={130}>
        {label}
      </Text>
      <Text size="sm" fw={600} ff="monospace" style={{ flex: 1, wordBreak: 'break-all' }}>
        {value}
      </Text>
      <CopyButton value={value}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? 'Copied' : 'Copy'}>
            <ActionIcon variant="subtle" onClick={copy} aria-label={`Copy ${label}`}>
              {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            </ActionIcon>
          </Tooltip>
        )}
      </CopyButton>
    </Group>
  );
}

/**
 * Razorpay pays refunds from the current balance + refund credits. Money can only be added from
 * the Razorpay dashboard (no API), so this card shows the balance, what waiting refunds need,
 * and the top-up account with the one bank account the money must come from.
 */
export function RazorpayWalletCard() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<TopupAccount | null>(null);
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['admin-razorpay-wallet'],
    queryFn: () => api.get<Wallet>('/admin/billing/wallet'),
  });
  const save = useMutation({
    mutationFn: (v: TopupAccount) => api.put('/admin/billing/wallet/topup-account', v),
    onSuccess: () => {
      setEditing(null);
      notifications.show({ message: 'Top-up details saved.' });
      qc.invalidateQueries({ queryKey: ['admin-razorpay-wallet'] });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const account = data?.topupAccount;
  const upiLink = account?.upiId
    ? `upi://pay?pa=${encodeURIComponent(account.upiId)}&pn=${encodeURIComponent(account.name || 'Razorpay')}&cu=INR`
    : null;

  return (
    <Card padding="lg">
      <Stack gap="md">
        <Group justify="space-between" wrap="wrap">
          <Title order={4}>Razorpay balance for automatic refunds</Title>
          <Group gap="xs">
            <Button
              size="xs"
              variant="default"
              leftSection={<IconRefresh size={14} />}
              loading={isFetching}
              onClick={() => refetch()}
            >
              Refresh
            </Button>
            <Button
              size="xs"
              component="a"
              href={RAZORPAY_CREDITS_URL}
              target="_blank"
              rel="noopener noreferrer"
              rightSection={<IconExternalLink size={14} />}
            >
              Add refund credits in Razorpay
            </Button>
          </Group>
        </Group>

        {data?.error ? (
          <Alert color="danger" variant="light">
            Could not read the Razorpay balance: {data.error}
          </Alert>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Stat label="Current balance" value={data?.balance ? rupees(data.balance.current) : '—'} />
            <Stat label="Refund credits" value={data?.balance ? rupees(data.balance.refundCredits) : '—'} />
          </SimpleGrid>
        )}

        <Card withBorder padding="md">
          <Stack gap="xs">
            <Group justify="space-between">
              <Text fw={600}>Top up refund credits</Text>
              <Button
                size="xs"
                variant="subtle"
                leftSection={<IconPencil size={14} />}
                onClick={() => setEditing(account ?? EMPTY)}
              >
                {account ? 'Edit' : 'Add details'}
              </Button>
            </Group>
            {!account ? (
              <Text size="sm" c="dimmed">
                Copy the account from Razorpay → Credits → Add Refund Credits → Bank Transfer Details.
              </Text>
            ) : (
              <Group align="flex-start" gap="lg" wrap="wrap">
                <Stack gap={4} style={{ flex: 1, minWidth: 260 }}>
                  <CopyLine label="Name" value={account.name} />
                  <CopyLine label="Account no." value={account.accountNumber} />
                  <CopyLine label="IFSC" value={account.ifsc} />
                  <CopyLine label="UPI id" value={account.upiId} />
                  <Text size="xs" c="dimmed">
                    Money sent here lands in Razorpay Refund Credits, not in the bank account. Check these details in
                    Razorpay before a large transfer.
                  </Text>
                </Stack>
                {upiLink && (
                  <Stack gap={4} align="center">
                    <QRCodeSVG value={upiLink} size={120} />
                    <Button size="xs" variant="default" component="a" href={upiLink}>
                      Pay by UPI
                    </Button>
                  </Stack>
                )}
              </Group>
            )}
            {account && (account.payFromAccount || account.payFromBank) && (
              <Alert color="caution" variant="light" icon={<IconAlertTriangle size={16} />}>
                <Text size="sm" fw={600}>
                  Pay only from {account.payFromName || 'the registered account'}
                  {account.payFromBank ? `, ${account.payFromBank}` : ''}
                  {account.payFromAccount ? ` a/c ${account.payFromAccount}` : ''}.
                </Text>
                <Text size="sm">
                  Razorpay accepts money only from the bank account linked to the verified Razorpay account. Do not pay
                  from a personal account or another UPI app account: that money is sent back and the credits are not
                  added.
                </Text>
              </Alert>
            )}
          </Stack>
        </Card>
      </Stack>

      <Modal opened={!!editing} onClose={() => setEditing(null)} title="Refund credits top-up">
        {editing && (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              From Razorpay → Credits → Add Refund Credits.
            </Text>
            <TextInput
              label="Account name"
              placeholder="Razorpay Refund Credits Topup"
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.currentTarget.value })}
            />
            <TextInput
              label="Account number"
              value={editing.accountNumber}
              onChange={(e) => setEditing({ ...editing, accountNumber: e.currentTarget.value })}
            />
            <TextInput
              label="IFSC"
              value={editing.ifsc}
              onChange={(e) => setEditing({ ...editing, ifsc: e.currentTarget.value })}
            />
            <TextInput
              label="UPI id (optional)"
              description="Shows a Pay by UPI link and QR code."
              placeholder="name@bank"
              value={editing.upiId}
              onChange={(e) => setEditing({ ...editing, upiId: e.currentTarget.value })}
            />
            <Text size="sm" fw={600} mt="xs">
              Pay only from
            </Text>
            <TextInput
              label="Account holder"
              placeholder="STONE EXPERT"
              value={editing.payFromName}
              onChange={(e) => setEditing({ ...editing, payFromName: e.currentTarget.value })}
            />
            <TextInput
              label="Bank"
              placeholder="Punjab National Bank"
              value={editing.payFromBank}
              onChange={(e) => setEditing({ ...editing, payFromBank: e.currentTarget.value })}
            />
            <TextInput
              label="Account number"
              value={editing.payFromAccount}
              onChange={(e) => setEditing({ ...editing, payFromAccount: e.currentTarget.value })}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                Back
              </Button>
              <Button loading={save.isPending} onClick={() => save.mutate(editing)}>
                Save
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Card>
  );
}
