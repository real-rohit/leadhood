'use client';

import {
  Alert,
  Box,
  Button,
  Card,
  Divider,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useT, type AppKey } from '@/i18n/app';
import { CreditCapInput } from '@/components/billing/CreditCapInput';
import { ASSISTANT_KEYS, AssistantService, type NudgeKind, type WatchSettings } from '@/services/assistant.service';
import { AGENT_SETTINGS_KEYS, AgentSettingsService, type WatchSettingsSetBy } from '@/services/assistant-settings.service';

export const NUDGE_KINDS: NudgeKind[] = ['handoff', 'promise_due', 'quote_waiting', 'going_cold', 'buying_signal', 'visit_tomorrow'];

/** Fields this card edits (copilotRules has its own card). */
type Field = Exclude<keyof WatchSettings, 'copilotRules'>;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Only the fields that differ from what was loaded (the server merges with definedOnly). */
export function watchSettingsDiff(saved: WatchSettings, draft: WatchSettings): Partial<WatchSettings> {
  const out: Partial<WatchSettings> = {};
  (Object.keys(draft) as (keyof WatchSettings)[]).forEach((k) => {
    if (k === 'copilotRules') return;
    if (!same(draft[k], saved[k])) (out as Record<string, unknown>)[k] = draft[k];
  });
  return out;
}

/**
 * Settings → AI → AI Agent: every org setting of the one `assistantWatch` object (spec §3.11 +
 * addendum C) except the rules list, with "Set by" provenance per field. Owner / admin.
 */
