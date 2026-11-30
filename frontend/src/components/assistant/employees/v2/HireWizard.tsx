'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Modal, MultiSelect, Select, SimpleGrid, Stack, Stepper, Switch, Text, TextInput, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery } from '@tanstack/react-query';
import { IconLock } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useMotionMs } from '@/components/assistant/motion';
import type { EmployeePeople } from '@/services/ai-employees.service';
import { AiEmployeesV2Service, SKILL_ROLES, TOOL_PACK_KEYS, V2_KEYS, type EmployeeRole, type PresetKey, type ToolPackKey } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';

const ROLES: EmployeeRole[] = ['sales_supervisor', 'followup_desk', 'quality_auditor', 'order_desk', ...SKILL_ROLES];
/** Roles that come with a superpower (new skills on tools Leadhood already has): shown with a badge. */
const SKILL_ROLE_SET = new Set<EmployeeRole>(SKILL_ROLES);
const PRESETS: PresetKey[] = ['watcher', 'assistant', 'manager', 'bot_quality', 'act_like_me'];

/**
 * Hire (plan §2 "Hiring"): role → reports to / looks after → preset → a plain sentence with the
 * last 7 days preview. It starts in probation (7 days in shadow). "Act like me" stays owner only,
 * with a typed confirmation, and locked until P5.
 */
