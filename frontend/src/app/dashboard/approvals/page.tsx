'use client';

import React, { useEffect, useState } from 'react';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  Card,
  Badge,
  Loader,
  NumberInput,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconBox,
  IconCheck,
  IconX,
  IconMessageCircle,
  IconArrowRight,
  IconReceiptRefund
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import api from '@/utils/api';
import { useT, type AppT } from '@/i18n/app';
import { SegmentedControl } from '@mantine/core';
import { ApprovalsInbox } from '@/components/assistant/employees/v2/ApprovalsInbox';
import { useV2Status } from '@/components/assistant/employees/v2/v2Util';

interface ApprovalRequest {
  id: string;
  artifactId: string; // This is conversationId
  requestedDiscount: string;
  status: string;
  reason: string;
  requestedBy: string;
  createdAt: string;
  customerPhone: string;
  customerName: string;
}

const timeAgo = (t: AppT, dateStr: string) => {
  const date = new Date(dateStr);
  const now = new Date();
  const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);
  
  if (diffInSeconds < 60) return t('webSales.approvals.justNow');
  const diffInMinutes = Math.floor(diffInSeconds / 60);
  if (diffInMinutes < 60) return t('webSales.approvals.minAgo', { n: diffInMinutes });
  const diffInHours = Math.floor(diffInMinutes / 60);
  if (diffInHours < 24) return t('webSales.approvals.hoursAgo', { n: diffInHours });
  const diffInDays = Math.floor(diffInHours / 24);
  return t('webSales.approvals.daysAgo', { n: diffInDays });
};

