'use client';

import '@/components/assistant/employees/employees.css';
import { useState } from 'react';
import { Alert, Anchor, Badge, Box, Button, Card, Group, Loader, Menu, Modal, SimpleGrid, Stack, Tabs, Text, Title, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconLock, IconMessageCircle, IconPencil, IconPlayerPause, IconPlayerPlay, IconPlus, IconRun, IconSettings, IconTrash } from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppKey } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import {
  AiEmployeesService,
  EMPLOYEE_KEYS,
  type AiEmployee,
  type EmployeeCard,
  type EmployeeDutyKind,
  type EmployeeSetupInput,
  type EmployeeTemplate,
} from '@/services/ai-employees.service';
import { agoLabel } from '@/components/assistant/brain/brainFormat';
import { useMotionMs } from '@/components/assistant/motion';
import { EmployeeAvatar } from '@/components/assistant/employees/EmployeeAvatar';
import { EmployeeFormModal } from '@/components/assistant/employees/EmployeeForm';
import { EmployeeThreadDrawer } from '@/components/assistant/employees/EmployeeThread';
import { ApprovalsInbox } from '@/components/assistant/employees/v2/ApprovalsInbox';
import { EmployeeDetailDrawer } from '@/components/assistant/employees/v2/EmployeeDetailDrawer';
import { DailyReport } from '@/components/assistant/employees/v2/DailyReport';
import { HireWizard } from '@/components/assistant/employees/v2/HireWizard';
import { SendGuardPanel } from '@/components/assistant/employees/v2/SendGuardPanel';
import { StopAllButton } from '@/components/assistant/employees/v2/StopAllButton';
import { daysLeft, useV2Status } from '@/components/assistant/employees/v2/v2Util';
import { AiEmployeesV2Service, V2_KEYS } from '@/services/ai-employees-v2.service';
import { EmployeeHealthNote } from '@/components/assistant/employees/EmployeeHealthNote';
import { employeeHealth } from '@/components/assistant/employees/employeeHealth';
import { useEmployeeRoster } from '@/components/desktop/employees/useEmployeeRoster';

const ONE_OFF: EmployeeDutyKind[] = ['check_in', 'audit', 'report'];
const cardOf = (e: AiEmployee): EmployeeCard => ({ id: e.id, name: e.name, title: e.title, avatar: e.avatar, status: e.status, relation: 'boss', unread: 0, lastText: '', lastAt: null });

/**
 * Settings → AI Employees (docs/ai-agent/brief-and-ai-employees-spec.md, Part B): hire from a
 * template, edit, pause, delete, run a duty now, spend and the last report. Owner / admin
 * (super admin viewing a tenant acts as owner).
 */
