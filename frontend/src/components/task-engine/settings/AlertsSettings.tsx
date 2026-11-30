'use client';

import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Card,
  Checkbox,
  Group,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import {
  CASCADE_ALERT_KEYS,
  TaskEngineAdmin,
  type CascadeAlertKey,
  type SettingsScope,
  type LadderStep,
  type TaskEngineSettings,
} from '@/services/task-engine.service';
import { memberOptions, useTeamMembers } from './useTaskEngineRefs';
import { useTe } from '@/i18n/task-engine';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Shared save bar for settings tabs that edit a slice of TaskEngineSettings. */
export function useSettingsDraft(settings: TaskEngineSettings | undefined) {
  const [draft, setDraft] = useState<TaskEngineSettings | undefined>(settings);
  useEffect(() => setDraft(settings), [settings]);
  const dirty = Boolean(draft && settings && JSON.stringify(draft) !== JSON.stringify(settings));
  return { draft, setDraft, dirty };
}

export function SaveBar({
  dirty,
  saving,
  onSave,
  onReset,
  canEdit,
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onReset: () => void;
  canEdit: boolean;
}) {
  const { t } = useTe();
  if (!canEdit) return null;
  return (
    <Group justify="flex-end">
      {dirty && (
        <Button variant="default" onClick={onReset}>
          {t('common.back')}
        </Button>
      )}
      <Button onClick={onSave} loading={saving} disabled={!dirty}>
        {t('common.save')}
      </Button>
    </Group>
  );
}

function LadderRow({
  rung,
  onChange,
  onRemove,
  canEdit,
  members,
}: {
  rung: LadderStep;
  onChange: (r: LadderStep) => void;
  onRemove: () => void;
  canEdit: boolean;
  members: { value: string; label: string }[];
}) {
  const { t } = useTe();
  const toAssignee = rung.notify.includes('assignee');
  const toUsers = rung.notify.includes('users');
  const setNotify = (assignee: boolean, usersOn: boolean) =>
    onChange({
      ...rung,
      notify: [...(assignee ? (['assignee'] as const) : []), ...(usersOn ? (['users'] as const) : [])],
    });
  const setChannel = (ch: 'inapp' | 'whatsapp', on: boolean) =>
    onChange({ ...rung, channels: on ? [...new Set([...rung.channels, ch])] : rung.channels.filter((c) => c !== ch) });
  return (
    <Card withBorder p="sm" radius="sm">
      <Group align="flex-end" wrap="wrap" gap="md">
        <NumberInput
          label={t('alerts.afterHours')}
          w={200}
          min={0}
          value={rung.afterHours}
          onChange={(v) => onChange({ ...rung, afterHours: Number(v) || 0 })}
          disabled={!canEdit}
        />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t('alerts.who')}
          </Text>
          <Group gap="md">
            <Checkbox label={t('alerts.toAssignee')} checked={toAssignee} onChange={(e) => setNotify(e.currentTarget.checked, toUsers)} disabled={!canEdit} />
            <Checkbox label={t('alerts.toUsers')} checked={toUsers} onChange={(e) => setNotify(toAssignee, e.currentTarget.checked)} disabled={!canEdit} />
          </Group>
        </Stack>
        {toUsers && (
          <MultiSelect
            label={t('alerts.people')}
            w={260}
            data={members}
            value={rung.userIds ?? []}
            onChange={(v) => onChange({ ...rung, userIds: v })}
            searchable
            disabled={!canEdit}
          />
        )}
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t('alerts.how')}
          </Text>
          <Group gap="md">
            <Checkbox label={t('alerts.appBell')} checked={rung.channels.includes('inapp')} onChange={(e) => setChannel('inapp', e.currentTarget.checked)} disabled={!canEdit} />
            <Checkbox label="WhatsApp" checked={rung.channels.includes('whatsapp')} onChange={(e) => setChannel('whatsapp', e.currentTarget.checked)} disabled={!canEdit} />
          </Group>
        </Stack>
        {canEdit && (
          <ActionIcon variant="subtle" color="danger" onClick={onRemove} aria-label={t('common.delete')} mb={4}>
            <IconTrash size={16} />
          </ActionIcon>
        )}
      </Group>
    </Card>
  );
}

