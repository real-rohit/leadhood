'use client';

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Checkbox,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MissingInfoApi,
  TaskEngineAdmin,
  type MissingInfoOverview,
  type MissingInfoRule,
  type MissingInfoRuleInput,
  type MissingInfoScope,
} from '@/services/task-engine.service';
import { useAuthStore } from '@/store/auth.store';
import { memberOptions, useMyAccess, useOpsForms, useTeamMembers } from './useTaskEngineRefs';
import { useTe, type TeKey } from '@/i18n/task-engine';

const RULES_KEY = ['task-engine-missing-rules'];
const LIST_KEY = ['task-engine-missing-list'];
const SCOPES: MissingInfoScope[] = ['org', 'group', 'chain', 'step', 'form'];

const fail = (t: ReturnType<typeof useTe>['t'], err: any) =>
  notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });

/**
 * Settings → Missing info. The owner turns the follow-up on wherever they want
 * (whole business, a group, a chain, one step, one form), sees who left which
 * question blank, and makes the tasks — on their own, or by picking.
 */
export function MissingInfoSettings() {
  const { t } = useTe();
  const qc = useQueryClient();
  const { isOwner } = useMyAccess();
  const myId = useAuthStore((s) => s.userProfile?.id);
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const rules = useQuery({ queryKey: RULES_KEY, queryFn: () => MissingInfoApi.rules() });
  const list = useQuery({ queryKey: LIST_KEY, queryFn: () => MissingInfoApi.list() });

  // What the owner is about to turn on (shown before anything is saved).
  const [pending, setPending] = useState<{ input: MissingInfoRuleInput; found: MissingInfoOverview } | null>(null);
  const askToTurnOn = async (input: MissingInfoRuleInput) => {
    try {
      setPending({ input, found: await MissingInfoApi.preview(input) });
    } catch (err: any) {
      fail(t, err);
    }
  };

  const save = useMutation({
    mutationFn: (input: MissingInfoRuleInput) => MissingInfoApi.saveRule(input),
    onSuccess: (res) => {
      qc.setQueryData(RULES_KEY, res.rules);
      void qc.invalidateQueries({ queryKey: LIST_KEY });
      void qc.invalidateQueries({ queryKey: ['task-engine-missing-mine'] });
      notifications.show({
        color: 'success',
        message: res.created ? t('mi.createdN', { n: res.created }) : t('mi.saved'),
      });
      setPending(null);
    },
    onError: (err: any) => fail(t, err),
  });

  const make = useMutation({
    mutationFn: (body: Parameters<typeof MissingInfoApi.makeTasks>[0]) => MissingInfoApi.makeTasks(body),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: LIST_KEY });
      notifications.show({
        color: 'success',
        message:
          t('mi.createdN', { n: res.created }) +
          (res.alreadyHad ? ` · ${t('mi.alreadyN', { n: res.alreadyHad })}` : '') +
          (res.noAssignee ? ` · ${t('mi.noPersonN', { n: res.noAssignee })}` : ''),
      });
      setSelected([]);
    },
    onError: (err: any) => fail(t, err),
  });

  const [selected, setSelected] = useState<string[]>([]);
  const [view, setView] = useState<'user' | 'form' | 'question' | 'each'>('user');
  const [giveTo, setGiveTo] = useState<string | null>(null);

  if (rules.isLoading || list.isLoading) {
    return (
      <Center h={160}>
        <Loader />
      </Center>
    );
  }
  const data = list.data;
  const canMake = true; // the route itself refuses non-managers
  const assignTo = giveTo || undefined;

  return (
    <Stack gap="lg">
      <Stack gap={2}>
        <Title order={4}>{t('mi.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('mi.intro')}
        </Text>
      </Stack>
      {!isOwner && <Alert color="neutral">{t('mi.ownerOnly')}</Alert>}

      <RulesBlock
        rules={rules.data ?? []}
        blanks={new Map((data?.byForm ?? []).map((f) => [f.formId, f.submissions]))}
        canEdit={isOwner}
        people={people}
        onTurnOn={askToTurnOn}
        onChange={(input) => save.mutate(input)}
      />

      <Stack gap="sm">
        <Title order={5}>{t('mi.list')}</Title>
        {!data || !data.totalSubmissions ? (
          <Text c="dimmed" size="sm">
            {t('mi.listEmpty')}
          </Text>
        ) : (
          <>
            <Group justify="space-between" align="flex-end">
              <SegmentedControl
                value={view}
                onChange={(v) => setView(v as typeof view)}
                data={[
                  { value: 'user', label: t('mi.byUser') },
                  { value: 'form', label: t('mi.byForm') },
                  { value: 'question', label: t('mi.byQuestion') },
                  { value: 'each', label: t('mi.each') },
                ]}
              />
              <Group gap="xs" align="flex-end">
                <Select
                  size="xs"
                  w={180}
                  clearable
                  searchable
                  placeholder={t('mi.assignTo')}
                  data={people}
                  value={giveTo}
                  onChange={setGiveTo}
                />
                {myId && (
                  <Button size="xs" variant="default" loading={make.isPending} onClick={() => make.mutate({ all: true, assignTo: myId })}>
                    {t('mi.giveMe')}
                  </Button>
                )}
                <Button size="xs" loading={make.isPending} disabled={!canMake} onClick={() => make.mutate({ all: true, assignTo })}>
                  {t('mi.makeAll')}
                </Button>
              </Group>
            </Group>
            <Lists
              data={data}
              view={view}
              selected={selected}
              onSelect={setSelected}
              onMake={(body) => make.mutate({ ...body, assignTo })}
            />
            {view === 'each' && selected.length > 0 && (
              <Button loading={make.isPending} onClick={() => make.mutate({ submissionIds: selected, assignTo })}>
                {t('mi.makeSelected', { n: selected.length })}
              </Button>
            )}
          </>
        )}
      </Stack>

      <Modal opened={!!pending} onClose={() => setPending(null)} title={t('mi.previewTitle')}>
        {pending && (
          <Stack gap="sm">
            <Text>
              {pending.found.totalSubmissions
                ? t('mi.previewFound', { n: pending.found.totalSubmissions })
                : t('mi.previewNone')}
            </Text>
            {pending.found.byUser.slice(0, 5).map((u) => (
              <Text key={u.userId ?? 'x'} size="sm" c="dimmed">
                {u.name}: {t('mi.nSubs', { n: u.submissions })}
              </Text>
            ))}
            <Text size="sm">{pending.input.mode === 'auto' ? t('mi.previewAuto') : t('mi.previewManual')}</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPending(null)}>
                {t('common.cancel')}
              </Button>
              <Button loading={save.isPending} onClick={() => save.mutate(pending.input)}>
                {t('mi.confirmOn')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}

/** A form's answerable questions as picker options (nested groups included, formulas left out). */
function questionOptions(fields: unknown): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const f of list as { key?: string; label?: string; type?: string; fields?: unknown; children?: unknown }[]) {
      if (f.key && f.type !== 'formula' && f.type !== 'section') {
        out.push({ value: f.key, label: (f.label ?? f.key).trim() || f.key });
      }
      walk(f.fields);
      walk(f.children);
    }
  };
  walk(fields);
  return out;
}

/** One thing the follow-up can be turned on for: a group, a chain, a step or a form. */
interface Target {
  id: string;
  label: string;
  /** Steps are listed under their chain. */
  section?: string;
  /** Where it is on from when it has no rule of its own (a step whose chain is on, …). */
  from?: MissingInfoScope;
  fields?: unknown;
}

/**
 * Every place the follow-up can be on, one tab per level: the whole business,
 * then every group, chain, step and form with its own on/off. Nothing is hidden
 * behind a picker; what is on (or on from above) shows on its row.
 */
function RulesBlock({
  rules,
  blanks,
  canEdit,
  people,
  onTurnOn,
  onChange,
}: {
  rules: MissingInfoRule[];
  blanks: Map<string, number>;
  canEdit: boolean;
  people: { value: string; label: string }[];
  onTurnOn: (input: MissingInfoRuleInput) => void;
  onChange: (input: MissingInfoRuleInput) => void;
}) {
  const { t } = useTe();
  const groups = useQuery({ queryKey: ['task-engine-groups'], queryFn: () => TaskEngineAdmin.groups() });
  const chains = useQuery({ queryKey: ['task-engine-templates'], queryFn: () => TaskEngineAdmin.templates() });
  const forms = useOpsForms();
  const [tab, setTab] = useState<MissingInfoScope>('org');

  const ruleOf = (scope: MissingInfoScope, id: string | null) =>
    rules.find((r) => r.scope === scope && (r.targetId ?? null) === id);
  const isOn = (scope: MissingInfoScope, id: string | null) => !!ruleOf(scope, id)?.enabled;
  const orgOn = isOn('org', null);
  const formFields = (id: string | null) => forms.data?.find((f) => f.id === id)?.fields;

  const targets = useMemo((): Record<Exclude<MissingInfoScope, 'org'>, Target[]> => {
    const chainList = chains.data ?? [];
    // A rule of its own wins; otherwise the nearest level above that is on.
    const groupFrom = (ids: string[]) => (ids.some((g) => isOn('group', g)) ? 'group' : orgOn ? 'org' : undefined);
    return {
      group: (groups.data ?? []).map((g) => ({ id: g.id, label: g.path, from: orgOn ? 'org' : undefined })),
      chain: chainList.map((c) => ({ id: c.id, label: c.name, from: groupFrom(c.groupIds) })),
      step: chainList.flatMap((c) =>
        c.steps.map((s) => ({
          id: s.id,
          label: s.name,
          section: c.name,
          from: isOn('chain', c.id) ? 'chain' : groupFrom(c.groupIds),
        })),
      ),
      form: (forms.data ?? []).map((f) => ({ id: f.id, label: f.name, fields: f.fields, from: orgOn ? 'org' : undefined })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups.data, chains.data, forms.data, rules]);

  const onCount = (scope: MissingInfoScope) => rules.filter((r) => r.scope === scope && r.enabled).length;
  const orgRule = ruleOf('org', null);

  return (
    <Stack gap="sm">
      <Title order={5}>{t('mi.rules')}</Title>
      <Tabs value={tab} onChange={(v) => v && setTab(v as MissingInfoScope)}>
        <Tabs.List>
          {SCOPES.map((s) => {
            const n = onCount(s);
            return (
              <Tabs.Tab key={s} value={s}>
                {t(`mi.scope.${s}` as TeKey)}
                {s !== 'org' && n > 0 ? ` · ${t('mi.nOn', { n })}` : ''}
              </Tabs.Tab>
            );
          })}
        </Tabs.List>
      </Tabs>
      {tab === 'org' ? (
        orgRule ? (
          <RuleCard rule={orgRule} canEdit={canEdit} people={people} formFields={formFields} onTurnOn={onTurnOn} onChange={onChange} />
        ) : (
          <OffRow
            scope="org"
            label={t('mi.scope.org')}
            canEdit={canEdit}
            onTurnOn={() => onTurnOn({ scope: 'org', targetId: null, enabled: true, mode: 'manual' })}
          />
        )
      ) : (
        <TargetList
          key={tab}
          scope={tab}
          items={targets[tab]}
          ruleOf={(id) => ruleOf(tab, id)}
          blanks={tab === 'form' ? blanks : undefined}
          canEdit={canEdit}
          people={people}
          formFields={formFields}
          onTurnOn={onTurnOn}
          onChange={onChange}
        />
      )}
    </Stack>
  );
}

const ruleInput = (r: MissingInfoRule, patch: Partial<MissingInfoRuleInput>): MissingInfoRuleInput => ({
  scope: r.scope,
  targetId: r.targetId,
  ...patch,
});

/** One rule: on/off, how tasks are made, hours, questions (forms only) and who gets them. */
function RuleCard({
  rule: r,
  canEdit,
  people,
  formFields,
  onTurnOn,
  onChange,
}: {
  rule: MissingInfoRule;
  canEdit: boolean;
  people: { value: string; label: string }[];
  formFields: (id: string | null) => unknown;
  onTurnOn: (input: MissingInfoRuleInput) => void;
  onChange: (input: MissingInfoRuleInput) => void;
}) {
  const { t } = useTe();
  return (
    <Card withBorder radius="md" p="sm">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs">
            <Badge variant="light">{t(`mi.scope.${r.scope}` as TeKey)}</Badge>
            <Text fw={600}>{r.targetName ?? ''}</Text>
          </Group>
          <Switch
            checked={r.enabled}
            disabled={!canEdit}
            label={r.enabled ? t('mi.on') : t('mi.off')}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              if (on) onTurnOn(ruleInput(r, { enabled: true, mode: r.mode, assigneeUserIds: r.assigneeUserIds, dueHours: r.dueHours, questionKeys: r.questionKeys }));
              else onChange(ruleInput(r, { enabled: false }));
            }}
          />
        </Group>
        <Group align="flex-end" gap="sm">
          <Select
            size="xs"
            label={t('mi.mode')}
            allowDeselect={false}
            disabled={!canEdit}
            value={r.mode}
            onChange={(v) => v && onChange(ruleInput(r, { mode: v as 'auto' | 'manual' }))}
            data={[
              { value: 'auto', label: t('mi.mode.auto') },
              { value: 'manual', label: t('mi.mode.manual') },
            ]}
          />
          <NumberInput
            size="xs"
            w={110}
            min={1}
            max={1440}
            label={t('mi.dueHours')}
            disabled={!canEdit}
            defaultValue={r.dueHours}
            onBlur={(e) => {
              const n = Number(e.currentTarget.value);
              if (Number.isInteger(n) && n >= 1 && n !== r.dueHours) onChange(ruleInput(r, { dueHours: n }));
            }}
          />
          {r.scope === 'form' && (
            <MultiSelect
              size="xs"
              style={{ flex: 1, minWidth: 180 }}
              label={t('mi.questions')}
              description={t('mi.questionsHint')}
              searchable
              clearable
              disabled={!canEdit}
              data={questionOptions(formFields(r.targetId))}
              value={r.questionKeys ?? []}
              onChange={(v) => onChange(ruleInput(r, { questionKeys: v }))}
            />
          )}
          <MultiSelect
            size="xs"
            style={{ flex: 1, minWidth: 180 }}
            label={t('mi.assignees')}
            description={t('mi.assigneesHint')}
            searchable
            disabled={!canEdit}
            data={people}
            value={r.assigneeUserIds}
            onChange={(v) => onChange(ruleInput(r, { assigneeUserIds: v }))}
          />
        </Group>
      </Stack>
    </Card>
  );
}

/** A row with no rule yet: the name, where it is on from (if anywhere), and a switch to turn it on here. */
function OffRow({
  scope,
  label,
  from,
  canEdit,
  onTurnOn,
}: {
  scope: MissingInfoScope;
  label: string;
  from?: MissingInfoScope;
  canEdit: boolean;
  onTurnOn: () => void;
}) {
  const { t } = useTe();
  return (
    <Card withBorder radius="md" p="sm" style={{ opacity: from ? 1 : 0.75 }}>
      <Group justify="space-between" wrap="nowrap">
        <Group gap="xs">
          <Badge variant="light" color="gray">
            {t(`mi.scope.${scope}` as TeKey)}
          </Badge>
          <Text fw={600}>{label}</Text>
          {from && (
            <Badge size="xs" variant="light" color="success">
              {t('mi.onFrom', { level: t(`mi.scope.${from}` as TeKey) })}
            </Badge>
          )}
        </Group>
        <Switch checked={false} disabled={!canEdit} label={t('mi.off')} onChange={onTurnOn} />
      </Group>
    </Card>
  );
}

/** Every group / chain / step / form: rules first (on, then off), then the rest; search on top. */
function TargetList({
  scope,
  items,
  ruleOf,
  blanks,
  canEdit,
  people,
  formFields,
  onTurnOn,
  onChange,
}: {
  scope: MissingInfoScope;
  items: Target[];
  ruleOf: (id: string) => MissingInfoRule | undefined;
  blanks?: Map<string, number>;
  canEdit: boolean;
  people: { value: string; label: string }[];
  formFields: (id: string | null) => unknown;
  onTurnOn: (input: MissingInfoRuleInput) => void;
  onChange: (input: MissingInfoRuleInput) => void;
}) {
  const { t } = useTe();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const rank = (id: string) => (ruleOf(id)?.enabled ? 0 : ruleOf(id) ? 1 : 2);
  const shown = items
    .filter((it) => `${it.section ?? ''} ${it.label}`.toLowerCase().includes(needle))
    // Steps keep their chain order; everything else: on, then has a rule, then by name.
    .sort((a, b) => (scope === 'step' ? 0 : rank(a.id) - rank(b.id) || a.label.localeCompare(b.label)));

  return (
    <Stack gap="xs">
      <Group justify="space-between" align="flex-end">
        <Text size="xs" c="dimmed">
          {t('mi.listHint')}
        </Text>
        <TextInput size="xs" w={220} placeholder={t('mi.search')} value={q} onChange={(e) => setQ(e.currentTarget.value)} />
      </Group>
      {!shown.length && (
        <Text size="sm" c="dimmed">
          {t('mi.nothingHere')}
        </Text>
      )}
      {shown.map((it, i) => {
        const r = ruleOf(it.id);
        const n = blanks?.get(it.id) ?? 0;
        const header =
          it.section && it.section !== shown[i - 1]?.section ? (
            <Text size="sm" fw={600} c="dimmed" mt="xs">
              {it.section}
            </Text>
          ) : null;
        return (
          <React.Fragment key={it.id}>
            {header}
            {r ? (
              <Stack gap={2}>
                <RuleCard rule={r} canEdit={canEdit} people={people} formFields={formFields} onTurnOn={onTurnOn} onChange={onChange} />
                {r.enabled && n > 0 && (
                  <Text size="xs" c="dimmed" pl="sm">
                    {t('mi.forms.blankN', { n })}
                  </Text>
                )}
              </Stack>
            ) : (
              <OffRow
                scope={scope}
                label={it.label}
                from={it.from}
                canEdit={canEdit}
                onTurnOn={() => onTurnOn({ scope, targetId: it.id, enabled: true, mode: 'manual' })}
              />
            )}
          </React.Fragment>
        );
      })}
    </Stack>
  );
}

/** The three groupings, plus the one-by-one list with tick boxes. */
function Lists({
  data,
  view,
  selected,
  onSelect,
  onMake,
}: {
  data: MissingInfoOverview;
  view: 'user' | 'form' | 'question' | 'each';
  selected: string[];
  onSelect: (ids: string[]) => void;
  onMake: (body: { userId?: string; formId?: string; submissionIds?: string[] }) => void;
}) {
  const { t } = useTe();
  const lines = (c: { label: string; submissions: number }[]) =>
    c
      .slice(0, 4)
      .map((x) => `${x.label} (${x.submissions})`)
      .join(' · ');

  if (view === 'user')
    return (
      <Stack gap="xs">
        {data.byUser.map((u) => (
          <Card key={u.userId ?? 'none'} withBorder radius="md" p="sm">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Stack gap={2}>
                <Text fw={600}>
                  {u.name} · {t('mi.nSubs', { n: u.submissions })}
                </Text>
                <Text size="sm" c="dimmed">
                  {lines(u.forms)}
                </Text>
                <Text size="xs" c="dimmed">
                  {lines(u.questions)}
                </Text>
              </Stack>
              {u.userId && (
                <Button size="xs" variant="light" onClick={() => onMake({ userId: u.userId! })}>
                  {t('mi.makeFor')}
                </Button>
              )}
            </Group>
          </Card>
        ))}
      </Stack>
    );
  if (view === 'form')
    return (
      <Stack gap="xs">
        {data.byForm.map((f) => (
          <Card key={f.formId} withBorder radius="md" p="sm">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Stack gap={2}>
                <Text fw={600}>
                  {f.name} · {t('mi.nSubs', { n: f.submissions })}
                </Text>
                <Text size="sm" c="dimmed">
                  {lines(f.questions)}
                </Text>
                <Text size="xs" c="dimmed">
                  {lines(f.users)}
                </Text>
              </Stack>
              <Button size="xs" variant="light" onClick={() => onMake({ formId: f.formId })}>
                {t('mi.makeFor')}
              </Button>
            </Group>
          </Card>
        ))}
      </Stack>
    );
  if (view === 'question')
    return (
      <Stack gap="xs">
        {data.byQuestion.map((q) => (
          <Card key={`${q.formId}:${q.key}`} withBorder radius="md" p="sm">
            <Stack gap={2}>
              <Text fw={600}>
                {q.formName} › {q.label} · {t('mi.nSubs', { n: q.submissions })}
              </Text>
              <Text size="sm" c="dimmed">
                {lines(q.users)}
              </Text>
            </Stack>
          </Card>
        ))}
      </Stack>
    );
  return (
    <Stack gap="xs">
      {data.items.map((it) => {
        const checked = selected.includes(it.submissionId);
        return (
          <Card key={it.submissionId} withBorder radius="md" p="sm">
            <Group wrap="nowrap" align="flex-start">
              <Checkbox
                disabled={!!it.taskId}
                checked={checked}
                onChange={() => onSelect(checked ? selected.filter((x) => x !== it.submissionId) : [...selected, it.submissionId])}
              />
              <Stack gap={2} style={{ flex: 1 }}>
                <Group gap="xs">
                  <Text fw={600}>
                    {it.userName} · {it.formName}
                  </Text>
                  {it.taskId && (
                    <Badge size="xs" variant="light" color="success">
                      {t('mi.hasTask')}
                    </Badge>
                  )}
                </Group>
                <Text size="sm" c="dimmed">
                  {t('mi.blank', { list: it.missing.map((q) => (q.estimate != null ? `${q.label} (${t('mi.estimate', { value: q.estimate })})` : q.label)).join(', ') })}
                </Text>
              </Stack>
            </Group>
          </Card>
        );
      })}
    </Stack>
  );
}
