'use client';

import { useEffect, useState } from 'react';
import { ActionIcon, Button, Chip, Divider, Group, Modal, MultiSelect, Select, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { CreditCapInput } from '@/components/billing/CreditCapInput';
import type { AiEmployee, EmployeeDuty, EmployeeDutyKind, EmployeePeople, EmployeeSetupInput, EmployeeTemplate, EmployeeTemplates } from '@/services/ai-employees.service';
import { TOOL_PACK_KEYS } from '@/services/ai-employees-v2.service';
import { useMotionMs } from '../motion';
import { EmployeeAvatar } from './EmployeeAvatar';
import { AgentFace, type FaceEyes, type FaceTrait } from '@/components/desktop/face/AgentFace';
import { characterOf } from '@/components/desktop/face/character';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const KINDS: EmployeeDutyKind[] = ['check_in', 'audit', 'report', 'task'];

type Draft = Required<Omit<EmployeeSetupInput, 'template' | 'status'>>;

function draftOf(source: AiEmployee | EmployeeTemplate | null, defaults: { budget: number; me: string }): Draft {
  const isEmployee = (s: AiEmployee | EmployeeTemplate | null): s is AiEmployee => Boolean(s && 'id' in s);
  return {
    name: source?.name ?? '',
    title: source?.title ?? '',
    avatar: source?.avatar ?? { icon: 'robot', color: 'primary' },
    job: source?.job ?? '',
    reportsTo: isEmployee(source) ? source.reportsTo.map((r) => r.userId) : defaults.me ? [defaults.me] : [],
    watches: isEmployee(source)
      ? { userIds: [...source.watches.userIds], teamIds: [...source.watches.teamIds], aiBotChats: source.watches.aiBotChats === true }
      : { userIds: [], teamIds: [], aiBotChats: false },
    toolPack: isEmployee(source) ? (source.tools.pack ?? '') : '',
    duties: (source?.duties ?? []).map((d) => ({ ...d, days: [...d.days] })),
    dailyBudgetUsd: isEmployee(source) ? source.dailyBudgetUsd : defaults.budget,
    // Face + personality: what the server sent, else the role defaults (desktop/face/character.ts).
    ...(() => {
      const ch = characterOf({ id: isEmployee(source) ? source.id : source?.name || 'new', name: source?.name ?? '', title: source?.title, job: source?.job, character: isEmployee(source) ? source.character : null });
      return { face: { ...ch.face }, personality: { ...ch.personality } };
    })(),
  };
}

const EYES = ['round', 'soft', 'focused', 'wide'] as const;
const TRAITS = ['none', 'brows', 'glasses', 'freckle'] as const;
const HUES = ['primary', 'accent', 'success', 'warning', 'danger', 'info', 'highlight', 'series5', 'caution'] as const;
const TONES = ['warm', 'crisp', 'cheerful', 'calm'] as const;
const ENERGIES = ['low', 'medium', 'high'] as const;

/**
 * Hire / edit an AI employee: who it is, its job, its boss, who it looks after, what it may do,
 * its budget and its duties. What it may do beyond reading is its grants (Powers tab).
 */
export function EmployeeFormModal({
  opened,
  onClose,
  employee,
  template,
  options,
  people,
  me,
  saving,
  onSave,
}: {
  opened: boolean;
  onClose: () => void;
  /** Editing this one; null = hiring from `template`. */
  employee: AiEmployee | null;
  template: EmployeeTemplate | null;
  options: EmployeeTemplates | undefined;
  people: EmployeePeople | undefined;
  me: string;
  saving: boolean;
  onSave: (input: EmployeeSetupInput) => void;
}) {
  const { t } = useT();
  const modalMs = useMotionMs('standard');
  const budget = options?.defaultDailyBudgetUsd ?? 0.2;
  const [d, setD] = useState<Draft>(() => draftOf(employee ?? template, { budget, me }));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!opened) return;
    setD(draftOf(employee ?? template, { budget, me }));
    setError(null);
  }, [opened, employee, template, budget, me]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setD((cur) => ({ ...cur, [key]: value }));
  const setDuty = (i: number, patch: Partial<EmployeeDuty>) => set('duties', d.duties.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const addDuty = () => set('duties', [...d.duties, { id: `duty-${Date.now().toString(36)}`, kind: 'check_in', at: '10:30', days: DAYS.slice(0, 6), on: true, text: null }]);

  const memberOptions = (people?.members ?? []).map((m) => ({ value: m.userId, label: m.name || m.userId }));
  const teamOptions = (people?.teams ?? []).map((x) => ({ value: x.id, label: x.name }));

  const save = () => {
    if (!d.name.trim()) return setError(t('webEmployees.form.needName'));
    if (d.duties.some((x) => x.kind === 'task' && !(x.text || '').trim())) return setError(t('webEmployees.form.needTaskText'));
    setError(null);
    onSave({ ...d, name: d.name.trim(), ...(employee ? {} : template ? { template: template.key } : {}) });
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      transitionProps={{ duration: modalMs }}
      title={employee ? t('webEmployees.form.editTitle', { name: employee.name }) : t('webEmployees.hire')}
    >
      <Stack gap="sm">
        <Group gap="sm" align="flex-end" wrap="nowrap">
          <EmployeeAvatar avatar={d.avatar} size={44} />
          <TextInput style={{ flex: 1 }} label={t('webEmployees.form.name')} value={d.name} maxLength={60} onChange={(e) => set('name', e.currentTarget.value)} />
          <TextInput style={{ flex: 1 }} label={t('webEmployees.form.title')} value={d.title} maxLength={80} onChange={(e) => set('title', e.currentTarget.value)} />
        </Group>
        <Group gap="sm" grow>
          <Select
            label={t('webEmployees.form.icon')}
            data={options?.icons ?? [d.avatar.icon]}
            value={d.avatar.icon}
            allowDeselect={false}
            onChange={(v) => v && set('avatar', { ...d.avatar, icon: v })}
          />
          <Select
            label={t('webEmployees.form.color')}
            data={options?.colors ?? [d.avatar.color]}
            value={d.avatar.color}
            allowDeselect={false}
            onChange={(v) => v && set('avatar', { ...d.avatar, color: v })}
          />
        </Group>
        <Divider label={t('webDesktopLife.character.title')} labelPosition="left" />
        <Group align="flex-start" gap="md" wrap="nowrap" data-testid="employee-character">
          <span data-testid="employee-character-preview" style={{ flex: 'none' }}>
            <AgentFace mood="success" hue={d.face.hue} eyes={d.face.eyes as FaceEyes} trait={d.face.trait as FaceTrait} size={64} disc />
          </span>
          <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
            <Group grow gap="xs">
              <Select label={t('webDesktopLife.character.eyes')} data={EYES.map((v) => ({ value: v, label: t(`webDesktopLife.eyes.${v}` as AppKey) }))} value={d.face.eyes} allowDeselect={false} onChange={(v) => v && set('face', { ...d.face, eyes: v as FaceEyes })} />
              <Select label={t('webDesktopLife.character.trait')} data={TRAITS.map((v) => ({ value: v, label: t(`webDesktopLife.trait.${v}` as AppKey) }))} value={d.face.trait} allowDeselect={false} onChange={(v) => v && set('face', { ...d.face, trait: v as FaceTrait })} />
              <Select label={t('webDesktopLife.character.glow')} data={HUES.map((v) => ({ value: v, label: t(`webDesktopLife.hue.${v}` as AppKey) }))} value={d.face.hue} allowDeselect={false} onChange={(v) => v && set('face', { ...d.face, hue: v })} />
            </Group>
            <Group grow gap="xs">
              <Select label={t('webDesktopLife.character.tone')} data={TONES.map((v) => ({ value: v, label: t(`webDesktopLife.tone.${v}` as AppKey) }))} value={d.personality.tone} allowDeselect={false} onChange={(v) => v && set('personality', { ...d.personality, tone: v as (typeof TONES)[number] })} />
              <Select label={t('webDesktopLife.character.energy')} data={ENERGIES.map((v) => ({ value: v, label: t(`webDesktopLife.energy.${v}` as AppKey) }))} value={d.personality.energy} allowDeselect={false} onChange={(v) => v && set('personality', { ...d.personality, energy: v as (typeof ENERGIES)[number] })} />
              <Select label={t('webDesktopLife.character.emoji')} data={[{ value: 'none', label: t('webDesktopLife.emoji.none') }, { value: 'light', label: t('webDesktopLife.emoji.light') }]} value={d.personality.emoji} allowDeselect={false} onChange={(v) => v && set('personality', { ...d.personality, emoji: v as 'none' | 'light' })} />
            </Group>
            <Textarea label={t('webDesktopLife.character.style')} description={t('webDesktopLife.character.styleHint')} autosize minRows={2} maxLength={300} value={d.personality.style} onChange={(e) => set('personality', { ...d.personality, style: e.currentTarget.value })} />
            <Switch checked={d.personality.forCustomers} label={t('webDesktopLife.character.forCustomers')} description={t('webDesktopLife.character.forCustomersHint')} onChange={(e) => set('personality', { ...d.personality, forCustomers: e.currentTarget.checked })} />
          </Stack>
        </Group>
        <Textarea
          label={t('webEmployees.form.job')}
          description={t('webEmployees.form.jobHelp')}
          autosize
          minRows={3}
          maxRows={10}
          maxLength={4000}
          value={d.job}
          onChange={(e) => set('job', e.currentTarget.value)}
        />
        <MultiSelect
          label={t('webEmployees.form.reportsTo')}
          description={t('webEmployees.form.reportsToHelp')}
          data={memberOptions}
          value={d.reportsTo}
          searchable
          onChange={(v) => set('reportsTo', v)}
        />
        <MultiSelect
          label={t('webEmployees.form.watchMembers')}
          description={t('webEmployees.form.watchHelp')}
          data={memberOptions}
          value={d.watches.userIds}
          searchable
          onChange={(v) => set('watches', { ...d.watches, userIds: v })}
        />
        {teamOptions.length ? (
          <MultiSelect label={t('webEmployees.form.watchTeams')} data={teamOptions} value={d.watches.teamIds} searchable onChange={(v) => set('watches', { ...d.watches, teamIds: v })} />
        ) : null}
        <Switch
          checked={d.watches.aiBotChats === true}
          label={t('webEmployeesV2.hire.aiBotChats')}
          description={t('webEmployeesV2.hire.aiBotChatsHelp')}
          onChange={(e) => set('watches', { ...d.watches, aiBotChats: e.currentTarget.checked })}
        />
        <Select
          label={t('webEmployeesV2.hire.toolPack')}
          description={t('webEmployeesV2.hire.toolPackHelp')}
          data={[{ value: '', label: t('webEmployeesV2.toolPack.default') }, ...TOOL_PACK_KEYS.map((k) => ({ value: k, label: t(`webEmployeesV2.toolPack.${k}` as AppKey) }))]}
          value={d.toolPack}
          allowDeselect={false}
          onChange={(v) => set('toolPack', v ?? '')}
        />

        <Divider label={t('webEmployees.form.tools')} labelPosition="left" />
        <Switch checked disabled label={t('webEmployees.form.tools.read')} />
        <Text size="sm" c="dimmed">
          {t('webEmployees.form.tools.grants')}
        </Text>
        <Switch checked={false} disabled label={t('webEmployees.form.customerContact')} />
        <CreditCapInput
          label={t('webEmployees.form.budget')}
          description={t('webEmployees.form.budgetHelp')}
          maxUsd={5}
          usd={d.dailyBudgetUsd}
          onUsdChange={(v) => set('dailyBudgetUsd', v ?? 0)}
        />

        <Divider label={t('webEmployees.form.duties')} labelPosition="left" />
        {d.duties.map((duty, i) => (
          <Stack key={duty.id} gap={6} className="vq-emp-list">
            <Group gap="sm" align="flex-end" wrap="nowrap">
              <Select
                style={{ flex: 1 }}
                label={t('webEmployees.form.dutyKind')}
                data={KINDS.map((k) => ({ value: k, label: t(`webEmployees.duty.${k}` as AppKey) }))}
                value={duty.kind}
                allowDeselect={false}
                onChange={(v) => v && setDuty(i, { kind: v as EmployeeDutyKind })}
              />
              <TextInput type="time" label={t('webEmployees.form.dutyAt')} value={duty.at} onChange={(e) => setDuty(i, { at: e.currentTarget.value })} />
              <Switch checked={duty.on} label={t('webEmployees.form.dutyOn')} onChange={(e) => setDuty(i, { on: e.currentTarget.checked })} />
              <ActionIcon variant="subtle" color="danger" aria-label={t('webEmployees.form.removeDuty')} onClick={() => set('duties', d.duties.filter((_, j) => j !== i))}>
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
            <Text size="xs" c="dimmed">
              {t(`webEmployees.duty.${duty.kind}.help` as AppKey)}
            </Text>
            <Chip.Group multiple value={duty.days} onChange={(v) => setDuty(i, { days: DAYS.filter((x) => v.includes(x)) })}>
              <Group gap={4} aria-label={t('webEmployees.form.dutyDays')}>
                {DAYS.map((day) => (
                  <Chip key={day} value={day} size="xs">
                    {t(`webEmployees.day.${day}` as AppKey)}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
            {duty.kind === 'task' ? (
              <Textarea
                label={t('webEmployees.form.dutyText')}
                placeholder={t('webEmployees.form.dutyTextPlaceholder')}
                autosize
                minRows={2}
                maxLength={600}
                value={duty.text ?? ''}
                onChange={(e) => setDuty(i, { text: e.currentTarget.value })}
              />
            ) : null}
          </Stack>
        ))}
        <Button variant="light" size="xs" w="fit-content" leftSection={<IconPlus size={14} />} onClick={addDuty} disabled={d.duties.length >= 8}>
          {t('webEmployees.form.addDuty')}
        </Button>

        {error ? (
          <Text size="sm" c="danger" role="alert">
            {error}
          </Text>
        ) : null}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose}>
            {t('webEmployees.cancel')}
          </Button>
          <Button onClick={save} loading={saving}>
            {employee ? t('webEmployees.form.save') : t('webEmployees.form.hire')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
