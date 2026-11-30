'use client';

import { Loader, MultiSelect, Stack, Switch, Tabs, Text, TextInput, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { DayView } from '@/components/morning-em/DayView';
import { GroupPicker } from '@/components/morning-em/GroupPicker';
import { MemberRules } from '@/components/morning-em/MemberRules';
import css from '@/components/morning-em/MorningEm.module.css';
import { RulesEditor, SaveRow, Section } from '@/components/morning-em/RulesEditor';
import {
  EM_KEY,
  RULE_SECTIONS,
  SECTION_RULES,
  changedOnly,
  cleanPatch,
  mergeDraft,
  withDraft,
  type EmSettings,
  type OrgDraft,
} from '@/components/morning-em/types';
import { useSaveEm } from '@/components/morning-em/useSaveEm';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import api from '@/utils/api';

const WHO = ['enabled', 'userIds'] as const;
const REPORT = ['reportGroupId', 'reportTime'] as const;
type CardKey = 'who' | 'report' | (typeof RULE_SECTIONS)[number];
const CARD_KEYS: Record<CardKey, readonly string[]> = { who: WHO, report: REPORT, ...SECTION_RULES };

/**
 * Settings → Morning EM: owner / admin set up the morning walk-through of calling members. Every
 * rule is a setting (numbers and times, which parts are asked, the owner's own questions, the call
 * rules for the AI, the score, the daily report), for everyone or for one member, and the team's
 * answers are read by day. Each card saves on its own and sends only what changed.
 */
export default function MorningEmSettingsPage() {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const canManage = !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(userProfile?.role ?? '');
  const { send, complain } = useSaveEm();
  const [draft, setDraft] = useState<OrgDraft>({});
  // The home dashboard links straight to the day view (?tab=day).
  const [startTab] = useState(() => {
    const tab = typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('tab') ?? '');
    return ['setup', 'member', 'day'].includes(tab) ? tab : 'setup';
  });
  const [saving, setSaving] = useState<CardKey | null>(null);

  const settingsQ = useQuery({
    queryKey: [...EM_KEY, 'settings'],
    queryFn: () => api.get<EmSettings>('/morning-em/settings'),
    enabled: canManage,
  });
  const membersQ = useQuery({
    queryKey: ['organization-members'],
    queryFn: () => api.get<Array<{ id: string; name: string; email: string; role: string }>>('/organizations/members'),
    enabled: canManage,
  });

  const saved = settingsQ.data;
  const form = useMemo(() => (saved ? { ...withDraft(saved, draft) } : null), [saved, draft]);
  const memberOptions = useMemo(
    () => (membersQ.data ?? []).map((m) => ({ value: m.id, label: m.name || m.email })),
    [membersQ.data],
  );

  if (!canManage) return <Text p="xl">{t('app.noPermission')}</Text>;

  const patchOf = (card: CardKey) =>
    saved ? changedOnly(draft as Record<string, unknown>, saved as unknown as Record<string, unknown>, CARD_KEYS[card]) : {};
  const discard = (card: CardKey) =>
    setDraft((d) => {
      const next: Record<string, unknown> = { ...d };
      for (const key of CARD_KEYS[card]) delete next[key];
      return next as OrgDraft;
    });
  const save = async (card: CardKey) => {
    if (!form) return;
    const clean = cleanPatch(patchOf(card), form);
    if ('problem' in clean) return complain(clean.problem);
    setSaving(card);
    if (await send(clean.patch)) discard(card);
    setSaving(null);
  };
  const footer = (card: CardKey) => (
    <SaveRow
      t={t}
      dirty={Object.keys(patchOf(card)).length > 0}
      saving={saving === card}
      onSave={() => void save(card)}
      onDiscard={() => discard(card)}
    />
  );

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>{t('webMorningEm.title')}</Title>
        <Text size="sm" c="dimmed">{t('webMorningEm.subtitle')}</Text>
      </div>

      {settingsQ.isError ? (
        <Text c="danger" size="sm">{t('webMorningEm.loadFailed')}</Text>
      ) : !form || !saved ? (
        <Loader />
      ) : (
        <Tabs defaultValue={startTab} keepMounted={false}>
          <Tabs.List mb="md">
            <Tabs.Tab value="setup">{t('webMorningEm.tab.setup')}</Tabs.Tab>
            <Tabs.Tab value="member">{t('webMorningEm.tab.member')}</Tabs.Tab>
            <Tabs.Tab value="day">{t('webMorningEm.tab.day')}</Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="setup">
            <Stack gap="md">
              <Section title={t('webMorningEm.section.who')} help={t('webMorningEm.section.whoHelp')} footer={footer('who')}>
                <Stack gap="md">
                  <Switch
                    checked={form.enabled}
                    onChange={(e) => setDraft((d) => ({ ...d, enabled: e.currentTarget.checked }))}
                    label={t('webMorningEm.enabled')}
                    description={t('webMorningEm.enabledHelp')}
                  />
                  <MultiSelect
                    label={t('webMorningEm.members')}
                    description={t('webMorningEm.membersHelp')}
                    placeholder={form.userIds.length ? undefined : t('webMorningEm.everyone')}
                    data={memberOptions}
                    value={form.userIds}
                    onChange={(userIds) => setDraft((d) => ({ ...d, userIds }))}
                    searchable
                    clearable
                  />
                </Stack>
              </Section>

              {RULE_SECTIONS.map((section) => (
                <Section
                  key={section}
                  title={t(`webMorningEm.section.${section}`)}
                  help={t(`webMorningEm.section.${section}Help`)}
                  footer={footer(section)}
                >
                  <RulesEditor
                    section={section}
                    value={form}
                    onChange={(change) => setDraft((d) => mergeDraft(d, change))}
                    defaultCoachRules={saved.defaultCoachRules ?? ''}
                  />
                </Section>
              ))}

              <Section title={t('webMorningEm.section.report')} help={t('webMorningEm.section.reportHelp')} footer={footer('report')}>
                <div className={css.grid}>
                  <GroupPicker value={form.reportGroupId} onChange={(reportGroupId) => setDraft((d) => ({ ...d, reportGroupId }))} />
                  <TextInput
                    type="time"
                    label={t('webMorningEm.report.time')}
                    description={t('webMorningEm.report.timeHelp')}
                    value={form.reportTime}
                    onChange={(e) => setDraft((d) => ({ ...d, reportTime: e.currentTarget.value }))}
                  />
                </div>
              </Section>
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="member">
            <MemberRules settings={saved} memberOptions={memberOptions} />
          </Tabs.Panel>

          <Tabs.Panel value="day">
            <DayView memberOptions={memberOptions} />
          </Tabs.Panel>
        </Tabs>
      )}
    </Stack>
  );
}
