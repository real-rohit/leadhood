'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Group,
  List,
  Modal,
  NumberInput,
  SegmentedControl,
  Skeleton,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSparkles } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { BrainTextEditor } from '@/components/ai-training/BrainTextEditor';
import {
  BRAIN_V3_KEYS,
  BRAIN_V3_SETUP_KEY,
  BrainV3SetupService,
  type SetupStatus,
  type SetupTopic,
} from '@/services/brain-v3.service';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Settings → AI → Models → "New AI" (F5): draft the new AI's setup from this workspace's own data,
 * review and edit the briefing and handbook, then Go live (approve + chat brain v3 mode and share).
 * Steps follow a checklist card (draft → review → go live); the review follows a draft card with
 * explicit approve. Owner / admin act; others read.
 */
export function NewAiSetupCard({ canChange }: { canChange: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: BRAIN_V3_SETUP_KEY, queryFn: () => BrainV3SetupService.status(), retry: false });
  const [briefing, setBriefing] = useState('');
  const [topics, setTopics] = useState<SetupTopic[]>([]);
  const [mode, setMode] = useState<'shadow' | 'live'>('shadow');
  const [percent, setPercent] = useState<number>(100);
  const [replace, setReplace] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (q.data?.draft) {
      setBriefing(q.data.draft.briefing);
      setTopics(q.data.draft.handbook);
    }
  }, [q.data?.draft?.versionId, q.data?.draft?.briefing]); // eslint-disable-line react-hooks/exhaustive-deps

  const onData = (next: SetupStatus) => qc.setQueryData(BRAIN_V3_SETUP_KEY, (old: SetupStatus | undefined) => ({ ...(old ?? {}), ...next }));
  const fail = (title: string) => (e: unknown) => notifications.show({ color: 'danger', title, message: errText(e) });

  const draft = useMutation({
    mutationFn: () => BrainV3SetupService.draft(),
    onSuccess: (next) => {
      onData(next);
      notifications.show({ color: 'success', message: t('webBrainV3Setup.drafted') });
    },
    onError: fail(t('webBrainV3Setup.draftFailed')),
  });
  const save = useMutation({
    mutationFn: () => BrainV3SetupService.edit({ briefing, handbook: topics }),
    onSuccess: (next) => {
      onData(next);
      notifications.show({ color: 'success', message: t('webBrainV3Setup.saved') });
    },
    onError: fail(t('webBrainV3Setup.saveFailed')),
  });
  const goLive = useMutation({
    mutationFn: () => BrainV3SetupService.goLive({ mode, rolloutPercent: percent, replace }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: BRAIN_V3_SETUP_KEY });
      qc.setQueryData(BRAIN_V3_KEYS.settings, res.settings);
      notifications.show({ color: 'success', message: t('webBrainV3Setup.wentLive') });
    },
    onError: fail(t('webBrainV3Setup.goLiveFailed')),
  });
  const platform = useMutation({
    mutationFn: (patch: Partial<SetupStatus['platform']>) => BrainV3SetupService.updatePlatform(patch),
    onSuccess: (p) => qc.setQueryData(BRAIN_V3_SETUP_KEY, (old: SetupStatus | undefined) => (old ? { ...old, platform: p } : old)),
    onError: fail(t('webBrainV3Setup.saveFailed')),
  });

  const head = (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <IconSparkles size={18} style={{ marginTop: 2, flexShrink: 0 }} />
      <Box>
        <Text fw={700}>{t('webBrainV3Setup.title')}</Text>
        <Text size="sm" c="dimmed">
          {t('webBrainV3Setup.help')}
        </Text>
      </Box>
    </Group>
  );

  if (q.isLoading)
    return (
      <Card withBorder radius="md" padding="lg" mt="lg">
        <Stack gap="sm">
          {head}
          <Skeleton height={32} width={220} />
        </Stack>
      </Card>
    );
  if (q.isError || !q.data)
    return (
      <Card withBorder radius="md" padding="lg" mt="lg">
        <Stack gap="sm">
          {head}
          <Alert color="danger" variant="light" title={t('webBrainV3Setup.loadFailed')}>
            {errText(q.error)}
          </Alert>
        </Stack>
      </Card>
    );

  const s = q.data;
  const d = s.draft;
  const edited = !!d && (briefing !== d.briefing || JSON.stringify(topics) !== JSON.stringify(d.handbook));
  const step = d ? 2 : s.live || s.seeded ? 3 : 1;
  const confirmGoLive = () => {
    if (mode === 'live' && typeof window !== 'undefined' && !window.confirm(t('webBrainV3.liveConfirm'))) return;
    goLive.mutate();
  };

  return (
    <Card withBorder radius="md" padding="lg" mt="lg">
      <Stack gap="md">
        {head}
        <Group gap="xs">
          {[t('webBrainV3Setup.step1'), t('webBrainV3Setup.step2'), t('webBrainV3Setup.step3')].map((label, i) => (
            <Badge key={label} variant={step > i + 1 ? 'light' : step === i + 1 ? 'filled' : 'outline'} color={step > i + 1 ? 'success' : 'primary'}>
              {i + 1}. {label}
            </Badge>
          ))}
          {s.purpose ? <Badge variant="outline">{s.purpose === 'support' ? t('webBrainV3Setup.purposeSupport') : t('webBrainV3Setup.purposeSales')}</Badge> : null}
        </Group>

        <Modal opened={editing} onClose={() => setEditing(false)} size="xl" title={t('webBrainEditor.title')}>
          <BrainTextEditor />
        </Modal>
        {(s.live || s.seeded) && !d ? (
          <Group>
            <Button variant="default" size="xs" onClick={() => setEditing(true)}>{t('webBrainEditor.open')}</Button>
          </Group>
        ) : null}
        {s.live || s.seeded ? (
          <Text size="sm">
            {s.live ? t('webBrainV3Setup.liveVersion', { n: s.live.versionNo }) : t('webBrainV3Setup.seededOnly')}{' '}
            {t('webBrainV3Setup.modeNow', { mode: s.mode, percent: s.rolloutPercent })}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">{t('webBrainV3Setup.nothingYet')}</Text>
        )}

        <Group>
          <Button
            variant={d ? 'default' : 'filled'}
            onClick={() => (!d || window.confirm(t('webBrainV3Setup.redraftConfirm'))) && draft.mutate()}
            loading={draft.isPending || s.running}
            disabled={!canChange}
          >
            {d ? t('webBrainV3Setup.redraft') : t('webBrainV3Setup.draft')}
          </Button>
          {s.estimateUsd != null ? (
            <Text size="xs" c="dimmed">{t('webBrainV3Setup.estimate', { usd: s.estimateUsd.toFixed(2) })}</Text>
          ) : null}
        </Group>

        {d ? (
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              {t('webBrainV3Setup.draftMeta', { sources: d.sourceCount, topics: d.handbook.length, facts: d.facts.length, limits: d.limits.length })}
            </Text>
            {d.warnings.length ? (
              <Alert color="warning" variant="light" title={t('webBrainV3Setup.warnings')}>
                <List size="sm">{d.warnings.map((w) => <List.Item key={w}>{w}</List.Item>)}</List>
              </Alert>
            ) : null}
            <Text size="sm">
              {t('webBrainV3Setup.diff', {
                added: d.diff.handbook.added.length,
                changed: d.diff.handbook.changed.length,
                removed: d.diff.handbook.removed.length,
                facts: d.diff.facts.added.length,
              })}
            </Text>

            <Textarea
              label={t('webBrainV3Setup.briefing')}
              description={t('webBrainV3Setup.briefingHelp')}
              autosize
              minRows={8}
              maxRows={24}
              value={briefing}
              onChange={(e) => setBriefing(e.currentTarget.value)}
              readOnly={!canChange}
            />

            <Accordion variant="contained" multiple>
              <Accordion.Item value="handbook">
                <Accordion.Control>{t('webBrainV3Setup.handbook', { n: topics.length })}</Accordion.Control>
                <Accordion.Panel>
                  <Stack gap="sm">
                    {topics.map((tp, i) => (
                      <Stack key={tp.topic + i} gap={4}>
                        <TextInput
                          size="xs"
                          label={tp.topic}
                          value={tp.title}
                          readOnly={!canChange}
                          onChange={(e) => {
                            const v = e.currentTarget.value;
                            setTopics((all) => all.map((x, j) => (j === i ? { ...x, title: v } : x)));
                          }}
                        />
                        <Textarea
                          size="xs"
                          autosize
                          minRows={2}
                          value={tp.body}
                          readOnly={!canChange}
                          onChange={(e) => {
                            const v = e.currentTarget.value;
                            setTopics((all) => all.map((x, j) => (j === i ? { ...x, body: v } : x)));
                          }}
                        />
                        {canChange ? (
                          <Group justify="flex-end">
                            <Button size="compact-xs" variant="subtle" color="danger" onClick={() => setTopics((all) => all.filter((_, j) => j !== i))}>
                              {t('webBrainV3Setup.removeTopic')}
                            </Button>
                          </Group>
                        ) : null}
                      </Stack>
                    ))}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
              <Accordion.Item value="facts">
                <Accordion.Control>{t('webBrainV3Setup.facts', { n: d.facts.length })}</Accordion.Control>
                <Accordion.Panel>
                  <Stack gap={6}>
                    {d.facts.map((f) => (
                      <Box key={f.key}>
                        <Group gap={6}>
                          <Text size="sm" fw={600}>{f.key}</Text>
                          {f.needsOwnerCheck ? <Badge size="xs" color="warning" variant="light">{t('webBrainV3Setup.needsCheck')}</Badge> : null}
                        </Group>
                        <Text size="sm">{f.value}</Text>
                        <Text size="xs" c="dimmed">{t('webBrainV3Setup.from', { refs: f.sources.join(', ') })}</Text>
                      </Box>
                    ))}
                    {d.rejectedFacts.length ? (
                      <Text size="xs" c="dimmed">{t('webBrainV3Setup.rejected', { n: d.rejectedFacts.length })}</Text>
                    ) : null}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
              <Accordion.Item value="limits">
                <Accordion.Control>{t('webBrainV3Setup.limits', { n: d.limits.length })}</Accordion.Control>
                <Accordion.Panel>
                  <List size="sm">{d.limits.map((l) => <List.Item key={l.key}>{l.rule}</List.Item>)}</List>
                </Accordion.Panel>
              </Accordion.Item>
              <Accordion.Item value="contacts">
                <Accordion.Control>{t('webBrainV3Setup.contacts', { n: d.teamContacts.length })}</Accordion.Control>
                <Accordion.Panel>
                  <Stack gap={4}>
                    {d.teamContacts.map((c) => (
                      <Group key={c.phone} gap={6}>
                        <Text size="sm">{c.name} · {c.phone} · {c.role}</Text>
                        {c.needsOwnerCheck ? <Badge size="xs" color="warning" variant="light">{t('webBrainV3Setup.notShared')}</Badge> : null}
                      </Group>
                    ))}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>

            {canChange ? (
              <Group justify="flex-end">
                <Button variant="default" disabled={!edited} loading={save.isPending} onClick={() => save.mutate()}>
                  {t('webBrainV3Setup.saveEdits')}
                </Button>
              </Group>
            ) : null}

            {canChange ? (
              <Card withBorder radius="sm" padding="md">
                <Stack gap="sm">
                  <Text fw={600}>{t('webBrainV3Setup.goLiveTitle')}</Text>
                  <Text size="sm" c="dimmed">{t('webBrainV3Setup.goLiveHelp')}</Text>
                  <Group align="flex-end">
                    <SegmentedControl
                      value={mode}
                      onChange={(v) => setMode(v as 'shadow' | 'live')}
                      data={[
                        { value: 'shadow', label: t('webBrainV3.modeShadow') },
                        { value: 'live', label: t('webBrainV3.modeLive') },
                      ]}
                    />
                    <NumberInput w={140} min={1} max={100} suffix="%" label={t('webBrainV3.rollout')} value={percent} onChange={(v) => setPercent(Math.max(1, Math.min(100, Number(v) || 1)))} />
                  </Group>
                  {s.live ? (
                    <Checkbox checked={replace} onChange={(e) => setReplace(e.currentTarget.checked)} label={t('webBrainV3Setup.replace', { n: s.live.versionNo })} />
                  ) : null}
                  <Group justify="flex-end">
                    <Button onClick={confirmGoLive} loading={goLive.isPending} disabled={edited || (!!s.live && !replace)}>
                      {t('webBrainV3Setup.goLive')}
                    </Button>
                  </Group>
                  {edited ? <Text size="xs" c="dimmed">{t('webBrainV3Setup.saveFirst')}</Text> : null}
                </Stack>
              </Card>
            ) : null}
          </Stack>
        ) : null}

        {s.canChangePlatform ? (
          <Card withBorder radius="sm" padding="md">
            <Stack gap="xs">
              <Text fw={600} size="sm">{t('webBrainV3Setup.platformTitle')}</Text>
              <Switch
                checked={s.platform.autoDraft}
                onChange={(e) => platform.mutate({ autoDraft: e.currentTarget.checked })}
                label={t('webBrainV3Setup.autoDraft')}
              />
              <Switch
                checked={s.platform.autoGoLive}
                onChange={(e) => platform.mutate({ autoGoLive: e.currentTarget.checked })}
                label={t('webBrainV3Setup.autoGoLive', { mode: s.platform.autoGoLiveMode, percent: s.platform.autoGoLivePercent })}
              />
              {s.platform.autoGoLive ? (
                <Group align="flex-end">
                  <SegmentedControl
                    size="xs"
                    value={s.platform.autoGoLiveMode}
                    onChange={(v) => platform.mutate({ autoGoLiveMode: v as 'shadow' | 'live' })}
                    data={[
                      { value: 'shadow', label: t('webBrainV3.modeShadow') },
                      { value: 'live', label: t('webBrainV3.modeLive') },
                    ]}
                  />
                  <NumberInput
                    size="xs"
                    w={120}
                    min={1}
                    max={100}
                    suffix="%"
                    defaultValue={s.platform.autoGoLivePercent}
                    onBlur={(e) => platform.mutate({ autoGoLivePercent: Math.max(1, Math.min(100, Number(e.currentTarget.value.replace('%', '')) || 100)) })}
                  />
                </Group>
              ) : null}
            </Stack>
          </Card>
        ) : null}
      </Stack>
    </Card>
  );
}