const SWITCH_LABEL: Record<CascadeAlertKey, 'alerts.newTaskBell' | 'alerts.ladderOn' | 'alerts.slipAlert' | 'alerts.exemptCap'> = {
  newTask: 'alerts.newTaskBell',
  late: 'alerts.ladderOn',
  helpSlip: 'alerts.slipAlert',
  exemptFromDailyLimit: 'alerts.exemptCap',
};

/**
 * One group / chain: each alert switch is Inherit (shows what it gets and from where),
 * On or Off here — on its own, whatever the org or the group says.
 */
function AlertSwitchesHere({
  own,
  inherited,
  sources,
  canEdit,
  onChange,
}: {
  own: Partial<Record<CascadeAlertKey, boolean>>;
  inherited: TaskEngineSettings['alerts'];
  sources: SettingsScope['sources'];
  canEdit: boolean;
  onChange: (next: Partial<Record<CascadeAlertKey, boolean>>) => void;
}) {
  const { t } = useTe();
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">
        {t('alerts.hereHint')}
      </Text>
      {CASCADE_ALERT_KEYS.map((k) => {
        const mode = own[k] === undefined ? 'inherit' : own[k] ? 'on' : 'off';
        const src = sources[`alerts.${k}`];
        const from = own[k] === undefined && src ? src.name : t('alerts.fromOrg');
        return (
          <Group key={k} justify="space-between" wrap="wrap">
            <Stack gap={0}>
              <Text size="sm" fw={500}>
                {t(SWITCH_LABEL[k])}
              </Text>
              {mode === 'inherit' && (
                <Text size="xs" c="dimmed">
                  {t('alerts.inheritsValue', {
                    value: inherited[k] ? t('alerts.on') : t('alerts.off'),
                    from,
                  })}
                </Text>
              )}
            </Stack>
            <SegmentedControl
              size="xs"
              disabled={!canEdit}
              value={mode}
              onChange={(v) => {
                const next = { ...own };
                if (v === 'inherit') delete next[k];
                else next[k] = v === 'on';
                onChange(next);
              }}
              data={[
                { value: 'inherit', label: t('alerts.inherit') },
                { value: 'on', label: t('alerts.on') },
                { value: 'off', label: t('alerts.off') },
              ]}
            />
          </Group>
        );
      })}
    </Stack>
  );
}

