'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Menu,
  Paper,
  Popover,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBolt, IconCheck, IconClock, IconLanguage, IconMicrophone, IconPencil, IconSparkles, IconWand } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { SitesService } from '@/services/sites.service';
import { fromTokens } from '@/services/video-studio-library.service';
import {
  STUDIO_TOOL_AUTO,
  studioBuildOf,
  videoStudioService,
  type StudioAspect,
  type StudioBrollKind,
  type StudioBrollSlot,
  type StudioCostEstimate,
  type StudioGenerateTool,
  type StudioProjectDetail,
  type StudioScript,
} from '@/services/video-studio.service';
import { loose } from './StudioErrorCard';
import { STUDIO_CLIP_TIERS, type StudioClipTierId } from '../studio-tiers';
import {
  WIZARD_ASPECTS,
  WIZARD_LANGUAGES,
  WIZARD_LANGUAGE_SAMPLE,
  WIZARD_METHODS,
  WIZARD_METHOD_INFO,
  WIZARD_SECONDS,
  aspectKey,
  detectScriptLanguageCode,
  languageName,
  pastedDirectionCount,
  scriptSeconds,
  type WizardLanguage,
  type WizardMethod,
} from './wizard.util';

/** A card you pick (one of a few). A div with the button role: it may hold its own buttons. */
export function PickCard({ on, onClick, disabled, children, testId }: { on: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode; testId?: string }) {
  return (
    <Box
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-pressed={on}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onClick()}
      onKeyDown={(e) => {
        if (disabled || e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      data-testid={testId}
      data-on={on || undefined}
      style={{
        display: 'block',
        width: '100%',
        borderRadius: 12,
        padding: 12,
        border: on ? '2px solid var(--mantine-primary-color-filled)' : '1px solid var(--mantine-color-default-border)',
        background: on ? 'var(--mantine-primary-color-light)' : 'var(--mantine-color-body)',
        opacity: disabled ? 0.55 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        textAlign: 'left',
      }}
    >
      {children}
    </Box>
  );
}

// ================================================================ 1 · the way

export function MethodPicker({ value, onPick, locked }: { value: WizardMethod | null; onPick: (m: WizardMethod) => void; locked?: boolean }) {
  const { t } = useT();
  const router = useRouter();
  const tk = loose(t);
  return (
    <Stack gap="sm">
      {locked && <Text size="sm" c="dimmed">{t('webStudioWizard.method.locked')}</Text>}
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 3 }} spacing="sm">
        {WIZARD_METHODS.map((m) => {
          const info = WIZARD_METHOD_INFO[m];
          return (
            <PickCard key={m} on={value === m} onClick={() => onPick(m)} disabled={locked && value !== m} testId={`studio-method-${m}`}>
              <Stack gap={4}>
                <Group justify="space-between" wrap="nowrap" gap={4}>
                  <Text fw={700} size="sm">{tk(`webStudioWizard.method.${m}`)}</Text>
                  {value === m && (
                    <ThemeIcon size={18} radius="xl"><IconCheck size={12} /></ThemeIcon>
                  )}
                </Group>
                <Text size="xs">{tk(`webStudioWizard.method.${m}.line`)}</Text>
                <Text size="xs" c="dimmed">{t('webStudioWizard.method.need', { what: tk(`webStudioWizard.method.${m}.need`) })}</Text>
                <Group gap={4}>
                  <Badge size="xs" variant="light" color="neutral">{t('webStudioWizard.method.time', { min: info.minutes })}</Badge>
                  <Badge size="xs" variant="light" color={info.cost === 'high' ? 'warning' : info.cost === 'mid' ? 'series4' : 'success'}>
                    {tk(`webStudioWizard.method.cost.${info.cost}`)}
                  </Badge>
                </Group>
              </Stack>
            </PickCard>
          );
        })}
        {!locked && (
          // "Auto edit with a skill": its own short flow (upload, skill, cost, done), not a wizard way.
          <PickCard on={false} onClick={() => router.push('/dashboard/social/studio/auto')} testId="studio-method-auto">
            <Stack gap={4}>
              <Group gap={6} wrap="nowrap">
                <IconBolt size={16} />
                <Text fw={700} size="sm">{t('webStudioAutoEdit.method.title')}</Text>
              </Group>
              <Text size="xs">{t('webStudioAutoEdit.method.line')}</Text>
              <Text size="xs" c="dimmed">{t('webStudioWizard.method.need', { what: t('webStudioWizard.method.upload.need') })}</Text>
              <Group gap={4}>
                <Badge size="xs" variant="light" color="neutral">{t('webStudioAutoEdit.method.time')}</Badge>
                <Badge size="xs" variant="light" color="series4">{t('webStudioAutoEdit.method.cost')}</Badge>
              </Group>
            </Stack>
          </PickCard>
        )}
      </SimpleGrid>
    </Stack>
  );
}