export function HireWizard({
  opened,
  onClose,
  onHired,
  people,
  me,
  isOwner,
  actLikeMeLive,
  prefill,
}: {
  opened: boolean;
  onClose: () => void;
  onHired: (name: string) => void;
  people?: EmployeePeople;
  me: string;
  isOwner: boolean;
  actLikeMeLive: boolean;
  /** Picked in advance (e.g. "hire an employee who follows up on cold leads" in the agent chat); the owner still confirms every step. */
  prefill?: { role?: EmployeeRole; name?: string | null } | null;
}) {
  const { t } = useT();
  const ms = useMotionMs('standard');
  const [step, setStep] = useState(0);
  const [role, setRole] = useState<EmployeeRole>('sales_supervisor');
  const [name, setName] = useState('');
  const [reportsTo, setReportsTo] = useState<string[]>([me]);
  const [watches, setWatches] = useState<string[]>([]);
  const [teams, setTeams] = useState<string[]>([]);
  const [sponsor, setSponsor] = useState<string>(me);
  const [preset, setPreset] = useState<PresetKey>('assistant');
  const [confirmText, setConfirmText] = useState('');
  const [aiBotChats, setAiBotChats] = useState(false);
  const [toolPack, setToolPack] = useState<ToolPackKey | ''>('');

  useEffect(() => {
    if (!opened) return;
    setStep(0);
    setRole(prefill?.role && ROLES.includes(prefill.role) ? prefill.role : 'sales_supervisor');
    setName(prefill?.name?.trim() ?? '');
    setReportsTo(me ? [me] : []);
    setWatches([]);
    setTeams([]);
    setSponsor(me);
    setPreset('assistant');
    setConfirmText('');
    setAiBotChats(false);
    setToolPack('');
  }, [opened, me, prefill]);

  const preview = useQuery({
    queryKey: ['ai-employees-v2', 'preview', preset, watches.join(',')],
    queryFn: () => AiEmployeesV2Service.preview({ preset, watches: { userIds: watches } }),
    enabled: opened && step === 3,
    staleTime: 60_000,
  });
  const presetsQ = useQuery({ queryKey: V2_KEYS.presets, queryFn: () => AiEmployeesV2Service.presets(), enabled: opened, staleTime: 10 * 60_000 });
  const hire = useMutation({
    mutationFn: () =>
      AiEmployeesV2Service.hire({
        role,
        preset,
        sponsorUserId: sponsor || undefined,
        ...(name.trim() ? { name: name.trim() } : {}),
        reportsTo,
        watches: { userIds: watches, teamIds: teams, aiBotChats },
        ...(toolPack ? { toolPack } : {}),
        ...(preset === 'act_like_me' ? { confirmText } : {}),
      }),
    onSuccess: (e) => {
      onHired(e.name);
      onClose();
    },
    onError: (err) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) }),
  });

  const members = (people?.members ?? []).map((m) => ({ value: m.userId, label: m.name }));
  const teamOpts = (people?.teams ?? []).map((x) => ({ value: x.id, label: x.name }));
  const nameOf = (id: string) => members.find((m) => m.value === id)?.label ?? '';
  const watchedNames = watches.map(nameOf).filter(Boolean);
  const actLocked = !actLikeMeLive || !isOwner;
  const canNext = step !== 1 || reportsTo.length > 0;
  const canHire = preset !== 'act_like_me' || confirmText.trim().toUpperCase() === 'ACT LIKE ME';
  const p = preview.data;

  return (
    <Modal opened={opened} onClose={onClose} title={t('webEmployeesV2.hire.title')} size="lg" transitionProps={{ duration: ms }}>
      <Stack gap="md">
        <Stepper active={step} onStepClick={setStep} size="xs" allowNextStepsSelect={false}>
          <Stepper.Step label={t('webEmployeesV2.hire.step.role')} />
          <Stepper.Step label={t('webEmployeesV2.hire.step.people')} />
          <Stepper.Step label={t('webEmployeesV2.hire.step.preset')} />
          <Stepper.Step label={t('webEmployeesV2.hire.step.preview')} />
        </Stepper>

        {step === 0 ? (
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              {ROLES.map((r) => (
                <UnstyledButton key={r} onClick={() => setRole(r)} className="vq-emp-list" aria-pressed={role === r} data-active={role === r || undefined}>
                  <Group justify="space-between" wrap="nowrap">
                    <Text fw={600} size="sm">
                      {t(`webEmployeesV2.role.${r}` as AppKey)}
                    </Text>
                    {role === r ? (
                      <Badge size="xs">{t('webEmployeesV2.hire.picked')}</Badge>
                    ) : SKILL_ROLE_SET.has(r) ? (
                      <Badge size="xs" variant="light" color="success">
                        {t('webEmployeesV2.hire.newSkill')}
                      </Badge>
                    ) : null}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {t(`webEmployeesV2.role.${r}.help` as AppKey)}
                  </Text>
                </UnstyledButton>
              ))}
            </SimpleGrid>
            <TextInput label={t('webEmployeesV2.hire.name')} placeholder={t(`webEmployeesV2.role.${role}` as AppKey)} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={60} />
          </Stack>
        ) : null}

        {step === 1 ? (
          <Stack gap="sm">
            <MultiSelect label={t('webEmployees.card.reportsTo')} data={members} value={reportsTo} onChange={setReportsTo} searchable required />
            <MultiSelect label={t('webEmployeesV2.hire.watchMembers')} data={members} value={watches} onChange={setWatches} searchable />
            <MultiSelect label={t('webEmployeesV2.hire.watchTeams')} data={teamOpts} value={teams} onChange={setTeams} searchable />
            <Switch checked={aiBotChats} label={t('webEmployeesV2.hire.aiBotChats')} description={t('webEmployeesV2.hire.aiBotChatsHelp')} onChange={(e) => setAiBotChats(e.currentTarget.checked)} />
            <Select
              label={t('webEmployeesV2.hire.toolPack')}
              description={t('webEmployeesV2.hire.toolPackHelp')}
              data={[{ value: '', label: t('webEmployeesV2.toolPack.default') }, ...TOOL_PACK_KEYS.map((k) => ({ value: k, label: t(`webEmployeesV2.toolPack.${k}` as AppKey) }))]}
              value={toolPack}
              allowDeselect={false}
              onChange={(v) => setToolPack((v ?? '') as ToolPackKey | '')}
            />
            {/* The sponsor is who the employee acts as: only the owner may pick someone else. */}
            {isOwner ? (
              <Select label={t('webEmployeesV2.hire.sponsor')} description={t('webEmployeesV2.hire.sponsorHelp')} data={members} value={sponsor} onChange={(v) => setSponsor(v ?? me)} allowDeselect={false} />
            ) : null}
          </Stack>
        ) : null}

        {step === 2 ? (
          <Stack gap="sm">
            {PRESETS.map((k) => {
              const locked = k === 'act_like_me' && actLocked;
              return (
                <UnstyledButton
                  key={k}
                  disabled={locked}
                  onClick={() => {
                    setPreset(k);
                    // The bot audit preset comes with its tool set and the bot-chat read scope.
                    if (k === 'bot_quality') {
                      if (!toolPack) setToolPack('bot_quality');
                      setAiBotChats(true);
                    }
                  }} className="vq-emp-list" aria-pressed={preset === k} data-active={preset === k || undefined} opacity={locked ? 0.6 : 1}>
                  <Group justify="space-between" wrap="nowrap">
                    <Text fw={600} size="sm">
                      {t(`webEmployeesV2.preset.${k}` as AppKey)}
                    </Text>
                    {locked ? <IconLock size={14} /> : preset === k ? <Badge size="xs">{t('webEmployeesV2.hire.picked')}</Badge> : null}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {t(`webEmployeesV2.preset.${k}.help` as AppKey)}
                  </Text>
                  {locked ? (
                    <Text size="xs" c="dimmed">
                      {t(isOwner ? 'webEmployeesV2.preset.locked' : 'webEmployeesText.locked.owner_only')}
                    </Text>
                  ) : null}
                </UnstyledButton>
              );
            })}
            {preset === 'act_like_me' && !actLocked ? (
              <TextInput label={t('webEmployeesV2.hire.typeConfirm')} value={confirmText} onChange={(e) => setConfirmText(e.currentTarget.value)} placeholder="ACT LIKE ME" />
            ) : null}
          </Stack>
        ) : null}

        {step === 3 ? (
          <Stack gap="sm">
            <Card withBorder radius="md" padding="md">
              <Text size="sm">
                {t('webEmployeesV2.hire.sentence', {
                  name: name.trim() || t(`webEmployeesV2.role.${role}` as AppKey),
                  role: t(`webEmployeesV2.role.${role}` as AppKey),
                  bosses: reportsTo.map(nameOf).filter(Boolean).join(', ') || '—',
                  watched: watchedNames.join(', ') || t('webEmployeesV2.hire.nobody'),
                  preset: t(`webEmployeesV2.preset.${preset}.help` as AppKey),
                  days: presetsQ.data?.shadowDays ?? 7,
                })}
              </Text>
            </Card>
            {preview.isError ? <Alert color="warning">{readableApiErrorMessage(preview.error)}</Alert> : null}
            {p ? (
              <Card withBorder radius="md" padding="md">
                <Text size="sm" fw={600}>
                  {t('webEmployeesV2.hire.last7')}
                </Text>
                <SimpleGrid cols={{ base: 2, sm: 5 }} spacing="xs" mt="xs">
                  {(['notes', 'tasks', 'followups', 'reassigns', 'stageMoves'] as const).map((k) => (
                    <div key={k}>
                      <Text size="lg" fw={700} c={p.covers[k] ? undefined : 'dimmed'}>
                        {p.last7Days[k]}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {t(`webEmployeesV2.hire.count.${k}` as AppKey)}
                      </Text>
                    </div>
                  ))}
                </SimpleGrid>
                <Text size="sm" mt="xs">
                  {t('webEmployeesV2.hire.wouldDo', { n: p.wouldDo })}
                </Text>
              </Card>
            ) : null}
          </Stack>
        ) : null}

        <Group justify="space-between">
          <Button variant="default" onClick={() => (step ? setStep(step - 1) : onClose())}>
            {step ? t('webEmployeesV2.back') : t('webEmployees.cancel')}
          </Button>
          {step < 3 ? (
            <Button disabled={!canNext} onClick={() => setStep(step + 1)}>
              {t('webEmployeesV2.next')}
            </Button>
          ) : (
            <Button disabled={!canHire} loading={hire.isPending} onClick={() => hire.mutate()}>
              {t('webEmployeesV2.hire.start')}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