/** Settings → Alerts: late ladder, WhatsApp number, digest times, help slip route, missing numbers. */
export function AlertsSettings({
  settings,
  onSaved,
  canEdit,
  saveTo,
  scopeView,
}: {
  settings: TaskEngineSettings;
  onSaved: (s: TaskEngineSettings) => void;
  canEdit: boolean;
  /** Save somewhere else than the org settings (a group / chain override, G4). */
  saveTo?: (patch: Partial<TaskEngineSettings>, clear?: string[]) => Promise<TaskEngineSettings>;
  /** Set for a group / chain: each alert switch is Inherit / On / Off there, on its own. */
  scopeView?: SettingsScope;
}) {
  const { t } = useTe();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const { data: numbers } = useQuery({
    queryKey: ['task-engine-notifier-options'],
    queryFn: () => TaskEngineAdmin.notifierOptions(),
    enabled: canEdit,
  });
  const { draft, setDraft, dirty } = useSettingsDraft(settings);
  const [saving, setSaving] = useState(false);
  // Own switches here (group / chain): missing = inherited.
  const [ownAlerts, setOwnAlerts] = useState<Partial<Record<CascadeAlertKey, boolean>>>(
    scopeView?.overrides.alerts ?? {},
  );
  const [ownDirty, setOwnDirty] = useState(false);
  if (!draft) return null;
  const scoped = !!scopeView && scopeView.target.kind !== 'org';

  const timesOk = HHMM.test(draft.alerts.morningDigestAt) && HHMM.test(draft.alerts.eveningSummaryAt);
  const save = async () => {
    if (!timesOk) {
      notifications.show({ color: 'danger', message: t('alerts.badTime') });
      return;
    }
    setSaving(true);
    try {
      onSaved(
        scoped && saveTo
          ? await saveTo(
              {
                escalationLadder: draft.escalationLadder,
                notifierInstanceId: draft.notifierInstanceId,
                helpSlip: draft.helpSlip,
                ...(Object.keys(ownAlerts).length
                  ? { alerts: ownAlerts as TaskEngineSettings['alerts'] }
                  : {}),
              },
              CASCADE_ALERT_KEYS.filter((k) => ownAlerts[k] === undefined).map((k) => `alerts.${k}`),
            )
          : await (saveTo ?? TaskEngineAdmin.saveSettings)({
              escalationLadder: draft.escalationLadder,
              notifierInstanceId: draft.notifierInstanceId,
              alerts: draft.alerts,
              helpSlip: draft.helpSlip,
            }),
      );
      setOwnDirty(false);
      notifications.show({ color: 'success', message: t('alerts.saved') });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  const setAlerts = (patch: Partial<TaskEngineSettings['alerts']>) =>
    setDraft({ ...draft, alerts: { ...draft.alerts, ...patch } });
  const setHelp = (patch: Partial<TaskEngineSettings['helpSlip']>) =>
    setDraft({ ...draft, helpSlip: { ...draft.helpSlip, ...patch } });
  const ladder = draft.escalationLadder;
  const defaultNumber = (numbers ?? []).find((n) => n.isDefaultAgentNotifier);
  const missing = (members ?? []).filter((m) => !m.whatsappNumber);

  return (
    <Stack gap="lg">
      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Title order={5}>{t('alerts.ladderTitle')}</Title>
          <Text size="sm" c="dimmed">
            {t('alerts.ladderHint')}
          </Text>
          {ladder.map((rung, i) => (
            <LadderRow
              key={i}
              rung={rung}
              canEdit={canEdit}
              members={people}
              onChange={(r) => setDraft({ ...draft, escalationLadder: ladder.map((x, j) => (j === i ? r : x)) })}
              onRemove={() => setDraft({ ...draft, escalationLadder: ladder.filter((_, j) => j !== i) })}
            />
          ))}
          {canEdit && (
            <Button
              size="xs"
              variant="light"
              w="fit-content"
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                setDraft({
                  ...draft,
                  escalationLadder: [
                    ...ladder,
                    { afterHours: (ladder.at(-1)?.afterHours ?? 0) + 24, notify: ['users'], userIds: [], channels: ['inapp', 'whatsapp'] },
                  ],
                })
              }
            >
              {t('alerts.addRung')}
            </Button>
          )}
          {ladder.some((r) => r.notify.includes('users') && !(r.userIds ?? []).length) && (
            <Alert color="warning">{t('alerts.rungNobody')}</Alert>
          )}
        </Stack>
      </Card>

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Title order={5}>{t('alerts.waTitle')}</Title>
          <Select
            label={t('alerts.fromNumber')}
            data={[
              {
                value: '',
                label: defaultNumber
                  ? t('alerts.orgDefault', { name: defaultNumber.name })
                  : t('alerts.orgDefaultUnset'),
              },
              ...(numbers ?? []).map((n) => ({ value: n.id, label: `${n.name} · ${n.status}` })),
            ]}
            value={draft.notifierInstanceId ?? ''}
            onChange={(v) => setDraft({ ...draft, notifierInstanceId: v || null })}
            allowDeselect={false}
            disabled={!canEdit}
          />
          {!draft.notifierInstanceId && !defaultNumber && (
            <Alert color="warning">{t('alerts.noNumber')}</Alert>
          )}
          {scoped ? (
            <AlertSwitchesHere
              own={ownAlerts}
              inherited={settings.alerts}
              sources={scopeView!.sources}
              canEdit={canEdit}
              onChange={(next) => {
                setOwnAlerts(next);
                setOwnDirty(true);
              }}
            />
          ) : (
            <>
          <Group grow>
              <TextInput
                label={t('alerts.morning')}
                value={draft.alerts.morningDigestAt}
                onChange={(e) => setAlerts({ morningDigestAt: e.currentTarget.value })}
                error={HHMM.test(draft.alerts.morningDigestAt) ? undefined : 'HH:MM'}
                disabled={!canEdit}
              />
              <TextInput
                label={t('alerts.evening')}
                value={draft.alerts.eveningSummaryAt}
                onChange={(e) => setAlerts({ eveningSummaryAt: e.currentTarget.value })}
                error={HHMM.test(draft.alerts.eveningSummaryAt) ? undefined : 'HH:MM'}
                disabled={!canEdit}
              />
              <NumberInput
                label={t('alerts.maxPerDay')}
                min={1}
                max={100}
                value={draft.alerts.maxPerUserPerDay}
                onChange={(v) => setAlerts({ maxPerUserPerDay: Number(v) || 1 })}
                disabled={!canEdit}
              />
            </Group>
            <Group>
              <Switch label={t('alerts.newTaskBell')} checked={draft.alerts.newTask} onChange={(e) => setAlerts({ newTask: e.currentTarget.checked })} disabled={!canEdit} />
              <Switch label={t('alerts.ladderOn')} checked={draft.alerts.late} onChange={(e) => setAlerts({ late: e.currentTarget.checked })} disabled={!canEdit} />
              <Switch label={t('alerts.slipAlert')} checked={draft.alerts.helpSlip} onChange={(e) => setAlerts({ helpSlip: e.currentTarget.checked })} disabled={!canEdit} />
            </Group>
              <Switch label={t('alerts.exemptCap')} description={t('alerts.exemptCapHint')} checked={draft.alerts.exemptFromDailyLimit} onChange={(e) => setAlerts({ exemptFromDailyLimit: e.currentTarget.checked })} disabled={!canEdit} />
            </>
          )}
        </Stack>
      </Card>

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Title order={5}>{t('alerts.oldSlipTitle')}</Title>
          <MultiSelect
            label={t('alerts.slipTo')}
            description={t('alerts.slipToHint')}
            data={people}
            value={draft.helpSlip.routeToUserIds}
            onChange={(v) => setHelp({ routeToUserIds: v })}
            searchable
            disabled={!canEdit}
          />
          <Group grow align="flex-start">
            <NumberInput
              label={t('alerts.slipEscalateHours')}
              min={0}
              value={draft.helpSlip.escalateAfterHours}
              onChange={(v) => setHelp({ escalateAfterHours: Number(v) || 0 })}
              disabled={!canEdit}
            />
            <MultiSelect
              label={t('alerts.slipEscalateTo')}
              data={people}
              value={draft.helpSlip.escalateToUserIds}
              onChange={(v) => setHelp({ escalateToUserIds: v })}
              searchable
              disabled={!canEdit}
            />
          </Group>
        </Stack>
      </Card>

      <SaveBar dirty={dirty || ownDirty} saving={saving} onSave={() => void save()} onReset={() => setDraft(settings)} canEdit={canEdit} />

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Title order={5}>
            {t('alerts.missingTitle')} · {missing.length}
          </Title>
          {missing.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('alerts.allHaveNumbers')}
            </Text>
          ) : (
            <>
              <Text size="sm" c="dimmed">
                {t('alerts.missingHint')}
              </Text>
              <Table>
                <Table.Tbody>
                  {missing.map((m) => (
                    <Table.Tr key={m.id}>
                      <Table.Td>{m.name}</Table.Td>
                      <Table.Td c="dimmed">{m.role}</Table.Td>
                      <Table.Td c="warning.6">{t('followUp.noNumber')}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