// ================================================================ 2 · what it is about

export interface AboutValue {
  /** 'paste': the person's own script (language and length are read from it); 'write': the AI writes one from the topic. */
  mode: 'paste' | 'write';
  /** The pasted script. */
  script: string;
  topic: string;
  productId: string | null;
  offer: string;
  seconds: number;
  language: WizardLanguage;
  aspect: StudioAspect;
}

/** The language a video will speak: read from a pasted script (any language), else the one picked for the AI. */
export function aboutLanguage(v: AboutValue): string {
  return v.mode === 'paste' && v.script.trim() ? detectScriptLanguageCode(v.script) : v.language;
}

/** The step can go on: a pasted script, or a topic for the AI. */
export function aboutReady(v: AboutValue): boolean {
  return v.mode === 'paste' ? !!v.script.trim() : !!v.topic.trim();
}

/**
 * Step 2, the HeyGen way: paste the script (any language; the video speaks it in that language and
 * is as long as the script), or let the AI write one from a line about the video.
 */
export function AboutForm({ value, onChange, lockAspect }: { value: AboutValue; onChange: (v: AboutValue) => void; lockAspect?: boolean }) {
  const { t, locale } = useT();
  const tk = loose(t);
  const set = (patch: Partial<AboutValue>) => onChange({ ...value, ...patch });
  const code = detectScriptLanguageCode(value.script);
  const seconds = scriptSeconds(value.script);
  const directionCount = pastedDirectionCount(value.script);
  return (
    <Stack gap="md">
      <SegmentedControl
        value={value.mode}
        onChange={(m) => set({ mode: m as AboutValue['mode'] })}
        data={[
          { value: 'paste', label: t('webStudioWizard.about.modePaste') },
          { value: 'write', label: t('webStudioWizard.about.modeWrite') },
        ]}
        data-testid="studio-wizard-mode"
      />
      {value.mode === 'paste' ? (
        <Stack gap="xs">
          <Textarea
            label={t('webStudioWizard.about.scriptLabel')}
            placeholder={t('webStudioWizard.paste.placeholder')}
            autosize
            minRows={7}
            maxRows={18}
            value={value.script}
            onChange={(e) => set({ script: e.currentTarget.value })}
            data-testid="studio-wizard-script"
          />
          <Group gap="xs" wrap="wrap">
            <Badge variant="light" leftSection={<IconClock size={12} />}>
              {seconds ? t('webStudioWizard.paste.seconds', { n: seconds }) : t('webStudioWizard.paste.empty')}
            </Badge>
            {!!value.script.trim() && (
              <Badge variant="light" color="neutral" leftSection={<IconLanguage size={12} />}>
                {t('webStudioWizard.paste.languageIs', { name: languageName(code, locale, t('webStudioWizard.lang.hinglish')) })}
              </Badge>
            )}
          </Group>
          {directionCount > 0 && (
            <Text size="xs" c="teal" data-testid="studio-wizard-directions">
              {t('webStudioWizard.paste.directions', { n: directionCount })}
            </Text>
          )}
          <Text size="xs" c="dimmed">{t('webStudioWizard.about.pasteHelp')}</Text>
        </Stack>
      ) : (
        <AboutWriteFields value={value} onChange={onChange} />
      )}
      <Box>
        <Text size="sm" fw={500} mb={4}>{t('webStudioWizard.about.aspect')}</Text>
        <Group gap={6}>
          {WIZARD_ASPECTS.map((a) => (
            <Button key={a} size="xs" disabled={lockAspect && value.aspect !== a} variant={value.aspect === a ? 'filled' : 'default'} onClick={() => set({ aspect: a })}>
              {tk(`webStudioWizard.aspect.${aspectKey(a)}`)}
            </Button>
          ))}
        </Group>
      </Box>
    </Stack>
  );
}

