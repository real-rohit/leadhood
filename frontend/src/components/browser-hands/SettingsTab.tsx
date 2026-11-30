'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Divider,
  Group,
  Loader,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Spoiler,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconLock } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  BROWSER_HANDS_KEYS,
  BROWSER_HANDS_LIMITS,
  BROWSER_LOOKUP_SOURCES,
  BrowserHandsService,
  type BrowserHandsSettings,
  type BrowserHandsSettingsPatch,
  type BrowserHandsStatus,
  type BrowserHandsWho,
  type BrowserLookupSource,
} from '@/services/browser-hands.service';
import { SiteListEditor } from './SiteListEditor';

const WHO: BrowserHandsWho[] = ['owner_admin', 'managers', 'all'];
const LISTS = ['allowedOrigins', 'approveEveryStepOrigins', 'blockedOrigins'] as const;
const SCALARS = ['enabled', 'who', 'debuggerAllowed', 'screenshots', 'visionPerDay'] as const;
const LOOKUP_KEYS = ['enabled', 'perDay', 'minGapSec', 'sources', 'aiFallback'] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Only what changed (saved settings are never overwritten with stale values). Lists go whole. */
function diff(saved: BrowserHandsSettings, form: BrowserHandsSettings): BrowserHandsSettingsPatch {
  const out: BrowserHandsSettingsPatch = {};
  for (const k of SCALARS) if (!same(saved[k], form[k])) (out as Record<string, unknown>)[k] = form[k];
  for (const k of LISTS) if (!same(saved[k], form[k])) out[k] = form[k];
  const lookup: NonNullable<BrowserHandsSettingsPatch['lookup']> = {};
  for (const k of LOOKUP_KEYS) if (!same(saved.lookup[k], form.lookup[k])) (lookup as Record<string, unknown>)[k] = form.lookup[k];
  if (!same(saved.lookup.quietHours, form.lookup.quietHours)) lookup.quietHours = { ...form.lookup.quietHours };
  if (Object.keys(lookup).length) out.lookup = lookup;
  return out;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Every Browser hands setting (owner / admin): the org switch, who may use it, the org site lists
 * (Leadhood's built-in lists shown read-only next to them), screenshots, the vision cap and the phone
 * lookup pace. The allowed-sites list can only be changed here (a person on the web page), never
 * over MCP. AI employees stay locked until the P4 release.
 */
export function SettingsTab({ status }: { status?: BrowserHandsStatus }) {
  const { t } = useT();
  const qc = useQueryClient();
  // No refetch on focus: it would replace changes the owner has not saved yet.
  const q = useQuery({ queryKey: BROWSER_HANDS_KEYS.settings, queryFn: BrowserHandsService.settings, refetchOnWindowFocus: false });
  const [form, setForm] = useState<BrowserHandsSettings | null>(null);
  useEffect(() => {
    if (q.data) setForm(q.data.settings);
  }, [q.data]);

  const save = useMutation({
    mutationFn: (patch: BrowserHandsSettingsPatch) => BrowserHandsService.updateSettings(patch),
    onSuccess: (res) => {
      qc.setQueryData(BROWSER_HANDS_KEYS.settings, (old: typeof q.data) => (old ? { ...old, settings: res.settings } : old));
      setForm(res.settings);
      qc.invalidateQueries({ queryKey: BROWSER_HANDS_KEYS.status });
      notifications.show({ color: 'primary', message: t('webBrowserHands.settings.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  if (q.isLoading || (!form && !q.isError)) return <Loader size="sm" />;
  if (q.isError || !q.data || !form)
    return (
      <Alert color="danger" variant="light">
        {(q.error as Error)?.message ?? t('webBrowserHands.settings.loadFailed')}
      </Alert>
    );

  const saved = q.data.settings;
  const builtIn = q.data.builtIn;
  const patch = diff(saved, form);
  const dirty = Object.keys(patch).length > 0;
  const quietOk = HHMM.test(form.lookup.quietHours.from) && HHMM.test(form.lookup.quietHours.to);
  const set = <K extends keyof BrowserHandsSettings>(k: K, v: BrowserHandsSettings[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const setLookup = <K extends keyof BrowserHandsSettings['lookup']>(k: K, v: BrowserHandsSettings['lookup'][K]) =>
    setForm((f) => (f ? { ...f, lookup: { ...f.lookup, [k]: v } } : f));
  const L = BROWSER_HANDS_LIMITS;
  const moduleOff = status && (!status.v2On || !status.moduleOn);

  return (
    <Stack gap="md">
      <Card withBorder radius="md" p="lg">
        <Stack gap="md">
          <Title order={4}>{t('webBrowserHands.settings.general')}</Title>
          {moduleOff && (
            <Alert color="warning" variant="light">
              {t('webBrowserHands.settings.moduleOff')}
            </Alert>
          )}
          <Switch
            label={t('webBrowserHands.settings.enabled')}
            description={t('webBrowserHands.settings.enabledHelp')}
            checked={form.enabled}
            onChange={(e) => set('enabled', e.currentTarget.checked)}
          />
          <Select
            label={t('webBrowserHands.settings.who')}
            description={t('webBrowserHands.settings.whoHelp')}
            data={WHO.map((w) => ({ value: w, label: t(`webBrowserHands.settings.who.${w}`) }))}
            value={form.who}
            onChange={(v) => v && set('who', v as BrowserHandsWho)}
            allowDeselect={false}
            w={320}
          />
          <Switch
            label={t('webBrowserHands.settings.debugger')}
            description={t('webBrowserHands.settings.debuggerHelp')}
            checked={form.debuggerAllowed}
            onChange={(e) => set('debuggerAllowed', e.currentTarget.checked)}
          />
          <div>
            <Text size="sm" fw={500}>
              {t('webBrowserHands.settings.screenshots')}
            </Text>
            <Text size="xs" c="dimmed" mb={6}>
              {t('webBrowserHands.settings.screenshotsHelp')}
            </Text>
            <SegmentedControl
              value={form.screenshots}
              onChange={(v) => set('screenshots', v as BrowserHandsSettings['screenshots'])}
              data={[
                { value: 'steps', label: t('webBrowserHands.settings.screenshots.steps') },
                { value: 'holds_only', label: t('webBrowserHands.settings.screenshots.holds_only') },
              ]}
            />
          </div>
          <NumberInput
            label={t('webBrowserHands.settings.visionPerDay')}
            description={t('webBrowserHands.settings.visionPerDayHelp', { min: L.visionPerDay.min, max: L.visionPerDay.max })}
            value={form.visionPerDay}
            onChange={(v) => set('visionPerDay', typeof v === 'number' ? v : Number(v) || 0)}
            min={L.visionPerDay.min}
            max={L.visionPerDay.max}
            clampBehavior="strict"
            allowDecimal={false}
            w={260}
          />
          <Group gap="xs" align="flex-start">
            <Switch
              label={t('webBrowserHands.settings.employees')}
              description={t('webBrowserHands.settings.employeesLocked')}
              checked={form.employees.enabled}
              disabled
              onChange={() => undefined}
            />
            <Badge color="neutral" variant="outline" leftSection={<IconLock size={12} />}>
              {t('webBrowserHands.settings.locked')}
            </Badge>
          </Group>
        </Stack>
      </Card>

      <Card withBorder radius="md" p="lg">
        <Stack gap="lg">
          <div>
            <Title order={4}>{t('webBrowserHands.settings.sites')}</Title>
            <Text size="sm" c="dimmed">
              {t('webBrowserHands.settings.sitesIntro')}
            </Text>
          </div>
          <SiteListEditor
            label={t('webBrowserHands.settings.allowedOrigins')}
            description={t('webBrowserHands.settings.allowedOriginsHelp')}
            value={form.allowedOrigins}
            onChange={(v) => set('allowedOrigins', v)}
            max={L.allowedOrigins}
          />
          <Divider />
          <SiteListEditor
            label={t('webBrowserHands.settings.approveEveryStep')}
            description={t('webBrowserHands.settings.approveEveryStepHelp')}
            value={form.approveEveryStepOrigins}
            onChange={(v) => set('approveEveryStepOrigins', v)}
            max={L.approveEveryStepOrigins}
            builtIn={builtIn.approveEveryStep}
          />
          <Divider />
          <SiteListEditor
            label={t('webBrowserHands.settings.blocked')}
            description={t('webBrowserHands.settings.blockedHelp')}
            value={form.blockedOrigins}
            onChange={(v) => set('blockedOrigins', v)}
            max={L.blockedOrigins}
            builtIn={builtIn.never}
            builtInLabel={t('webBrowserHands.settings.builtInNever')}
          />
          <Divider />
          <BuiltInList label={t('webBrowserHands.settings.guideOnly')} help={t('webBrowserHands.settings.guideOnlyHelp')} sites={builtIn.guideOnly} />
          <BuiltInList label={t('webBrowserHands.settings.ownApp')} help={t('webBrowserHands.settings.ownAppHelp')} sites={builtIn.ownApp} />
        </Stack>
      </Card>

      <Card withBorder radius="md" p="lg">
        <Stack gap="md">
          <div>
            <Title order={4}>{t('webBrowserHands.settings.lookup')}</Title>
            <Text size="sm" c="dimmed">
              {t('webBrowserHands.settings.lookupIntro')}
            </Text>
          </div>
          <Switch
            label={t('webBrowserHands.settings.lookupEnabled')}
            checked={form.lookup.enabled}
            onChange={(e) => setLookup('enabled', e.currentTarget.checked)}
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <NumberInput
              label={t('webBrowserHands.settings.perDay')}
              description={t('webBrowserHands.settings.range', { min: L.lookupPerDay.min, max: L.lookupPerDay.max })}
              value={form.lookup.perDay}
              onChange={(v) => setLookup('perDay', typeof v === 'number' ? v : Number(v) || L.lookupPerDay.min)}
              min={L.lookupPerDay.min}
              max={L.lookupPerDay.max}
              clampBehavior="strict"
              allowDecimal={false}
            />
            <NumberInput
              label={t('webBrowserHands.settings.minGapSec')}
              description={t('webBrowserHands.settings.minGapSecHelp', {
                min: L.lookupMinGapSec.min,
                max: L.lookupMinGapSec.max,
                jitter: L.lookupJitterSec,
              })}
              value={form.lookup.minGapSec}
              onChange={(v) => setLookup('minGapSec', typeof v === 'number' ? v : Number(v) || L.lookupMinGapSec.min)}
              min={L.lookupMinGapSec.min}
              max={L.lookupMinGapSec.max}
              clampBehavior="strict"
              allowDecimal={false}
            />
            <TextInput
              type="time"
              label={t('webBrowserHands.settings.quietFrom')}
              value={form.lookup.quietHours.from}
              onChange={(e) => setLookup('quietHours', { ...form.lookup.quietHours, from: e.currentTarget.value })}
              error={HHMM.test(form.lookup.quietHours.from) ? null : t('webBrowserHands.settings.badTime')}
            />
            <TextInput
              type="time"
              label={t('webBrowserHands.settings.quietTo')}
              value={form.lookup.quietHours.to}
              onChange={(e) => setLookup('quietHours', { ...form.lookup.quietHours, to: e.currentTarget.value })}
              error={HHMM.test(form.lookup.quietHours.to) ? null : t('webBrowserHands.settings.badTime')}
            />
          </SimpleGrid>
          <Text size="xs" c="dimmed">
            {t('webBrowserHands.settings.quietHelp')}
          </Text>
          <Checkbox.Group
            label={t('webBrowserHands.settings.sources')}
            description={t('webBrowserHands.settings.sourcesHelp')}
            value={form.lookup.sources}
            onChange={(v) => setLookup('sources', v as BrowserLookupSource[])}
          >
            <Group mt={4}>
              {BROWSER_LOOKUP_SOURCES.map((s) => (
                <Checkbox key={s} value={s} label={t(`webBrowserHands.source.${s}`)} />
              ))}
            </Group>
          </Checkbox.Group>
          <BuiltInList label={t('webBrowserHands.settings.lookupSites')} sites={builtIn.lookupSources} />
          <Switch
            label={t('webBrowserHands.settings.aiFallback')}
            description={t('webBrowserHands.settings.aiFallbackHelp')}
            checked={form.lookup.aiFallback}
            onChange={(e) => setLookup('aiFallback', e.currentTarget.checked)}
          />
        </Stack>
      </Card>

      <Group justify="flex-end">
        <Button variant="default" onClick={() => setForm(saved)} disabled={!dirty || save.isPending}>
          {t('webBrowserHands.settings.undo')}
        </Button>
        <Button
          onClick={() => save.mutate(patch)}
          loading={save.isPending}
          disabled={!dirty || !quietOk || !form.lookup.sources.length}
        >
          {t('webBrowserHands.settings.save')}
        </Button>
      </Group>
    </Stack>
  );
}

function BuiltInList({ label, help, sites }: { label: string; help?: string; sites: string[] }) {
  const { t } = useT();
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        <IconLock size={12} /> {label}
      </Text>
      {help && (
        <Text size="xs" c="dimmed">
          {help}
        </Text>
      )}
      <Spoiler maxHeight={56} showLabel={t('webBrowserHands.sites.showAll', { n: sites.length })} hideLabel={t('webBrowserHands.sites.showLess')}>
        <Group gap={4}>
          {sites.map((s) => (
            <Badge key={s} variant="outline" color="neutral" size="sm" tt="none">
              {s}
            </Badge>
          ))}
        </Group>
      </Spoiler>
    </Stack>
  );
}
