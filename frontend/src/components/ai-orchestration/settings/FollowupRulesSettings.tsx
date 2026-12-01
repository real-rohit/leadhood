'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState, useEffect } from 'react';
import {
  Title, Text, Stack, Card, Button, Group, Badge, Modal, TextInput,
  Select, NumberInput, Textarea, Switch, ActionIcon, Table, Loader, Center
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconEdit, IconTrash, IconRobot, IconClock, IconActivity } from '@tabler/icons-react';
import api from '@/utils/api';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { AiMagicBox } from './AiMagicBox';
import { useT } from '@/i18n/app';

dayjs.extend(relativeTime);

export default function FollowupRulesPage() {
  const { t } = useT();
  const [rules, setRules] = useState<any[]>([]);
  const [aiFollowups, setAiFollowups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpened, setModalOpened] = useState(false);
  const [editingRule, setEditingRule] = useState<any>(null);
  const [testCount, setTestCount] = useState<number | null>(null);
  const [testSample, setTestSample] = useState<{ id: string; name: string }[]>([]);

  const form = useForm({
    initialValues: {
      ruleName: '',
      triggerCondition: 'stage_change',
      triggerValue: {},
      delayHours: 24,
      messageTemplate: '',
      aiAssisted: true,
      isActive: true,
      priority: 50,
    },
    validate: {
      ruleName: (val) => (val ? null : t('webAi.followupRules.nameRequired')),
    },
  });

  const fetchData = async () => {
    setLoading(true);
    try {
      const [rulesRes, followupsRes] = await Promise.all([
        api.get('/v1/followups/rules'),
        api.get('/v1/followups?view=all')
      ]);
      setRules(rulesRes as any[]);
      
      const pendingAi = (followupsRes as any[]).filter(
        f => (f.type === 'ai_initiated' || f.type === 'rule_triggered') && f.status === 'scheduled'
      );
      setAiFollowups(pendingAi);
    } catch {
      notifications.show({ title: t('webAi.followupRules.error'), message: t('app.loadFailed'), color: 'danger' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const openModal = (rule?: any) => {
    if (rule) {
      setEditingRule(rule);
      form.setValues({
        ruleName: rule.ruleName,
        triggerCondition: rule.triggerCondition,
        triggerValue: rule.triggerValue || {},
        delayHours: rule.delayHours,
        messageTemplate: rule.messageTemplate || '',
        aiAssisted: rule.aiAssisted,
        isActive: rule.isActive,
        priority: rule.priority,
      });
    } else {
      setEditingRule(null);
      form.reset();
    }
    setTestCount(null);
    setTestSample([]);
    setModalOpened(true);
  };

  const saveRule = async (values: typeof form.values) => {
    try {
      if (editingRule) {
        await api.put(`/v1/followups/rules/${editingRule.id}`, values);
        notifications.show({ title: t('webAi.followupRules.success'), message: t('webAi.followupRules.updated'), color: 'success' });
      } else {
        await api.post('/v1/followups/rules', values);
        notifications.show({ title: t('webAi.followupRules.success'), message: t('webAi.followupRules.created'), color: 'success' });
      }
      setModalOpened(false);
      fetchData();
    } catch {
      notifications.show({ title: t('webAi.followupRules.error'), message: t('webAi.followupRules.saveFailed'), color: 'danger' });
    }
  };

  const deleteRule = async (id: string) => {
    if (!(await askConfirm(t('webAi.followupRules.confirmDelete'), { danger: true }))) return;
    try {
      await api.delete(`/v1/followups/rules/${id}`);
      notifications.show({ title: t('webAi.followupRules.success'), message: t('webAi.followupRules.deleted'), color: 'neutral' });
      fetchData();
    } catch {
      notifications.show({ title: t('webAi.followupRules.error'), message: t('webAi.followupRules.deleteFailed'), color: 'danger' });
    }
  };

  const handleTestRule = async () => {
    try {
      const res: any = await api.post('/v1/followups/rules/test', {
        condition: form.values.triggerCondition,
        value: form.values.triggerValue,
        delayHours: form.values.delayHours,
      });
      setTestCount(res.count);
      setTestSample(Array.isArray(res.sample) ? res.sample : []);
    } catch {
      notifications.show({ title: t('webAi.followupRules.error'), message: t('webAi.followupRules.testFailed'), color: 'danger' });
    }
  };

  const handleAIFollowupAction = async (id: string, action: string) => {
    try {
      if (action === 'approve') {
        await api.post(`/v1/followups/${id}/complete`, { outcome: 'Approved AI Follow-up' });
        notifications.show({ title: t('webAi.followupRules.sent'), message: t('webAi.followupRules.aiSent'), color: 'success' });
      } else if (action === 'cancel') {
        await api.delete(`/v1/followups/${id}`);
        notifications.show({ title: t('webAi.followupRules.cancelled'), message: t('webAi.followupRules.aiCancelled'), color: 'neutral' });
      }
      fetchData();
    } catch {
      notifications.show({ title: t('webAi.followupRules.error'), message: t('app.failed'), color: 'danger' });
    }
  };

  if (loading) {
    return <Center h={400}><Loader /></Center>;
  }

  return (
    <Stack gap="xl">
      <div>
        <Title order={2}>{t('webAi.followupRules.title')}</Title>
        <Text c="dimmed">{t('webAi.followupRules.intro')}</Text>
      </div>

      <Stack gap="md">
        <Group justify="space-between">
          <Title order={4}>{t('webAi.followupRules.activeTitle')}</Title>
          <Button leftSection={<IconPlus size={16} />} onClick={() => openModal()} size="sm">
            {t('webAi.followupRules.addRule')}
          </Button>
        </Group>

        <Card withBorder radius="md" p={0} className="glass-panel">
          <Table verticalSpacing="sm" striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webAi.followupRules.ruleName')}</Table.Th>
                <Table.Th>{t('webAi.followupRules.trigger')}</Table.Th>
                <Table.Th>{t('webAi.followupRules.delay')}</Table.Th>
                <Table.Th>{t('webAi.followupRules.aiAssisted')}</Table.Th>
                <Table.Th>{t('app.status')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rules.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={6} ta="center" py="xl" c="dimmed">{t('webAi.followupRules.noRules')}</Table.Td>
                </Table.Tr>
              ) : rules.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td fw={500}>{r.ruleName}</Table.Td>
                  <Table.Td>
                    <Badge variant="light" color="info">{r.triggerCondition}</Badge>
                  </Table.Td>
                  <Table.Td>{t('webAi.followupRules.hours', { n: r.delayHours })}</Table.Td>
                  <Table.Td>
                    {r.aiAssisted ? <Badge color="primary" leftSection={<IconRobot size={10} />}>{t('app.yes')}</Badge> : t('app.no')}
                  </Table.Td>
                  <Table.Td>
                    {!r.isActive ? (
                      <Badge color="neutral">{t('webAi.followupRules.inactive')}</Badge>
                    ) : r.triggerCondition === 'custom_ai' ? (
                      <Badge color="info">{t('webAi.followupRules.aiDecides')}</Badge>
                    ) : r.liveSince ? (
                      <Badge color="success" title={dayjs(r.liveSince).format('D MMM YYYY, h:mm A')}>
                        {t('webAi.followupRules.runningSince', { when: dayjs(r.liveSince).fromNow() })}
                      </Badge>
                    ) : (
                      <Badge color="warning" title={t('webAi.followupRules.notRunningHelp')}>
                        {t('webAi.followupRules.notRunning')}
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end">
                      <ActionIcon variant="subtle" color="info" onClick={() => openModal(r)}>
                        <IconEdit size={16} />
                      </ActionIcon>
                      <ActionIcon variant="subtle" color="danger" onClick={() => deleteRule(r.id)}>
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      </Stack>

      <Stack gap="md">
        <Title order={4}>{t('webAi.followupRules.aiTitle')}</Title>
        <Text size="sm" c="dimmed">{t('webAi.followupRules.aiIntro')}</Text>
        
        {aiFollowups.length === 0 ? (
          <Card withBorder radius="md" p="xl" className="glass-panel" ta="center">
            <IconClock size={32} style={{ opacity: 0.3 }} />
            <Text c="dimmed" mt="sm">{t('webAi.followupRules.aiEmpty')}</Text>
          </Card>
        ) : (
          <Stack gap="sm">
            {aiFollowups.map(f => (
              <Card key={f.id} withBorder radius="md" p="md" className="glass-panel">
                <Group justify="space-between" align="flex-start">
                  <Stack gap="xs" style={{ flex: 1 }}>
                    <Group gap="sm">
                      <Badge color="primary" leftSection={<IconRobot size={12} />}>{t('webAi.followupRules.aiPlanned')}</Badge>
                      <Text size="xs" fw={600} c="dimmed">{t('webAi.followupRules.due', { when: dayjs(f.dueAt).format('MMM D, h:mm A'), ago: dayjs(f.dueAt).fromNow() })}</Text>
                    </Group>
                    <Title order={5}>{f.subject}</Title>
                    {f.plannedMessage && (
                      <Text size="sm" c="dimmed" style={{ fontStyle: 'italic' }}>"{f.plannedMessage}"</Text>
                    )}
                    {f.aiRationale && (
                      <Text size="xs" c="primary.4">💡 {t('webAi.followupRules.why', { reason: f.aiRationale })}</Text>
                    )}
                  </Stack>
                  <Stack gap="xs">
                    <Button size="xs" color="success" onClick={() => handleAIFollowupAction(f.id, 'approve')}>{t('webAi.followupRules.approveSend')}</Button>
                    <Button size="xs" variant="default" onClick={() => notifications.show({ title: t('webAi.followupRules.info'), message: t('webAi.followupRules.editSoon'), color: 'info' })}>{t('webAi.followupRules.editMessage')}</Button>
                    <Button size="xs" variant="subtle" color="danger" onClick={() => handleAIFollowupAction(f.id, 'cancel')}>{t('app.cancel')}</Button>
                  </Stack>
                </Group>
              </Card>
            ))}
          </Stack>
        )}
      </Stack>

      <Modal opened={modalOpened} onClose={() => setModalOpened(false)} title={editingRule ? t('webAi.followupRules.editTitle') : t('webAi.followupRules.createTitle')} size="lg">
        <AiMagicBox 
          type="followup"
          placeholder={t('webAi.followupRules.magicPlaceholder')}
          onGenerated={(data: any) => {
            form.setValues({
              ruleName: data.ruleName || form.values.ruleName,
              triggerCondition: data.triggerCondition || form.values.triggerCondition,
              delayHours: data.delayHours || form.values.delayHours,
              messageTemplate: data.messageTemplate || form.values.messageTemplate,
            });
          }}
        />
        <form onSubmit={form.onSubmit(saveRule)}>
          <Stack gap="md">
            <TextInput label={t('webAi.followupRules.ruleName')} placeholder={t('webAi.followupRules.ruleNamePlaceholder')} {...form.getInputProps('ruleName')} withAsterisk />
            
            <Select
              label={t('webAi.followupRules.triggerCondition')}
              data={[
                { value: 'stage_change', label: t('webAi.followupRules.trStage') },
                { value: 'buying_signal', label: t('webAi.followupRules.trSignal') },
                { value: 'no_reply', label: t('webAi.followupRules.trNoReply') },
                { value: 'proposal_sent', label: t('webAi.followupRules.trProposal') },
                { value: 'custom_ai', label: t('webAi.followupRules.trCustom') }
              ]}
              {...form.getInputProps('triggerCondition')}
            />

            <NumberInput label={t('webAi.followupRules.delayHours')} min={0} {...form.getInputProps('delayHours')} />

            <Textarea 
              label={t('webAi.followupRules.messageTemplate')}
              placeholder={t('webAi.followupRules.templatePlaceholder', { name: '{{customerName}}' })}
              minRows={3} 
              {...form.getInputProps('messageTemplate')} 
              description={t('webAi.followupRules.variables', { vars: '{{customerName}}, {{agentName}}, {{productInterest}}' })}
            />

            <Switch label={t('webAi.followupRules.aiCustomize')} {...form.getInputProps('aiAssisted', { type: 'checkbox' })} />
            <Switch
              label={t('webAi.followupRules.ruleActive')}
              description={t('webAi.followupRules.activeHelp')}
              {...form.getInputProps('isActive', { type: 'checkbox' })}
            />

            <Group justify="space-between" mt="xl">
              <Button variant="light" color="info" onClick={handleTestRule}>
                {t('webAi.followupRules.testRule')}
              </Button>
              <Group>
                <Button variant="default" onClick={() => setModalOpened(false)}>{t('app.cancel')}</Button>
                <Button type="submit">{t('webAi.followupRules.saveRule')}</Button>
              </Group>
            </Group>

            {testCount !== null && (
              <Text size="sm" c="success" mt="sm">
                <IconActivity size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {form.values.triggerCondition === 'custom_ai'
                  ? t('webAi.followupRules.customAiNote')
                  : t('webAi.followupRules.testMatch', { n: testCount })}
              </Text>
            )}
            {testSample.length > 0 && (
              <Text size="xs" c="dimmed">
                {t('webAi.followupRules.testSample', { names: testSample.map((l) => l.name).join(', ') })}
              </Text>
            )}
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}