export function AgentSettingsCard() {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: ASSISTANT_KEYS.watchSettings,
    queryFn: () => AssistantService.watchSettings(),
    retry: false,
  });
  const { data: setBy } = useQuery({
    queryKey: AGENT_SETTINGS_KEYS.meta,
    queryFn: () => AgentSettingsService.meta(),
    retry: false,
  });
  const [draft, setDraft] = useState<WatchSettings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data) setDraft(data);
  }, [data]);

  const dirty = useMemo(() => (data && draft ? watchSettingsDiff(data, draft) : {}), [data, draft]);
  const hasChanges = Object.keys(dirty).length > 0;

  const save = async () => {
    setSaving(true);
    try {
      const saved = await AssistantService.updateWatchSettings(dirty);
      queryClient.setQueryData(ASSISTANT_KEYS.watchSettings, saved);
      void queryClient.invalidateQueries({ queryKey: AGENT_SETTINGS_KEYS.meta });
      notifications.show({ color: 'success', message: t('webAgentSettings.saved'), autoClose: 2500 });
    } catch (err) {
      notifications.show({
        color: 'danger',
        message: t('webAgentSettings.saveFailed', { reason: err instanceof Error ? err.message : String(err) }),
      });
    } finally {
      setSaving(false);
    }
  };

  const set = <K extends keyof WatchSettings>(k: K, v: WatchSettings[K]) =>
    setDraft((prev) => (prev ? { ...prev, [k]: v } : prev));
  const num = (v: string | number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const provenance = (...fields: Field[]) => <SetBy setBy={setBy} fields={fields} locale={locale} />;

  if (isLoading || !draft) {
    return (
      <Card withBorder radius="lg" p="lg">
        {isError ? (
          <Alert color="warning" icon={<IconAlertTriangle size={16} />}>
            {t('webAgentSettings.loadFailed')}
          </Alert>
        ) : (
          <Skeleton h={240} radius="md" />
        )}
      </Card>
    );
  }

  const nudges = draft.nudges ?? {};
  const prep = draft.nightlyPrep ?? { enabled: true, hour: 7 };

  return (
    <Card withBorder radius="lg" p="lg">
      <Stack gap="lg">
        <Section title={t('webAgentSettings.card.watch')} help={t('webAgentSettings.card.watchHelp')}>
          <Switch
            checked={draft.enabled}
            onChange={(e) => set('enabled', e.currentTarget.checked)}
            label={t('webAgent.watch.enabled')}
            description={t('webAgent.watch.enabledHelp')}
          />
          {provenance('enabled')}
          <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="sm">
            <NumberInput
              label={t('webAgent.watch.startHour')}
              min={0}
              max={23}
              value={draft.startHour}
              onChange={(v) => set('startHour', num(v, draft.startHour))}
            />
            <NumberInput
              label={t('webAgent.watch.endHour')}
              min={1}
              max={24}
              value={draft.endHour}
              onChange={(v) => set('endHour', num(v, draft.endHour))}
            />
            <NumberInput
              label={t('webAgent.watch.hotReplyMinutes')}
              description={t('webAgent.watch.minutes')}
              min={5}
              max={240}
              value={draft.hotReplyMinutes}
              onChange={(v) => set('hotReplyMinutes', num(v, draft.hotReplyMinutes))}
            />
            <NumberInput
              label={t('webAgent.watch.escalateAfter')}
              description={t('webAgent.watch.minutes')}
              min={15}
              max={1440}
              value={draft.escalateAfterMinutes}
              onChange={(v) => set('escalateAfterMinutes', num(v, draft.escalateAfterMinutes))}
            />
          </SimpleGrid>
          {provenance('startHour', 'endHour', 'hotReplyMinutes', 'escalateAfterMinutes')}
          <Switch
            checked={draft.notifyManagers}
            onChange={(e) => set('notifyManagers', e.currentTarget.checked)}
            label={t('webAgent.watch.notifyManagers')}
            description={t('webAgent.watch.notifyManagersHelp')}
          />
        </Section>

        <Divider />
        <Section title={t('webAgentSettings.card.nudges')} help={t('webAgentSettings.card.nudgesHelp')}>
          <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
            <NumberInput
              label={t('webAgent.settings.dailyInterjections.label')}
              description={t('webAgentSettings.dailyInterjectionsHelp')}
              min={1}
              max={5}
              value={draft.dailyInterjections ?? 3}
              onChange={(v) => set('dailyInterjections', num(v, draft.dailyInterjections ?? 3))}
            />
            <NumberInput
              label={t('webAgentSettings.handoffUrgentAfter')}
              description={t('webAgent.watch.minutes')}
              min={5}
              max={240}
              value={draft.handoffUrgentAfterMin ?? draft.hotReplyMinutes}
              onChange={(v) => set('handoffUrgentAfterMin', num(v, draft.handoffUrgentAfterMin ?? draft.hotReplyMinutes))}
            />
          </SimpleGrid>
          {provenance('dailyInterjections', 'handoffUrgentAfterMin')}
          <Text size="sm" fw={600}>
            {t('webAgent.settings.nudges.label')}
          </Text>
          <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing="xs">
            {NUDGE_KINDS.map((kind) => (
              <Switch
                key={kind}
                checked={nudges[kind] !== false}
                onChange={(e) => set('nudges', { ...nudges, [kind]: e.currentTarget.checked })}
                label={t(`webAgentSettings.nudge.${kind}` as AppKey)}
              />
            ))}
          </SimpleGrid>
          {provenance('nudges')}
        </Section>

        <Divider />
        <Section title={t('webAgentSettings.card.assist')} help={t('webAgentSettings.card.assistHelp')}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Select
              label={t('webAgent.settings.coachPrecompute.label')}
              description={t('webAgentSettings.coachPrecomputeHelp')}
              allowDeselect={false}
              value={draft.coachPrecompute ?? 'signals_while_open'}
              onChange={(v) => v && set('coachPrecompute', v as WatchSettings['coachPrecompute'])}
              data={(['off', 'signals_while_open', 'every_open_chat'] as const).map((v) => ({
                value: v,
                label: t(`webAgent.settings.coachPrecompute.${v}` as AppKey),
              }))}
            />
            <Select
              label={t('webAgent.settings.quoteMode.label')}
              description={t('webAgentSettings.quoteModeHelp')}
              allowDeselect={false}
              value={draft.quoteMode ?? 'draft_and_send'}
              onChange={(v) => v && set('quoteMode', v as WatchSettings['quoteMode'])}
              data={(['off', 'draft', 'draft_and_send'] as const).map((v) => ({
                value: v,
                label: t(`webAgent.settings.quoteMode.${v}` as AppKey),
              }))}
            />
          </SimpleGrid>
          {provenance('coachPrecompute', 'quoteMode')}
          <Switch
            checked={draft.callSummary !== false}
            onChange={(e) => set('callSummary', e.currentTarget.checked)}
            label={t('webAgent.settings.callSummary.label')}
            description={t('webAgentSettings.callSummaryHelp')}
          />
          {provenance('callSummary')}
          <Group align="flex-end" gap="md" wrap="wrap">
            <Switch
              checked={prep.enabled}
              onChange={(e) => set('nightlyPrep', { ...prep, enabled: e.currentTarget.checked })}
              label={t('webAgent.settings.nightlyPrep.label')}
              description={t('webAgentSettings.nightlyPrepHelp')}
            />
            <NumberInput
              w={180}
              label={t('webAgent.settings.nightlyPrep.hour')}
              min={0}
              max={23}
              disabled={!prep.enabled}
              value={prep.hour}
              onChange={(v) => set('nightlyPrep', { ...prep, hour: num(v, prep.hour) })}
            />
          </Group>
          {provenance('nightlyPrep')}
        </Section>

        <Divider />
        <Section title={t('webAgentSettings.card.memory')} help={t('webAgentSettings.card.memoryHelp')}>
          {(
            [
              ['memberMemoryEdit', 'webAgent.settings.memberMemoryEdit', 'webAgent.settings.memberMemoryEdit.help', true],
              ['ownerSeesMemberMemory', 'webAgent.settings.ownerSeesMemberMemory', 'webAgent.settings.ownerSeesMemberMemory.help', true],
              ['leadMemoryWrites', 'webAgent.settings.leadMemoryWrites.label', 'webAgentSettings.leadMemoryWritesHelp', false],
              ['directiveReports', 'webAgent.settings.directiveReports', 'webAgent.settings.directiveReports.help', true],
              ['directiveRestate', 'webAgent.settings.directiveRestate', 'webAgent.settings.directiveRestate.help', true],
              ['segmentRefresh', 'webAgent.settings.segmentRefresh', 'webAgent.settings.segmentRefresh.help', true],
            ] as Array<[Field, AppKey, AppKey, boolean]>
          ).map(([field, label, help, dflt]) => (
            <Box key={field}>
              <Switch
                checked={(draft[field] as boolean | undefined) ?? dflt}
                onChange={(e) => set(field, e.currentTarget.checked as never)}
                label={t(label)}
                description={t(help)}
              />
              {provenance(field)}
            </Box>
          ))}
        </Section>

        <Divider />
        <Section title={t('webAgentSettings.card.budget')} help={t('webAgentSettings.card.budgetHelp')}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Box>
              <CreditCapInput
                label={t('webAgent.watch.assistantDailyUsd')}
                description={t('webAgent.watch.assistantDailyUsdHelp')}
                maxUsd={1000}
                usd={draft.assistantDailyUsd ?? 2.5}
                onUsdChange={(v) => set('assistantDailyUsd', v ?? 0)}
              />
              {provenance('assistantDailyUsd')}
            </Box>
            <Box>
              <CreditCapInput
                label={t('webAgent.watch.memberDailyBudgetUsd')}
                description={t('webAgent.watch.memberDailyBudgetUsdHelp')}
                maxUsd={1000}
                usd={draft.memberDailyBudgetUsd ?? 0.4}
                onUsdChange={(v) => set('memberDailyBudgetUsd', v ?? 0)}
              />
              {provenance('memberDailyBudgetUsd')}
            </Box>
          </SimpleGrid>
        </Section>

        <Group justify="flex-end">
          <Button variant="default" disabled={!hasChanges || saving} onClick={() => setDraft(data ?? null)}>
            {t('webAgentSettings.reset')}
          </Button>
          <Button disabled={!hasChanges} loading={saving} onClick={() => void save()}>
            {t('webAgentSettings.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function Section({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <Stack gap="sm">
      <Box>
        <Text fw={700}>{title}</Text>
        <Text size="sm" c="dimmed">
          {help}
        </Text>
      </Box>
      {children}
    </Stack>
  );
}

/** "Set by {name} · {date}" for the most recent change among these fields. */
export function SetBy({ setBy, fields, locale }: { setBy?: WatchSettingsSetBy; fields: (keyof WatchSettings)[]; locale: string }) {
  const { t } = useT();
  const latest = fields
    .map((f) => setBy?.[f])
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  if (!latest) return null;
  const date = new Date(latest.at);
  return (
    <Text size="xs" c="dimmed">
      {t('webAgentSettings.setBy', {
        name: latest.byName || t('webAgentSettings.someone'),
        date: Number.isNaN(date.getTime()) ? latest.at : date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
      })}
    </Text>
  );
}