/** "Write it for me": what the video is about, the product, an offer, the length and the language. */
function AboutWriteFields({ value, onChange }: { value: AboutValue; onChange: (v: AboutValue) => void }) {
  const { t } = useT();
  const tk = loose(t);
  const [q, setQ] = useState('');
  const products = useQuery({
    queryKey: ['video-products', q],
    queryFn: () => SitesService.products(q),
    staleTime: 30_000,
    retry: false,
  });
  const set = (patch: Partial<AboutValue>) => onChange({ ...value, ...patch });
  const productData = useMemo(
    () => (products.data ?? []).map((p) => ({ value: p.id, label: p.name })),
    [products.data],
  );
  return (
    <Stack gap="md">
      <Box>
        <Textarea
          label={t('webStudioWizard.about.topic')}
          placeholder={t('webStudioWizard.about.topicPlaceholder')}
          autosize
          minRows={2}
          maxRows={4}
          maxLength={200}
          value={value.topic}
          onChange={(e) => set({ topic: e.currentTarget.value })}
          data-testid="studio-wizard-topic"
        />
        <Button size="compact-xs" variant="subtle" mt={4} leftSection={<IconSparkles size={12} />} onClick={() => set({ topic: t('webStudioWizard.about.sampleText') })}>
          {t('webStudioWizard.about.sample')}
        </Button>
      </Box>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <Select
          label={t('webStudioWizard.about.product')}
          description={t('webStudioWizard.about.productHelp')}
          placeholder={t('webStudioWizard.about.productNone')}
          searchable
          clearable
          data={productData}
          value={value.productId}
          onChange={(v) => set({ productId: v })}
          searchValue={q}
          onSearchChange={setQ}
          nothingFoundMessage={t('webStudioWizard.about.productNone')}
          data-testid="studio-wizard-product"
        />
        <TextInput
          label={t('webStudioWizard.about.offer')}
          description=" "
          placeholder={t('webStudioWizard.about.offerPlaceholder')}
          maxLength={200}
          value={value.offer}
          onChange={(e) => set({ offer: e.currentTarget.value })}
        />
      </SimpleGrid>
      <Box>
        <Text size="sm" fw={500} mb={4}>{t('webStudioWizard.about.length')}</Text>
        <Group gap={6}>
          {WIZARD_SECONDS.map((n) => (
            <Button key={n} size="xs" variant={value.seconds === n ? 'filled' : 'default'} onClick={() => set({ seconds: n })}>
              {t('webStudioWizard.about.seconds', { n })}
            </Button>
          ))}
        </Group>
      </Box>
      <Box>
        <Text size="sm" fw={500}>{t('webStudioWizard.about.language')}</Text>
        <Text size="xs" c="dimmed" mb={4}>{t('webStudioWizard.about.languageHelp')}</Text>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
          {WIZARD_LANGUAGES.map((l) => (
            <PickCard key={l} on={value.language === l} onClick={() => set({ language: l })} testId={`studio-wizard-lang-${l}`}>
              <Text fw={700} size="sm">{tk(`webStudioWizard.lang.${l}`)}</Text>
              <Text size="xs" c="dimmed" lineClamp={2}>“{WIZARD_LANGUAGE_SAMPLE[l]}”</Text>
            </PickCard>
          ))}
        </SimpleGrid>
      </Box>
    </Stack>
  );
}

// ================================================================ 3 · the script

