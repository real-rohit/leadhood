'use client';
import Link from 'next/link';
import { Anchor, Card, SimpleGrid, Title, Text, Button, Group, Stack } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { WhatsAppInstancesTable } from '@/components/whatsapp/WhatsAppInstancesTable';
import { WhatsAppBalanceCard } from '@/components/whatsapp/WhatsAppBalanceCard';
import { WhatsAppSendSafetyCard } from '@/components/whatsapp/WhatsAppSendSafetyCard';
import { ConnectWhatsAppModal } from '@/components/whatsapp/ConnectWhatsAppModal';
import { PlanLimitNotice, usePlanLimits } from '@/components/billing/PlanLimitNotice';
import { EditWhatsAppModal } from '@/components/whatsapp/EditWhatsAppModal';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useT } from '@/i18n/app';
import { DoItWithAgentButton } from '@/components/browser-playbooks/DoItWithAgentButton';

/** WhatsApp numbers on the Social Media page: a summary, then the numbers table with connect / edit. */
export function WhatsAppChannel({ onOpenStatus }: { onOpenStatus?: () => void }) {
  const organizationId = useAuthStore((s) => s.userProfile?.organizationId);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [reconnectInstance, setReconnectInstance] = useState<any>(null);
  const [selectedEditInstance, setSelectedEditInstance] = useState<any>(null);
  const { hasPermission } = usePermissions();
  const [refreshKey, setRefreshKey] = useState(0);
  const { t } = useT();
  const { data: planLimits, refetch: refetchPlanLimits } = usePlanLimits();
  // Setup helper "Connect WhatsApp Cloud API (Meta popup)" links here with ?connect=meta.
  useEffect(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('connect') === 'meta') setIsModalOpen(true);
  }, []);

  const { data: instances = [] } = useQuery({
    queryKey: ['whatsapp-instances', organizationId],
    queryFn: () => api.get<any[]>(`/organizations/${organizationId}/whatsapp-instances`),
    enabled: Boolean(organizationId),
  });
  const connected = instances.filter((i) => i.status === 'CONNECTED').length;
  const aiOn = instances.filter((i) => i.purpose !== 'status_only' && (i.aiMode || 'active') === 'active').length;
  const statusOnly = instances.filter((i) => i.purpose === 'status_only').length;
  const stats = [
    { label: t('webMore.social.wa.numbers'), value: instances.length },
    { label: t('webMore.social.wa.connected'), value: `${connected} / ${instances.length}`, warn: connected < instances.length },
    { label: t('webMore.social.wa.aiOn'), value: aiOn },
    { label: t('webMore.social.wa.statusOnly'), value: statusOnly },
  ];

  if (!hasPermission(Permission.MANAGE_SETTINGS)) {
    return <div>{t('app.noPermission')}</div>;
  }

  const handleReconnect = (instance: any) => {
    setReconnectInstance(instance);
    setIsModalOpen(true);
  };

  const handleEdit = (instance: any) => {
    setSelectedEditInstance(instance);
    setIsEditModalOpen(true);
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <div>
          <Title order={3}>{t('webSettings.whatsapp.title')}</Title>
          <Text c="dimmed" size="sm">{t('webSettings.whatsapp.subtitle')}</Text>
        </div>
        <Group gap="xs">
        <DoItWithAgentButton size="sm" playbooks={['evolution_qr', 'meta_embedded', 'meta_own_app']} />
        <Button 
          leftSection={<IconPlus size={16} />} 
          disabled={planLimits ? !planLimits.canAddWhatsappNumber : false}
          onClick={() => {
            setReconnectInstance(null);
            setIsModalOpen(true);
          }}
        >
          {t('webSettings.whatsapp.connect')}
        </Button>
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        {stats.map((x) => (
          <Card key={x.label} withBorder radius="md" p="sm">
            <Text size="xs" c="dimmed">{x.label}</Text>
            <Text fw={700} size="xl" c={x.warn ? 'danger' : undefined}>{x.value}</Text>
          </Card>
        ))}
      </SimpleGrid>

      <Text size="sm" c="dimmed">
        {t('webMore.social.wa.help')}{' '}
        {onOpenStatus && (
          <Anchor component="button" type="button" size="sm" onClick={onOpenStatus}>
            {t('webMore.social.wa.statusLink')}
          </Anchor>
        )}
        {' · '}
        <Anchor component={Link} href="/dashboard/ai-orchestration" size="sm">
          {t('webMore.social.wa.followupsLink')}
        </Anchor>
      </Text>

      <PlanLimitNotice kind="whatsappNumbers" info={planLimits} />

      <WhatsAppBalanceCard />

      <WhatsAppInstancesTable 
        key={refreshKey} 
        onReconnect={handleReconnect}
        onEdit={handleEdit}
      />

      <WhatsAppSendSafetyCard />

      <ConnectWhatsAppModal
        opened={isModalOpen}
        reconnectInstance={reconnectInstance}
        onClose={() => {
          setIsModalOpen(false);
          setReconnectInstance(null);
          setRefreshKey(k => k + 1);
          void refetchPlanLimits();
        }}
      />

      <EditWhatsAppModal
        opened={isEditModalOpen}
        instance={selectedEditInstance}
        onClose={() => {
          setIsEditModalOpen(false);
          setSelectedEditInstance(null);
          setRefreshKey(k => k + 1);
        }}
      />
    </Stack>
  );
}
