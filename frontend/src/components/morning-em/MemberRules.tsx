'use client';

import { Accordion, Badge, Button, Group, Modal, Select, Stack, Text } from '@mantine/core';
import { useMemo, useState } from 'react';
import { useT } from '@/i18n/app';
import css from './MorningEm.module.css';
import { RulesEditor, SaveRow, Section, type MemberMode } from './RulesEditor';
import {
  RULE_SECTIONS,
  SECTION_RULES,
  changedOnly,
  cleanPatch,
  mergeDraft,
  withDraft,
  type EmSettings,
  type RuleKey,
  type RulesDraft,
} from './types';
import { useSaveEm } from './useSaveEm';

const ALL_RULES = RULE_SECTIONS.flatMap((s) => SECTION_RULES[s] as readonly RuleKey[]);

/**
 * One member's own rules: the same editors as the shared setup, each rule marked as the member's
 * own or the shared value. What is set here replaces the shared value for that member only.
 */
export function MemberRules({ settings, memberOptions }: {
  settings: EmSettings;
  memberOptions: Array<{ value: string; label: string }>;
}) {
  const { t } = useT();
  const { send, complain } = useSaveEm();
  const [userId, setUserId] = useState<string | null>(null);
  const [draft, setDraft] = useState<RulesDraft>({});
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const nameOf = (id: string) => memberOptions.find((o) => o.value === id)?.label ?? t('webMorningEm.member.gone');
  const withOwn = Object.keys(settings.members ?? {});
  const savedOwn = useMemo<RulesDraft>(() => (userId ? settings.members?.[userId] ?? {} : {}), [settings.members, userId]);
  const effective = useMemo(() => withDraft(withDraft(settings, savedOwn), draft), [settings, savedOwn, draft]);
  const patch = changedOnly(draft as Record<string, unknown>, savedOwn as Record<string, unknown>, ALL_RULES);
  const dirty = Object.keys(patch).length > 0;
  const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

  const pick = (id: string | null) => {
    setUserId(id);
    setDraft({});
  };

  const save = async () => {
    if (!userId) return;
    const clean = cleanPatch(patch, effective);
    if ('problem' in clean) return complain(clean.problem);
    setBusy(true);
    if (await send({ members: { [userId]: clean.patch } })) setDraft({});
    setBusy(false);
  };

  const reset = async (rule: RuleKey) => {
    if (!userId) return;
    setDraft((d) => {
      const next = { ...d };
      delete next[rule];
      return next;
    });
    if (!has(savedOwn, rule)) return;
    setBusy(true);
    await send({ members: { [userId]: { [rule]: null } } });
    setBusy(false);
  };

  const clearAll = async () => {
    if (!userId) return;
    setBusy(true);
    if (await send({ members: { [userId]: null } })) setDraft({});
    setBusy(false);
    setConfirmClear(false);
  };

  const member: MemberMode = {
    isOwn: (rule) => has(savedOwn, rule) || has(draft, rule),
    reset: (rule) => void reset(rule),
    busy,
  };
  const ownIn = (section: (typeof RULE_SECTIONS)[number]) =>
    (SECTION_RULES[section] as readonly RuleKey[]).filter((rule) => member.isOwn(rule)).length;

  return (
    <Section title={t('webMorningEm.member.title')} help={t('webMorningEm.member.help')}>
      <Stack gap="md">
        <div>
          <Text size="xs" fw={600} c="dimmed" mb={6}>{t('webMorningEm.member.withOwn')}</Text>
          {withOwn.length === 0 ? (
            <Text size="sm" c="dimmed">{t('webMorningEm.member.noneOwn')}</Text>
          ) : (
            <div className={css.memberChips}>
              {withOwn.map((id) => (
                <button key={id} type="button" className={`${css.memberChip} ${id === userId ? css.memberChipActive : ''}`} onClick={() => pick(id)}>
                  {nameOf(id)}
                  <Badge size="xs" variant="light" color="primary">
                    {t('webMorningEm.member.ownCount', { n: Object.keys(settings.members[id] ?? {}).length })}
                  </Badge>
                </button>
              ))}
            </div>
          )}
        </div>

        <Select
          label={t('webMorningEm.member.pick')}
          placeholder={t('webMorningEm.member.pickPh')}
          data={memberOptions}
          value={userId}
          onChange={pick}
          searchable
          clearable
          maw={420}
        />

        {userId ? (
          <>
            <Accordion variant="separated" multiple defaultValue={['numbers']}>
              {RULE_SECTIONS.map((section) => (
                <Accordion.Item key={section} value={section}>
                  <Accordion.Control>
                    <Group gap="xs" wrap="wrap">
                      <Text fw={600} size="sm">{t(`webMorningEm.section.${section}`)}</Text>
                      {ownIn(section) ? (
                        <Badge size="xs" variant="light" color="primary">{t('webMorningEm.member.ownCount', { n: ownIn(section) })}</Badge>
                      ) : null}
                    </Group>
                  </Accordion.Control>
                  <Accordion.Panel>
                    <RulesEditor
                      section={section}
                      value={effective}
                      onChange={(change) => setDraft((d) => mergeDraft(d, change))}
                      member={member}
                      defaultCoachRules={settings.coachRules || settings.defaultCoachRules || ''}
                    />
                  </Accordion.Panel>
                </Accordion.Item>
              ))}
            </Accordion>
            <div className={css.sectionFoot}>
              <Button
                variant="subtle"
                color="danger"
                size="sm"
                style={{ marginRight: 'auto' }}
                disabled={busy || !has(settings.members ?? {}, userId)}
                onClick={() => setConfirmClear(true)}
              >
                {t('webMorningEm.member.clearAll')}
              </Button>
              <SaveRow t={t} dirty={dirty} saving={busy} onSave={() => void save()} onDiscard={() => setDraft({})} />
            </div>
          </>
        ) : null}
      </Stack>

      <Modal opened={confirmClear} onClose={() => setConfirmClear(false)} title={t('webMorningEm.member.clearAll')} centered>
        <Stack gap="md">
          <Text size="sm">{t('webMorningEm.member.clearAllConfirm', { name: userId ? nameOf(userId) : '' })}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmClear(false)}>{t('app.cancel')}</Button>
            <Button color="danger" loading={busy} onClick={() => void clearAll()}>{t('webMorningEm.member.clearAll')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Section>
  );
}