export function ScriptPanel({ detail, onChanged, onWrite, writing }: { detail: StudioProjectDetail; onChanged: () => void; /** Absent: the words were heard in the video, so there is no AI rewrite. */ onWrite?: () => void; writing: boolean }) {
  const { t } = useT();
  const tk = loose(t);
  const { project } = detail;
  const script = project.script;
  const save = useMutation({
    mutationFn: (next: StudioScript) => videoStudioService.updateProject(project.id, { script: next }),
    onSuccess: () => onChanged(),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  if (!script?.lines?.length) {
    return (
      <Stack gap="sm" align="flex-start">
        <Text size="sm" c="dimmed">{t('webStudioWizard.script.none')}</Text>
        <Button leftSection={<IconSparkles size={16} />} loading={writing} onClick={onWrite}>{t('webStudioWizard.script.write')}</Button>
      </Stack>
    );
  }
  const total = Math.round(script.lines.reduce((s, l) => s + (l.estSeconds || 0), 0));
  return (
    <Stack gap="xs">
      <Group justify="space-between" gap="xs">
        <Text size="xs" c="dimmed">
          {t('webStudioWizard.script.total', { n: total })} · {t('webStudioWizard.script.languageNow', { lang: tk(`webStudioWizard.lang.${langOf(project.language)}`) })}
        </Text>
        {onWrite && (
          <Button size="compact-xs" variant="subtle" leftSection={<IconSparkles size={12} />} loading={writing} onClick={onWrite}>
            {t('webStudioWizard.script.again')}
          </Button>
        )}
      </Group>
      {script.lines.map((line, i) => {
        const role = line.role ?? (i === 0 ? 'hook' : i === script.lines.length - 1 ? 'cta' : 'body');
        return (
          <ScriptLineRow
            key={line.id}
            projectId={project.id}
            role={role}
            text={fromTokens(line.text).text}
            seconds={line.estSeconds}
            saving={save.isPending}
            onSave={(text) => {
              if (text.trim() === fromTokens(line.text).text.trim()) return;
              save.mutate({ ...script, lines: script.lines.map((l) => (l.id === line.id ? { ...l, text } : l)) });
            }}
            lineId={line.id}
            onRewritten={onChanged}
          />
        );
      })}
    </Stack>
  );
}

const langOf = (code: string) => {
  const s = String(code || '').toLowerCase();
  if (s.includes('hinglish')) return 'hinglish';
  if (s === 'hi' || s.startsWith('hi-') || s === 'hindi') return 'hi';
  return 'en';
};

function ScriptLineRow({
  projectId,
  lineId,
  role,
  text,
  seconds,
  onSave,
  onRewritten,
  saving,
}: {
  projectId: string;
  lineId: string;
  role: string;
  text: string;
  seconds: number;
  onSave: (text: string) => void;
  onRewritten: () => void;
  saving: boolean;
}) {
  const { t } = useT();
  const tk = loose(t);
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState('');
  const rewrite = useMutation({
    mutationFn: (instruction: string) => videoStudioService.rewriteLine(projectId, lineId, instruction),
    onSuccess: () => {
      setOpen(false);
      setAsk('');
      onRewritten();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const color = role === 'cta' ? 'primary' : role === 'hook' ? 'warning' : 'neutral';
  return (
    <Paper withBorder radius="md" p="xs" data-testid="studio-wizard-line">
      <Group gap={6} mb={4} justify="space-between" wrap="nowrap">
        <Group gap={6} wrap="nowrap">
          <Badge size="xs" color={color} variant={role === 'body' ? 'light' : 'filled'}>{tk(`webStudioWizard.script.role.${role}`)}</Badge>
          <Text size="xs" c="dimmed">{t('webStudioWizard.script.sec', { n: Math.round((seconds || 0) * 10) / 10 })}</Text>
        </Group>
        <Popover opened={open} onChange={setOpen} position="bottom-end" withArrow shadow="md" width={300}>
          <Popover.Target>
            <ActionIcon size="sm" variant="subtle" aria-label={t('webStudioWizard.script.rewrite')} onClick={() => setOpen((o) => !o)}>
              <IconWand size={14} />
            </ActionIcon>
          </Popover.Target>
          <Popover.Dropdown>
            <Stack gap={6}>
              <Text size="xs" fw={600}>{t('webStudioWizard.script.rewrite')}</Text>
              <TextInput size="xs" placeholder={t('webStudioWizard.script.rewriteHint')} value={ask} onChange={(e) => setAsk(e.currentTarget.value)} />
              <Group gap={4}>
                <Button size="compact-xs" variant="default" disabled={rewrite.isPending} onClick={() => rewrite.mutate('Make this line more exciting and punchy; keep the meaning.')}>
                  {t('webStudioWizard.script.stronger')}
                </Button>
                <Button size="compact-xs" loading={rewrite.isPending} disabled={!ask.trim()} onClick={() => rewrite.mutate(ask.trim())}>
                  {t('webStudioWizard.change')}
                </Button>
              </Group>
            </Stack>
          </Popover.Dropdown>
        </Popover>
      </Group>
      <Textarea
        variant="unstyled"
        autosize
        minRows={1}
        maxRows={4}
        value={draft}
        disabled={saving}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={() => onSave(draft)}
        rightSection={<IconPencil size={12} style={{ opacity: 0.4 }} />}
      />
    </Paper>
  );
}

// ================================================================ 4 · what each line shows

const KIND_COST_KEY: Partial<Record<StudioBrollKind, 'image' | 'clip'>> = { ai_image: 'image', ai_video: 'clip' };

export function ScenesPanel({
  detail,
  estimate,
  askName,
  onAsk,
  onChanged,
  onOpenFull,
}: {
  detail: StudioProjectDetail;
  estimate: StudioCostEstimate | undefined;
  askName: string;
  onAsk: (prefill: string) => void;
  onChanged: () => void;
  onOpenFull: () => void;
}) {
  const { t } = useT();
  const tk = loose(t);
  const { cost } = useCreditText();
  const { project } = detail;
  const script = project.script;
  const build = studioBuildOf(project);
  const faceKey = build.presenter === 'camera' ? 'camera' : build.presenter === 'avatar' ? 'avatar' : 'none';
  const tools = useQuery({
    queryKey: ['video-studio', 'generate-tools', project.id, script?.brollSlots?.length ?? 0],
    queryFn: () => videoStudioService.generateTools({ projectId: project.id }),
    enabled: !!script?.brollSlots?.length,
    staleTime: 60_000,
    retry: false,
  });
  const reasons = useMemo(() => new Map((tools.data?.slots ?? []).map((s) => [s.slotId, s.suggestion?.reason ?? ''])), [tools.data]);
  // Scenes the person changed here show "You changed this" (kept in this browser).
  const mineKey = `studio.wizard.scenes.${project.id}`;
  const [mine, setMine] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(mineKey) || '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const markMine = (id: string) => {
    const next = new Set(mine).add(id);
    setMine(next);
    try {
      localStorage.setItem(mineKey, JSON.stringify([...next]));
    } catch {
      // Storage off: the mark lasts until the page closes.
    }
  };
  const changed = (slot: StudioBrollSlot) => mine.has(slot.id);
  const save = useMutation({
    mutationFn: (slots: StudioBrollSlot[]) => videoStudioService.updateProject(project.id, { script: { ...(script as StudioScript), brollSlots: slots } }),
    onSuccess: () => onChanged(),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  if (!script?.lines?.length) return <Text size="sm" c="dimmed">{t('webStudioWizard.scene.none')}</Text>;
  const slots = script.brollSlots ?? [];
  const perImage = estimate && estimate.aiImages ? estimate.imageUsd / estimate.aiImages : null;
  const perClip = estimate && estimate.aiVideoClips ? estimate.aiVideoUsd / estimate.aiVideoClips : null;
  const planned = slots.length > 0;
  const kinds: StudioBrollKind[] = ['none', 'product_photo', 'ai_image', 'ai_video'];
  const kindLabel = (k: StudioBrollKind) => (k === 'none' ? tk(`webStudioWizard.scene.kind.face.${faceKey}`) : tk(`webStudioWizard.scene.kind.${k}`));

  return (
    <Stack gap="xs">
      {estimate && (
        <Text size="xs" c="dimmed">{t('webStudioWizard.scene.total', { cost: cost(estimate.imageUsd + estimate.aiVideoUsd) })}</Text>
      )}
      {script.lines.map((line, i) => {
        const slot = slots.find((s) => s.lineId === line.id);
        const kind: StudioBrollKind = slot?.kind ?? 'none';
        const unit = KIND_COST_KEY[kind];
        const price = unit === 'image' ? perImage : unit === 'clip' ? perClip : 0;
        const reason = slot ? reasons.get(slot.id) || slot.description : '';
        // A pasted script has no scene slots yet: the AI plans them during the AI edit.
        const later = !planned;
        return (
          <Paper key={line.id} withBorder radius="md" p="xs" data-testid="studio-wizard-scene">
            <Group gap="sm" wrap="nowrap" align="flex-start">
              <Box style={{ width: 48, height: 48, borderRadius: 8, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--mantine-color-default-hover)' }}>
                <Text size="10px" fw={700} ta="center">{later ? 'AI' : kindLabel(kind)}</Text>
              </Box>
              <Box style={{ flex: 1, minWidth: 0 }}>
                <Text size="xs" c="dimmed">{t('webStudioWizard.scene.line', { n: i + 1 })}</Text>
                <Text size="sm" lineClamp={2}>{fromTokens(line.text).text}</Text>
                <Text size="xs" c={slot && changed(slot) ? 'primary' : 'dimmed'} lineClamp={2}>
                  {later
                    ? t('webStudioWizard.scene.planLater')
                    : slot && changed(slot)
                      ? t('webStudioWizard.youChose')
                      : t('webStudioWizard.aiChose', { why: reason || t('webStudioWizard.scene.aiDefault') })}
                </Text>
              </Box>
              <Stack gap={4} align="flex-end" style={{ flex: 'none' }}>
                {!later && <Text size="xs" fw={600}>{price ? cost(price) : t('webStudioWizard.free')}</Text>}
                <Menu position="bottom-end" withinPortal>
                  <Menu.Target>
                    <Button size="compact-xs" variant="default" disabled={!slot || save.isPending}>{t('webStudioWizard.change')}</Button>
                  </Menu.Target>
                  <Menu.Dropdown>
                    {kinds.map((k) => (
                      <Menu.Item
                        key={k}
                        leftSection={k === kind ? <IconCheck size={12} /> : undefined}
                        onClick={() => {
                          if (!slot || k === kind) return;
                          markMine(slot.id);
                          save.mutate(slots.map((s) => (s.id === slot.id ? { ...s, kind: k } : s)));
                        }}
                      >
                        {kindLabel(k)}
                      </Menu.Item>
                    ))}
                    <Menu.Divider />
                    <Menu.Item onClick={onOpenFull}>{t('webStudioWizard.scene.own')}</Menu.Item>
                    <Menu.Item onClick={() => onAsk(`${t('webStudioWizard.scene.line', { n: i + 1 })}: `)}>{t('webStudioWizard.scene.tell', { name: askName })}</Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              </Stack>
            </Group>
          </Paper>
        );
      })}
    </Stack>
  );
}

// ================================================================ 4b · who makes the AI clips

/** The clip quality tiers (FR-07: a quality, never an AI company). Tool ids are `tier:<id>`. */
export type WizardEngine = StudioClipTierId;

/** The tier a saved scene tool means ('auto' and older provider picks show as Smart Mix). */
export function engineOfTool(toolId: string | null | undefined): WizardEngine {
  const id = toolId || STUDIO_TOOL_AUTO;
  const tier = id.startsWith('tier:') ? id.slice(5) : '';
  return (STUDIO_CLIP_TIERS as readonly string[]).includes(tier) ? (tier as WizardEngine) : 'smart_mix';
}

export function EnginePanel({
  detail,
  tools,
  value,
  onPick,
}: {
  detail: StudioProjectDetail;
  tools: StudioGenerateTool[];
  value: WizardEngine;
  onPick: (e: WizardEngine) => void;
}) {
  const { t } = useT();
  const tk = loose(t);
  const clipsInVideo = (detail.project.script?.brollSlots ?? []).filter((s) => s.kind === 'ai_video').length;
  const rows = STUDIO_CLIP_TIERS.map((id) => ({ id, tool: tools.find((x) => x.id === `tier:${id}`) })).filter((r) => r.tool);
  return (
    <Stack gap="xs">
      {clipsInVideo === 0 && <Text size="xs" c="dimmed">{t('webStudioWizard.engine.noClips')}</Text>}
      {rows.map(({ id, tool }) => (
        <PickCard key={id} on={value === id} onClick={() => tool?.available && onPick(id)} testId={`studio-engine-${id}`}>
          <Group justify="space-between" wrap="nowrap" align="flex-start" gap="sm">
            <Box style={{ minWidth: 0 }}>
              <Group gap={6} wrap="nowrap">
                <Text fw={700} size="sm">{tk(`webStudioWizard.engine.${id}`)}</Text>
                {value === id && id === 'smart_mix' && <Badge size="xs" variant="outline">{t('webStudioWizard.aiChoseShort')}</Badge>}
              </Group>
              <Text size="xs" c="dimmed">{tk(`webStudioWizard.engine.${id}.line`)}</Text>
            </Box>
            <Stack gap={4} align="flex-end" style={{ flex: 'none' }}>
              <Badge size="xs" variant="light" color={tool?.available ? 'success' : 'neutral'}>
                {tk(`webStudioWizard.engine.status.${tool?.available ? 'ready' : 'off'}`)}
              </Badge>
              {tool?.credits != null && (
                <Text size="xs" c="dimmed">{t('webStudioWizard.engine.perClip5', { credits: tierCreditsPer5s(tool) })}</Text>
              )}
            </Stack>
          </Group>
        </PickCard>
      ))}
      <Text size="xs" c="dimmed">{t('webStudioWizard.engine.fallbackNote')}</Text>
    </Stack>
  );
}

/** Credits of a 5-second clip from a tier tool (its price is for `seconds`, per started 5 s). */
function tierCreditsPer5s(tool: StudioGenerateTool): number {
  const blocks = Math.max(1, Math.ceil((tool.seconds ?? 5) / 5));
  return Math.round((tool.credits ?? 0) / blocks);
}

/** The tool id the tier choice saves as build.sceneTool (null = the tier cannot be used now). */
export function toolForEngine(engine: WizardEngine, tools: StudioGenerateTool[]): string | null {
  const tool = tools.find((x) => x.id === `tier:${engine}`);
  return tool ? tool.id : null;
}

// ================================================================ 5a · before recording

export interface PrecheckState {
  upright: boolean;
  mic: boolean;
  lang: boolean;
}

/** Listens to the mic for 2.5 s: 'ok' when a voice is heard, 'low' when too quiet, 'denied' when blocked. */
async function measureMic(): Promise<'ok' | 'low' | 'denied'> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    let peak = 0;
    const started = performance.now();
    await new Promise<void>((resolve) => {
      const tick = () => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        peak = Math.max(peak, Math.sqrt(sum / buf.length));
        if (performance.now() - started > 2500) resolve();
        else requestAnimationFrame(tick);
      };
      tick();
    });
    stream.getTracks().forEach((tr) => tr.stop());
    void ctx.close().catch(() => undefined);
    // About -40 dBFS RMS is a quiet but usable voice at arm's length.
    return peak > 0.01 ? 'ok' : 'low';
  } catch {
    return 'denied';
  }
}

function CheckRow({ done, title, sub, onTap, extra, testId }: { done: boolean; title: string; sub: string; onTap: () => void; extra?: React.ReactNode; testId?: string }) {
  return (
    <PickCard on={done} onClick={onTap} testId={testId}>
      <Group gap="sm" wrap="nowrap">
        <ThemeIcon size={28} radius="xl" color={done ? 'success' : 'neutral'} variant={done ? 'filled' : 'light'}>
          {done ? <IconCheck size={14} /> : <IconMicrophone size={12} style={{ opacity: 0 }} />}
        </ThemeIcon>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Text size="sm" fw={600}>{title}</Text>
          <Text size="xs" c="dimmed">{sub}</Text>
          {extra}
        </Box>
      </Group>
    </PickCard>
  );
}

export function PrecheckPanel({ value, onChange, aspect, languageName, onChangeLanguage }: { value: PrecheckState; onChange: (v: PrecheckState) => void; aspect: StudioAspect; languageName: string; onChangeLanguage: () => void }) {
  const { t } = useT();
  const [mic, setMic] = useState<'idle' | 'listening' | 'ok' | 'low' | 'denied'>(value.mic ? 'ok' : 'idle');
  const testMic = () => {
    setMic('listening');
    void measureMic().then((r) => {
      setMic(r);
      onChange({ ...value, mic: r === 'ok' });
    });
  };
  const micSub =
    mic === 'ok' ? t('webStudioWizard.check.micOk') : mic === 'low' ? t('webStudioWizard.check.micLow') : mic === 'denied' ? t('webStudioWizard.check.micDenied') : mic === 'listening' ? t('webStudioWizard.check.listening') : t('webStudioWizard.check.micHelp');
  return (
    <Stack gap="xs" data-testid="studio-wizard-precheck">
      <Text size="sm" fw={600}>{t('webStudioWizard.check.title')}</Text>
      <CheckRow
        done={value.upright}
        title={aspect === '16:9' ? t('webStudioWizard.check.uprightWide') : t('webStudioWizard.check.upright')}
        sub={t('webStudioWizard.check.uprightHelp')}
        onTap={() => onChange({ ...value, upright: !value.upright })}
        testId="studio-check-upright"
      />
      <CheckRow done={value.mic} title={t('webStudioWizard.check.mic')} sub={micSub} onTap={testMic} testId="studio-check-mic" />
      <CheckRow
        done={value.lang}
        title={t('webStudioWizard.check.lang', { lang: languageName })}
        sub={t('webStudioWizard.check.langHelp')}
        onTap={() => onChange({ ...value, lang: !value.lang })}
        testId="studio-check-lang"
        extra={
          <Button size="compact-xs" variant="subtle" px={0} onClick={(e) => { e.stopPropagation(); onChangeLanguage(); }}>
            {t('webStudioWizard.check.langChange')}
          </Button>
        }
      />
    </Stack>
  );
}

// ================================================================ 6 · the cost

export function CostPanel({ estimate, engineLabel, avatar, loading }: { estimate: StudioCostEstimate | undefined; engineLabel: string; avatar: boolean; loading: boolean }) {
  const { t } = useT();
  const { cost, cap } = useCreditText();
  if (!estimate) return <Text size="sm" c="dimmed">{loading ? '…' : t('webStudioProcess.cost.none')}</Text>;
  const rows: Array<[string, string]> = [
    [t('webStudioWizard.cost.images', { n: estimate.aiImages }), estimate.imageUsd ? cost(estimate.imageUsd) : t('webStudioWizard.free')],
    [t('webStudioWizard.cost.clips', { n: estimate.aiVideoClips, engine: engineLabel }), estimate.aiVideoUsd ? cost(estimate.aiVideoUsd) : t('webStudioWizard.free')],
    [t('webStudioWizard.cost.voice'), estimate.ttsUsd ? cost(estimate.ttsUsd) : t('webStudioWizard.free')],
    [t('webStudioWizard.cost.avatar'), avatar ? t('webStudioWizard.cost.avatarNote') : '—'],
    [t('webStudioWizard.cost.edit'), t('webStudioWizard.free')],
  ];
  return (
    <Stack gap={6} data-testid="studio-wizard-cost">
      {rows.map(([k, v]) => (
        <Group key={k} justify="space-between" wrap="nowrap">
          <Text size="sm">{k}</Text>
          <Text size="sm" fw={600}>{v}</Text>
        </Group>
      ))}
      <Group justify="space-between" wrap="nowrap" pt={6} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
        <Text fw={700}>{t('webStudioWizard.cost.total')}</Text>
        <Text fw={700} data-testid="studio-wizard-cost-total">{estimate.totalUsd ? cost(estimate.totalUsd) : t('webStudioWizard.free')}</Text>
      </Group>
      <Text size="xs" c="dimmed">{t('webStudioWizard.cost.cap', { cap: cap(estimate.capUsd) })}</Text>
      {!estimate.withinCap && <Text size="sm" c="danger">{t('webStudioWizard.cost.overCap')}</Text>}
    </Stack>
  );
}

// ================================================================ 8 · style (what the AI chose)

export function DecoratePanel({ detail, onOpenEditor }: { detail: StudioProjectDetail; onOpenEditor: () => void }) {
  const { t } = useT();
  const tk = loose(t);
  const tl = detail.project.timeline;
  if (!tl) return <Text size="sm" c="dimmed">{t('webStudioWizard.previewEmpty')}</Text>;
  const anyTl = tl as unknown as {
    captions?: { words?: unknown[]; style?: string; preset?: string };
    audio?: { music?: { trackKey?: string | null } | null; enhance?: { preset?: string } | null };
    look?: { preset?: string } | string | null;
    transitions?: { default?: { type?: string } } | null;
    overlays?: Array<{ kind?: string }>;
  };
  const on = (v: boolean) => (v ? t('webStudioWizard.style.on') : t('webStudioWizard.style.off'));
  const look = typeof anyTl.look === 'string' ? anyTl.look : anyTl.look?.preset;
  const items: Array<{ key: string; value: string }> = [
    { key: 'captions', value: anyTl.captions?.words?.length ? anyTl.captions?.preset || anyTl.captions?.style || on(true) : on(false) },
    { key: 'music', value: on(!!anyTl.audio?.music?.trackKey) },
    { key: 'look', value: look || 'natural' },
    { key: 'voice', value: anyTl.audio?.enhance?.preset || on(false) },
    { key: 'transitions', value: anyTl.transitions?.default?.type || 'cut' },
    { key: 'brand', value: on(!!anyTl.overlays?.some((o) => o.kind === 'logo' || o.kind === 'cta')) },
  ];
  return (
    <Stack gap="xs">
      {items.map((it) => (
        <Paper key={it.key} withBorder radius="md" p="xs">
          <Group justify="space-between" wrap="nowrap" gap="sm">
            <Box style={{ minWidth: 0 }}>
              <Group gap={6} wrap="nowrap">
                <Text size="sm" fw={600}>{tk(`webStudioWizard.style.${it.key}`)}</Text>
                <Badge size="xs" variant="light">{it.value}</Badge>
              </Group>
              <Text size="xs" c="dimmed">{t('webStudioWizard.aiChose', { why: tk(`webStudioWizard.style.why.${it.key}`) })}</Text>
            </Box>
            <Button size="compact-xs" variant="default" onClick={onOpenEditor}>{t('webStudioWizard.change')}</Button>
          </Group>
        </Paper>
      ))}
    </Stack>
  );
}