export default function ApprovalsPage() {
  const { t } = useT();
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  // AI Employees v2: its holds get their own tab here (one Approvals inbox).
  const { on: v2On } = useV2Status();
  const [tab, setTab] = useState<'requests' | 'ai'>('requests');
  
  const [counteringId, setCounteringId] = useState<string | null>(null);
  const [counterDiscount, setCounterDiscount] = useState<number | ''>('');
  const [counterReason, setCounterReason] = useState('');
  
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const router = useRouter();

  async function fetchApprovals() {
    try {
      setLoading(true);
      const res: any = await api.get('/v1/approvals');
      setApprovals(res || []);
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webSales.approvals.loadFailed'), color: 'danger' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchApprovals();
    // Load once on open (fetchApprovals only reads state setters).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleApprove = async (id: string) => {
    try {
      await api.put(`/v1/approvals/${id}/approve`);
      notifications.show({ title: t('webSales.approvals.approved'), message: t('webSales.approvals.approvedMsg'), color: 'success' });
      setApprovals(prev => prev.filter(a => a.id !== id));
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webSales.approvals.approveFailed'), color: 'danger' });
    }
  };

  const handleReject = async (id: string) => {
    try {
      await api.put(`/v1/approvals/${id}/reject`, { reason: rejectReason });
      notifications.show({ title: t('webSales.approvals.rejected'), message: t('webSales.approvals.rejectedMsg'), color: 'neutral' });
      setRejectingId(null);
      setRejectReason('');
      setApprovals(prev => prev.filter(a => a.id !== id));
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webSales.approvals.rejectFailed'), color: 'danger' });
    }
  };

  const handleCounter = async (id: string) => {
    if (counterDiscount === '') {
      notifications.show({ title: t('app.failed'), message: t('webSales.approvals.enterCounter'), color: 'danger' });
      return;
    }
    try {
      await api.put(`/v1/approvals/${id}/counter`, { 
        newDiscountPercent: counterDiscount,
        reason: counterReason 
      });
      notifications.show({ title: t('webSales.approvals.countered'), message: t('webSales.approvals.counteredMsg'), color: 'info' });
      setCounteringId(null);
      setCounterDiscount('');
      setCounterReason('');
      setApprovals(prev => prev.filter(a => a.id !== id));
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webSales.approvals.counterFailed'), color: 'danger' });
    }
  };

  if (loading) {
    return <Loader mt="xl" />;
  }

  return (
    <Stack gap="xl">
      <Group justify="space-between">
        <div>
          <Title order={2} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <IconBox size={28} /> {t('webSales.approvals.title')}
          </Title>
          <Text c="dimmed">{t('webSales.approvals.intro')}</Text>
        </div>
        {v2On ? (
          <SegmentedControl
            value={tab}
            onChange={(v) => setTab(v as 'requests' | 'ai')}
            data={[
              { value: 'requests', label: t('webEmployeesV2.approvals.requests') },
              { value: 'ai', label: t('webEmployeesV2.approvals.ai') },
            ]}
          />
        ) : null}
      </Group>

      {v2On && tab === 'ai' ? <ApprovalsInbox /> : null}

      {v2On && tab === 'ai' ? null : approvals.length === 0 ? (
        <Card withBorder radius="md" p="xl" ta="center">
          <IconReceiptRefund size={48} stroke={1.5} color="var(--mantine-color-neutral-4)" style={{ marginBottom: 16 }} />
          <Title order={3}>{t('webSales.approvals.allClear')} 🎉</Title>
          <Text c="dimmed">{t('webSales.approvals.empty')}</Text>
        </Card>
      ) : (
        <Stack gap="md">
          {approvals.map((req) => (
            <Card key={req.id} withBorder shadow="sm" radius="md" p="md">
              <Group justify="space-between" mb="sm">
                <Group>
                  <IconReceiptRefund color="var(--mantine-color-warning-6)" size={24} />
                  <Title order={5}>{t('webSales.approvals.pricingRequest')}</Title>
                  <Badge color="warning">{t('webSales.approvals.actionRequired')}</Badge>
                </Group>
                <Text size="sm" c="dimmed">{timeAgo(t, req.createdAt)}</Text>
              </Group>

              <Group gap="xl" align="flex-start">
                <Stack gap={4} style={{ flex: 1 }}>
                  <Text size="sm" fw={600} c="dimmed">{t('webSales.approvals.customerDetails')}</Text>
                  <Text fw={500}>{req.customerName || t('webSales.approvals.unknownCustomer')}</Text>
                  <Text size="sm" c="dimmed">{req.customerPhone}</Text>
                  
                  <Button 
                    variant="light" 
                    size="xs" 
                    mt="xs"
                    leftSection={<IconMessageCircle size={14} />}
                    onClick={() => router.push(`/dashboard/inbox?conversationId=${req.artifactId}`)}
                    w="fit-content"
                  >
                    {t('webSales.leads.viewConversation')}
                  </Button>
                </Stack>
                
                <Stack gap={4} style={{ flex: 1 }}>
                  <Text size="sm" fw={600} c="dimmed">{t('webSales.approvals.requestDetails')}</Text>
                  <Text fw={500}>{t('webSales.approvals.requestedDiscount')}: <Text span c="danger" fw={700}>{req.requestedDiscount}%</Text></Text>
                  <Text size="sm" mt="xs"><strong>{t('webSales.approvals.aiReason')}:</strong> {req.reason}</Text>
                </Stack>
              </Group>

              {/* Action Buttons */}
              <Group justify="flex-end" mt="lg">
                {counteringId === req.id ? (
                  <Card withBorder style={{ width: '100%' }}>
                    <Stack gap="sm">
                      <Title order={6}>{t('webSales.approvals.counterOffer')}</Title>
                      <Group align="flex-end">
                        <NumberInput
                          label={t('webSales.approvals.counterDiscount')}
                          placeholder={t('webSales.approvals.eg15')}
                          value={counterDiscount}
                          onChange={(val) => setCounterDiscount(typeof val === 'number' ? val : '')}
                          min={0}
                          max={100}
                          required
                          style={{ flex: 1 }}
                        />
                        <TextInput
                          label={t('webSales.approvals.internalReason')}
                          placeholder={t('webSales.approvals.whyCounter')}
                          value={counterReason}
                          onChange={(e) => setCounterReason(e.currentTarget.value)}
                          style={{ flex: 2 }}
                        />
                      </Group>
                      <Group justify="flex-end">
                        <Button variant="default" onClick={() => setCounteringId(null)}>{t('app.cancel')}</Button>
                        <Button color="info" onClick={() => handleCounter(req.id)}>{t('webSales.approvals.sendCounter')}</Button>
                      </Group>
                    </Stack>
                  </Card>
                ) : rejectingId === req.id ? (
                  <Card withBorder style={{ width: '100%' }}>
                    <Stack gap="sm">
                      <Title order={6}>{t('webSales.approvals.rejectRequest')}</Title>
                      <TextInput
                        label={t('webSales.approvals.rejectReason')}
                        placeholder={t('webSales.approvals.whyReject')}
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.currentTarget.value)}
                        required
                      />
                      <Group justify="flex-end">
                        <Button variant="default" onClick={() => setRejectingId(null)}>{t('app.cancel')}</Button>
                        <Button color="danger" onClick={() => handleReject(req.id)}>{t('webSales.approvals.rejectBtn')}</Button>
                      </Group>
                    </Stack>
                  </Card>
                ) : (
                  <>
                    <Button variant="default" leftSection={<IconX size={16} />} onClick={() => setRejectingId(req.id)}>{t('webSales.approvals.reject')}</Button>
                    <Button variant="light" color="info" leftSection={<IconArrowRight size={16} />} onClick={() => setCounteringId(req.id)}>{t('webSales.approvals.counter')}</Button>
                    <Button color="success" leftSection={<IconCheck size={16} />} onClick={() => handleApprove(req.id)}>{t('webSales.approvals.approve')}</Button>
                  </>
                )}
              </Group>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