export default function AiEmployeesPage() {
  const { t, locale } = useT();
  const { spent: creditSpent, cap: creditCap } = useCreditText();
  const qc = useQueryClient();
  const modalMs = useMotionMs('standard');
  const { userProfile } = useAuthStore();
  const canManage = !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(userProfile?.role ?? '');
  const me = userProfile?.id ?? '';

  const list = useQuery({ queryKey: EMPLOYEE_KEYS.list, queryFn: () => AiEmployeesService.list(), enabled: canManage });
  const options = useQuery({ queryKey: EMPLOYEE_KEYS.templates, queryFn: () => AiEmployeesService.templates(), enabled: canManage, staleTime: 10 * 60_000 });
  const people = useQuery({ queryKey: EMPLOYEE_KEYS.people, queryFn: () => AiEmployeesService.people(), enabled: canManage, staleTime: 60_000 });

  const [picking, setPicking] = useState(false);
  const [template, setTemplate] = useState<EmployeeTemplate | null>(null);
  const [editing, setEditing] = useState<AiEmployee | null>(null);
  const [deleting, setDeleting] = useState<AiEmployee | null>(null);
  const [chat, setChat] = useState<EmployeeCard | null>(null);
  const [chatWith, setChatWith] = useState<{ userId: string; name: string } | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  // AI Employees v2 (behind the Super Admin switch): hire wizard, detail tabs, Approvals, Stop all.
  const { status: v2, on: v2On } = useV2Status(canManage);
  const summaries = useQuery({ queryKey: V2_KEYS.summaries, queryFn: () => AiEmployeesV2Service.summaries(), enabled: canManage && v2On, refetchInterval: 60_000 });
  const v2Of = (id: string) => summaries.data?.employees.find((x) => x.id === id) ?? null;
  const pendingTotal = (summaries.data?.employees ?? []).reduce((n, x) => n + x.pendingHolds, 0);
  const [hiring, setHiring] = useState(false);
  const [detail, setDetail] = useState<AiEmployee | null>(null);
  const [pageTab, setPageTab] = useState<string | null>('team');
  // Each employee's last runs (same queries as the desktop roster): why it is not working + its fix.
  const roster = useEmployeeRoster(canManage);
  const healthOf = (e: AiEmployee) => {
    const r = roster.entries.find((x) => x.employee.id === e.id);
    return employeeHealth(e, v2Of(e.id), r?.runs ?? []);
  };

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.list });
    void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.team });
  };
  const fail = (err: unknown) => notifications.show({ color: 'danger', message: t('webEmployees.failed', { reason: err instanceof Error ? err.message : String(err) }) });

  const save = useMutation({
    mutationFn: (input: EmployeeSetupInput) => (editing ? AiEmployeesService.update(editing.id, input) : AiEmployeesService.create(input)),
    onSuccess: (saved) => {
      notifications.show({ color: 'success', message: editing ? t('webEmployees.saved') : t('webEmployees.hired', { name: saved.name }) });
      setEditing(null);
      setTemplate(null);
      refresh();
    },
    onError: fail,
  });
  const toggle = useMutation({
    mutationFn: (e: AiEmployee) => (e.status === 'paused' ? AiEmployeesService.resume(e.id) : AiEmployeesService.pause(e.id)),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webEmployees.saved') });
      refresh();
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (e: AiEmployee) => AiEmployeesService.remove(e.id),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webEmployees.deleted') });
      setDeleting(null);
      refresh();
    },
    onError: fail,
  });

  const runNow = async (e: AiEmployee, which: { dutyId?: string; kind?: EmployeeDutyKind }) => {
    setRunningId(e.id);
    notifications.show({ id: `run-${e.id}`, loading: true, autoClose: false, message: t('webEmployees.run.started') });
    try {
      const { run } = await AiEmployeesService.run(e.id, which);
      const message =
        run.status === 'failed'
          ? t('webEmployees.run.failed', { reason: run.error ?? '' })
          : run.status === 'budget'
            ? t('webEmployees.run.budget')
            : run.status === 'queued' || run.status === 'running'
              ? t('webEmployees.run.queued')
              : t('webEmployees.run.done', { summary: run.outcome.summary ?? '' });
      const ok = run.status === 'done' || run.status === 'queued' || run.status === 'running';
      notifications.update({ id: `run-${e.id}`, loading: false, autoClose: 6000, color: ok ? 'success' : 'warning', message });
      refresh();
    } catch (err) {
      notifications.update({ id: `run-${e.id}`, loading: false, autoClose: 6000, color: 'danger', message: t('webEmployees.run.failed', { reason: err instanceof Error ? err.message : String(err) }) });
    } finally {
      setRunningId(null);
    }
  };

  if (!canManage) {
    return (
      <Alert color="warning" icon={<IconLock size={16} />}>
        {t('webEmployees.page.ownerOnly')}
      </Alert>
    );
  }

  // The extension's own panel employees (WS8) are not staff: never listed (R5).
  const employees = (list.data?.employees ?? []).filter((e) => e.template !== 'browser_panel');
  const dutyLine = (e: AiEmployee) =>
    e.duties.length
      ? e.duties
          .map((d) => `${t(`webEmployees.duty.${d.kind}` as AppKey)} ${d.at}${d.on ? '' : ` (${t('webEmployees.status.paused')})`}`)
          .join(' · ')
      : t('webEmployees.card.noDuties');

  return (
    <Stack gap="lg" maw={980}>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <Box maw={560}>
          <Title order={3}>{t('webEmployees.page.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webEmployees.page.subtitle')}
          </Text>
        </Box>
        <Group gap="sm" wrap="nowrap">
          <StopAllButton />
          <Button leftSection={<IconPlus size={16} />} onClick={() => (v2On ? setHiring(true) : setPicking(true))}>
            {t('webEmployees.hire')}
          </Button>
        </Group>
      </Group>

      {v2On ? (
        <Tabs value={pageTab} onChange={setPageTab}>
          <Tabs.List>
            <Tabs.Tab value="team">{t('webEmployeesV2.page.team')}</Tabs.Tab>
            <Tabs.Tab value="approvals">
              {t('webEmployeesV2.tab.approvals')}
              {pendingTotal ? ` (${pendingTotal})` : ''}
            </Tabs.Tab>
            <Tabs.Tab value="report">{t('webEmployeesV2.page.report')}</Tabs.Tab>
            <Tabs.Tab value="guard">{t('webEmployeesV2.page.guard')}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="approvals" pt="md">
            <ApprovalsInbox />
          </Tabs.Panel>
          <Tabs.Panel value="report" pt="md">
            <DailyReport />
          </Tabs.Panel>
          <Tabs.Panel value="guard" pt="md">
            <SendGuardPanel isOwner={!!v2?.isOwner} />
          </Tabs.Panel>
        </Tabs>
      ) : null}

      {v2On && pageTab !== 'team' ? null : list.isLoading ? (
        <Group justify="center" py="xl">
          <Loader size="sm" type="dots" />
        </Group>
      ) : list.isError ? (
        <Alert color="danger">{t('webEmployees.page.loadFailed')}</Alert>
      ) : !employees.length ? (
        <Card withBorder radius="md" padding="lg">
          <Text size="sm" c="dimmed">
            {t('webEmployees.page.empty')}
          </Text>
        </Card>
      ) : (
        employees.map((e) => {
          const isBoss = e.reportsTo.some((r) => r.userId === me);
          return (
            <Card key={e.id} withBorder radius="md" padding="md">
              <Stack gap="sm">
                <Group justify="space-between" wrap="wrap" align="flex-start" gap="sm">
                  <Group gap="sm" wrap="nowrap">
                    <EmployeeAvatar avatar={e.avatar} size={44} paused={e.status === 'paused'} />
                    <div>
                      <Group gap={8}>
                        <Text fw={600}>{e.name}</Text>
                        <Badge size="sm" variant="light" color={e.status === 'paused' ? 'neutral' : 'success'}>
                          {t(e.status === 'paused' ? 'webEmployees.status.paused' : 'webEmployees.status.active')}
                        </Badge>
                        {v2On && v2Of(e.id)?.phase === 'shadow' ? (
                          <Badge size="sm" variant="light" color="info">
                            {t('webEmployeesV2.phase.shadow', { n: daysLeft(v2Of(e.id)?.shadowUntil) })}
                          </Badge>
                        ) : v2On && v2Of(e.id)?.phase === 'live' ? (
                          <Badge size="sm" variant="light" color="success">
                            {t('webEmployeesV2.phase.live')}
                          </Badge>
                        ) : null}
                        {v2On && v2Of(e.id)?.pendingHolds ? (
                          <Badge size="sm" variant="filled" color="warning">
                            {t('webEmployeesV2.waiting', { n: v2Of(e.id)?.pendingHolds ?? 0 })}
                          </Badge>
                        ) : null}
                      </Group>
                      <Text size="sm" c="dimmed">
                        {e.title}
                      </Text>
                    </div>
                  </Group>
                  <Group gap={6} wrap="wrap" justify="flex-end">
                    {isBoss ? (
                      <Button
                        size="compact-sm"
                        variant="light"
                        leftSection={<IconMessageCircle size={14} />}
                        onClick={() => {
                          setChatWith(null);
                          setChat(cardOf(e));
                        }}
                      >
                        {t('webEmployees.action.openChat')}
                      </Button>
                    ) : null}
                    <Menu position="bottom-end" withinPortal>
                      <Menu.Target>
                        <Button size="compact-sm" variant="light" leftSection={<IconRun size={14} />} loading={runningId === e.id} disabled={e.status === 'paused'}>
                          {t('webEmployees.action.runNow')}
                        </Button>
                      </Menu.Target>
                      <Menu.Dropdown>
                        {e.duties.map((d) => (
                          <Menu.Item key={d.id} onClick={() => void runNow(e, { dutyId: d.id })}>
                            {t(`webEmployees.duty.${d.kind}` as AppKey)} · {d.at}
                            {d.kind === 'task' && d.text ? ` · ${d.text.slice(0, 40)}` : ''}
                          </Menu.Item>
                        ))}
                        {e.duties.length ? <Menu.Divider /> : null}
                        <Menu.Label>{t('webEmployees.run.oneOff')}</Menu.Label>
                        {ONE_OFF.map((k) => (
                          <Menu.Item key={k} onClick={() => void runNow(e, { kind: k })}>
                            {t(`webEmployees.duty.${k}` as AppKey)}
                          </Menu.Item>
                        ))}
                      </Menu.Dropdown>
                    </Menu>
                    {v2On ? (
                      <Button size="compact-sm" variant="light" leftSection={<IconSettings size={14} />} onClick={() => setDetail(e)}>
                        {t('webEmployeesV2.open')}
                      </Button>
                    ) : null}
                    <Button size="compact-sm" variant="default" leftSection={<IconPencil size={14} />} onClick={() => setEditing(e)}>
                      {t('webEmployees.action.edit')}
                    </Button>
                    <Button
                      size="compact-sm"
                      variant="default"
                      leftSection={e.status === 'paused' ? <IconPlayerPlay size={14} /> : <IconPlayerPause size={14} />}
                      loading={toggle.isPending && toggle.variables?.id === e.id}
                      onClick={() => toggle.mutate(e)}
                    >
                      {t(e.status === 'paused' ? 'webEmployees.action.resume' : 'webEmployees.action.pause')}
                    </Button>
                    <Button size="compact-sm" variant="subtle" color="danger" leftSection={<IconTrash size={14} />} onClick={() => setDeleting(e)}>
                      {t('webEmployees.action.delete')}
                    </Button>
                  </Group>
                </Group>

                <EmployeeHealthNote
                  employee={e}
                  health={healthOf(e)}
                  onFix={{
                    approve: () => setPageTab('approvals'),
                    budget: () => setEditing(e),
                    open_runs: () => (v2On ? setDetail(e) : setEditing(e)),
                    run_now: () => void runNow(e, e.duties.find((d) => d.on) ? { dutyId: e.duties.find((d) => d.on)!.id } : {}),
                  }}
                />

                <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                  <div>
                    <Text size="xs" c="dimmed" fw={600}>
                      {t('webEmployees.card.reportsTo')}
                    </Text>
                    <Text size="sm">{e.reportsTo.map((r) => r.name).filter(Boolean).join(', ') || t('webEmployees.card.nobody')}</Text>
                  </div>
                  <div>
                    <Text size="xs" c="dimmed" fw={600}>
                      {t('webEmployees.card.watches')}
                    </Text>
                    {!e.watched.length ? (
                      <Text size="sm">{t('webEmployees.card.nobody')}</Text>
                    ) : isBoss ? (
                      // Its boss may read its chat with each member it looks after.
                      <Group gap={6}>
                        {e.watched.map((w) => (
                          <Anchor
                            key={w.userId}
                            component="button"
                            type="button"
                            size="sm"
                            aria-label={t('webEmployees.card.readChat', { name: w.name })}
                            onClick={() => {
                              setChatWith(w);
                              setChat(cardOf(e));
                            }}
                          >
                            {w.name}
                          </Anchor>
                        ))}
                      </Group>
                    ) : (
                      <Text size="sm">{e.watched.map((r) => r.name).filter(Boolean).join(', ')}</Text>
                    )}
                  </div>
                  <div>
                    <Text size="xs" c="dimmed" fw={600}>
                      {t('webEmployees.card.duties')}
                    </Text>
                    <Text size="sm">{dutyLine(e)}</Text>
                  </div>
                </SimpleGrid>

                <Text size="xs" c="dimmed">
                  {t('webEmployees.card.spend', { today: creditSpent(e.spendTodayUsd), week: creditSpent(e.spendWeekUsd), cap: creditCap(e.dailyBudgetUsd) })}
                  {' · '}
                  {e.lastRunAt ? t('webEmployees.card.lastRun', { when: agoLabel(e.lastRunAt, locale, t) }) : t('webEmployees.card.neverRan')}
                </Text>

                <div className="vq-emp-list">
                  <Text size="xs" c="dimmed" fw={600}>
                    {t('webEmployees.card.lastReport')}
                    {e.lastReportAt && e.lastReport ? ` · ${agoLabel(e.lastReportAt, locale, t)}` : ''}
                  </Text>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                    {e.lastReport
                      ? e.lastReport
                      : e.lastReportAt
                        ? t('webEmployees.card.reportPrivate', { when: agoLabel(e.lastReportAt, locale, t) })
                        : t('webEmployees.card.noReport')}
                  </Text>
                </div>
              </Stack>
            </Card>
          );
        })
      )}

      {/* Hire: pick a template, then the form. */}
      <Modal opened={picking} onClose={() => setPicking(false)} title={t('webEmployees.hire.pick')} transitionProps={{ duration: modalMs }}>
        <Stack gap="sm">
          {(options.data?.templates ?? []).map((tpl) => (
            <UnstyledButton
              key={tpl.key}
              className="vq-emp-list"
              onClick={() => {
                setTemplate(tpl);
                setPicking(false);
              }}
            >
              <Group gap="sm" wrap="nowrap">
                <EmployeeAvatar avatar={tpl.avatar} />
                <div>
                  <Text fw={600} size="sm">
                    {t(`webEmployees.template.${tpl.key}` as AppKey)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t(`webEmployees.template.${tpl.key}.help` as AppKey)}
                  </Text>
                </div>
              </Group>
            </UnstyledButton>
          ))}
        </Stack>
      </Modal>

      <EmployeeFormModal
        opened={Boolean(editing) || Boolean(template)}
        onClose={() => {
          setEditing(null);
          setTemplate(null);
        }}
        employee={editing}
        template={template}
        options={options.data}
        people={people.data}
        me={me}
        saving={save.isPending}
        onSave={(input) => save.mutate(input)}
      />

      <Modal opened={Boolean(deleting)} onClose={() => setDeleting(null)} title={t('webEmployees.delete.title', { name: deleting?.name ?? '' })} transitionProps={{ duration: modalMs }}>
        <Stack gap="md">
          <Text size="sm">{t('webEmployees.delete.body')}</Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => setDeleting(null)}>
              {t('webEmployees.cancel')}
            </Button>
            <Button color="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>
              {t('webEmployees.delete.confirm')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {v2On ? (
        <>
          <HireWizard
            opened={hiring}
            onClose={() => setHiring(false)}
            onHired={(name) => {
              notifications.show({ color: 'success', message: t('webEmployeesV2.hire.done', { name }) });
              refresh();
              void qc.invalidateQueries({ queryKey: V2_KEYS.summaries });
            }}
            people={people.data}
            me={me}
            isOwner={!!v2?.isOwner}
            actLikeMeLive={!!v2?.actLikeMeLive}
          />
          <EmployeeDetailDrawer
            employee={detail}
            summary={detail ? v2Of(detail.id) : null}
            opened={Boolean(detail)}
            onClose={() => setDetail(null)}
            isOwner={!!v2?.isOwner}
            canManage={canManage}
          />
        </>
      ) : null}

      <EmployeeThreadDrawer employee={chat} opened={Boolean(chat)} onClose={() => setChat(null)} withUser={chatWith} />
    </Stack>
  );
}
