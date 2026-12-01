'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Radio,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { useT, type AppT } from '@/i18n/app';
import { toolText } from '../studio-tiers';
import {
  STUDIO_TOOL_GROUPS,
  STUDIO_TOOL_IMPORT,
  STUDIO_TOOL_NEEDS,
  STUDIO_TOOL_OWN_MEDIA,
  STUDIO_VEO_MAX_REFERENCES,
  type StudioAsset,
  type StudioGenerateTool,
  type StudioToolNeed,
  type StudioToolSuggestion,
  type StudioVeoInputs,
} from '@/services/video-studio.service';
import { creditsForUsd, useCreditsPerUsd } from '@/utils/ai-credits-rate';

export interface GenerateWithChoice {
  tool: StudioGenerateTool;
  prompt?: string;
  veo?: StudioVeoInputs;
}

const isNeed = (code: string): code is StudioToolNeed => (STUDIO_TOOL_NEEDS as string[]).includes(code);
const isHttps = (v: string) => /^https:\/\/\S+$/i.test(v.trim());

/** "Free", "about 12 credits" or "Billed by your own plan". `rate` = credits per USD for a tool priced only in USD. */
export function studioToolCost(t: AppT, tool: Pick<StudioGenerateTool, 'costKind' | 'usd' | 'credits'>, rate = 0): string {
  if (tool.costKind === 'own_plan') return t('webStudioTools.cost.ownPlan');
  if (tool.costKind === 'free') return t('webStudioTools.cost.free');
  if ((tool.credits ?? 0) > 0) return t('webStudioTools.cost.credits', { n: tool.credits ?? 0 });
  if ((tool.usd ?? 0) > 0) return t('webStudioTools.cost.credits', { n: creditsForUsd(tool.usd, rate) ?? '…' });
  return t('webStudioTools.cost.free');
}

/** The tool's needs in words ("a product photo, a Gemini key"). Unknown codes are shown as sent. */
function needsText(t: AppT, needs: string[]): string {
  return needs.map((code) => (isNeed(code) ? t(`webStudioTools.need.${code}`) : code)).join(', ');
}

function ToolCard({
  tool,
  suggested,
  current,
}: {
  tool: StudioGenerateTool;
  suggested: boolean;
  current: boolean;
}) {
  const { t } = useT();
  const creditRate = useCreditsPerUsd();
  const facts = [
    t(`webStudioTools.speed.${tool.speed}`),
    tool.maxSeconds ? t('webStudioTools.maxSeconds', { n: tool.maxSeconds }) : t('webStudioTools.anyLength'),
    t('webStudioTools.aspects', { list: tool.aspects.join(' · ') }),
  ];
  return (
    <Radio.Card
      value={tool.id}
      disabled={!tool.available}
      radius="md"
      p="sm"
      style={{ opacity: tool.available ? 1 : 0.55, cursor: tool.available ? 'pointer' : 'not-allowed' }}
    >
      <Group wrap="nowrap" align="flex-start" gap="sm">
        <Radio.Indicator disabled={!tool.available} mt={2} />
        <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
          <Group justify="space-between" wrap="wrap" gap={6}>
            <Text size="sm" fw={600}>
              {toolText(tool, t).label}
            </Text>
            <Group gap={4} wrap="wrap">
              {suggested && (
                <Badge size="sm" variant="light" color="primary" leftSection={<IconSparkles size={10} />}>
                  {t('webStudioTools.badge.suggested')}
                </Badge>
              )}
              {current && (
                <Badge size="sm" variant="light" color="success">
                  {t('webStudioTools.badge.current')}
                </Badge>
              )}
              <Badge size="sm" variant="light" color={tool.costKind === 'credits' && (tool.usd ?? 0) > 0 ? 'warning' : 'neutral'}>
                {studioToolCost(t, tool, creditRate)}
              </Badge>
            </Group>
          </Group>
          <Text size="xs" c="dimmed">
            {toolText(tool, t).description}
          </Text>
          <Text size="xs" c="dimmed">
            {facts.join(' · ')}
            {tool.withAudio ? ` · ${t('webStudioTools.badge.audio')}` : ''}
          </Text>
          {tool.needs.length > 0 && (
            <Text size="xs" c="dimmed">
              {t('webStudioTools.needs', { list: needsText(t, tool.needs) })}
            </Text>
          )}
          {!tool.available && tool.unavailableReason && (
            <Text size="xs" c="danger">
              {tool.unavailableReason}
            </Text>
          )}
        </Stack>
      </Group>
    </Radio.Card>
  );
}

/** Photo thumbnails to pick one from (the last frame of "Frames to video"). */
function PhotoPick({ photos, value, onPick }: { photos: string[]; value: string; onPick: (url: string) => void }) {
  const { t } = useT();
  return (
    <SimpleGrid cols={{ base: 4, sm: 6 }} spacing={6}>
      {photos.map((url, i) => (
        <UnstyledButton
          key={url}
          onClick={() => onPick(url)}
          aria-pressed={value === url}
          aria-label={t('webStudioTools.veo.photoAlt', { n: i + 1 })}
          style={{
            aspectRatio: '1 / 1',
            borderRadius: 6,
            overflow: 'hidden',
            outline: value === url ? '2px solid var(--mantine-primary-color-filled)' : 'none',
            outlineOffset: 1,
            background: 'var(--color-overlay-media)',
          }}
        >
          <img
            src={url}
            alt={t('webStudioTools.veo.photoAlt', { n: i + 1 })}
            loading="lazy"
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </UnstyledButton>
      ))}
    </SimpleGrid>
  );
}

/**
 * The "Generate with" options of one B-roll slot, grouped (own media, Veo 3.1, other AI video,
 * external tools in the person's browser, AI picture, import a file), with cost, speed, length,
 * shapes and needs; greyed out with the reason when a tool cannot run. Marks the AI's suggestion
 * and the tool the slot uses now. Veo modes ask for their extra inputs. Choosing does not spend
 * anything: the caller asks about the cost first.
 */
export function GenerateWithPicker({
  tools,
  suggestion,
  currentToolId,
  productPhotos = [],
  veoClips = [],
  busy = false,
  onChoose,
  onCancel,
}: {
  tools: StudioGenerateTool[];
  suggestion?: StudioToolSuggestion | null;
  currentToolId?: string | null;
  /** The slot product's photos (default references / first frame; last frame to pick from). */
  productPhotos?: string[];
  /** This video's finished Veo clips (extend), newest first. */
  veoClips?: StudioAsset[];
  busy?: boolean;
  onChoose: (choice: GenerateWithChoice) => void;
  onCancel?: () => void;
}) {
  const { t } = useT();
  const creditRate = useCreditsPerUsd();
  const byId = useMemo(() => new Map(tools.map((tool) => [tool.id, tool])), [tools]);
  const firstPick = useMemo(() => {
    const s = suggestion?.toolId ? byId.get(suggestion.toolId) : undefined;
    if (s?.available) return s.id;
    return tools.find((tool) => tool.available)?.id ?? null;
  }, [byId, suggestion, tools]);

  const [selectedId, setSelectedId] = useState<string | null>(firstPick);
  const [prompt, setPrompt] = useState('');
  const [refUrls, setRefUrls] = useState<string[]>([]);
  const [firstFrame, setFirstFrame] = useState('');
  const [lastFrame, setLastFrame] = useState('');
  const [extendFrom, setExtendFrom] = useState<string | null>(null);
  useEffect(() => setSelectedId(firstPick), [firstPick]);

  const selected = selectedId ? byId.get(selectedId) ?? null : null;
  const mode = selected?.group === 'veo' ? selected.mode ?? 'text' : null;
  const takesPrompt = !!selected && selected.id !== STUDIO_TOOL_OWN_MEDIA && selected.id !== STUDIO_TOOL_IMPORT && mode !== 'extend';
  const lastMissing = mode === 'frames' && !isHttps(lastFrame);
  const suggestedTool = suggestion?.toolId ? byId.get(suggestion.toolId) : undefined;

  const choose = () => {
    if (!selected || !selected.available || lastMissing) return;
    const veo: StudioVeoInputs = {};
    if (mode === 'ingredients') {
      const refs = refUrls.filter(isHttps).slice(0, STUDIO_VEO_MAX_REFERENCES);
      if (refs.length) veo.referenceUrls = refs;
    }
    if (mode === 'frames') {
      if (isHttps(firstFrame)) veo.firstFrameUrl = firstFrame.trim();
      veo.lastFrameUrl = lastFrame.trim();
    }
    if (mode === 'extend' && extendFrom) veo.extendFromAssetId = extendFrom;
    onChoose({
      tool: selected,
      ...(takesPrompt && prompt.trim() ? { prompt: prompt.trim().slice(0, 1000) } : {}),
      ...(Object.keys(veo).length ? { veo } : {}),
    });
  };

  if (!tools.length) return <Text size="sm" c="dimmed">{t('webStudioTools.none')}</Text>;

  return (
    <Stack gap="md">
      {suggestion && suggestedTool && (
        <Alert color="primary" p="xs" icon={<IconSparkles size={16} />}>
          <Text size="sm">{t('webStudioTools.suggestedWhy', { tool: toolText(suggestedTool, t).label, reason: suggestion.reason })}</Text>
        </Alert>
      )}

      <Radio.Group value={selectedId} onChange={(v) => byId.get(v)?.available && setSelectedId(v)}>
        <Stack gap="md">
          {STUDIO_TOOL_GROUPS.map((group) => {
            const list = tools.filter((tool) => tool.group === group);
            if (!list.length) return null;
            return (
              <Stack key={group} gap={6}>
                <Text size="sm" fw={600}>
                  {t(`webStudioTools.group.${group}`)}
                </Text>
                {list.map((tool) => (
                  <ToolCard
                    key={tool.id}
                    tool={tool}
                    suggested={tool.id === suggestion?.toolId}
                    current={tool.id === currentToolId}
                  />
                ))}
              </Stack>
            );
          })}
        </Stack>
      </Radio.Group>

      {/* ---- Extra inputs of the picked Veo mode ---- */}
      {mode === 'ingredients' && (
        <Card withBorder radius="md" p="sm">
          <Stack gap="xs">
            <Text size="sm" fw={600}>{t('webStudioTools.veo.refTitle')}</Text>
            <Text size="xs" c="dimmed">{t('webStudioTools.veo.refDefault', { n: STUDIO_VEO_MAX_REFERENCES })}</Text>
            {productPhotos.length > 0 && (
              <SimpleGrid cols={{ base: 4, sm: 6 }} spacing={6}>
                {productPhotos.slice(0, STUDIO_VEO_MAX_REFERENCES).map((url, i) => (
                  <Box key={url} style={{ aspectRatio: '1 / 1', borderRadius: 6, overflow: 'hidden', background: 'var(--color-overlay-media)' }}>
                    <img src={url} alt={t('webStudioTools.veo.photoAlt', { n: i + 1 })} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </Box>
                ))}
              </SimpleGrid>
            )}
            <TagsInput
              label={t('webStudioTools.veo.refUrls', { n: STUDIO_VEO_MAX_REFERENCES })}
              placeholder={t('webStudioTools.veo.linkPlaceholder')}
              maxTags={STUDIO_VEO_MAX_REFERENCES}
              value={refUrls}
              onChange={(v) => setRefUrls(v.filter(isHttps))}
              acceptValueOnBlur
              clearable
            />
          </Stack>
        </Card>
      )}
      {mode === 'frames' && (
        <Card withBorder radius="md" p="sm">
          <Stack gap="sm">
            <Stack gap={4}>
              <Text size="sm" fw={600}>{t('webStudioTools.veo.firstTitle')}</Text>
              <Text size="xs" c="dimmed">{t('webStudioTools.veo.firstDefault')}</Text>
              <TextInput
                placeholder={t('webStudioTools.veo.firstPlaceholder')}
                value={firstFrame}
                onChange={(e) => setFirstFrame(e.currentTarget.value)}
              />
            </Stack>
            <Stack gap={4}>
              <Text size="sm" fw={600}>{t('webStudioTools.veo.lastTitle')}</Text>
              <Text size="xs" c="dimmed">{t('webStudioTools.veo.lastHelp')}</Text>
              {productPhotos.length > 0 ? (
                <PhotoPick photos={productPhotos} value={lastFrame} onPick={setLastFrame} />
              ) : (
                <Text size="xs" c="dimmed">{t('webStudioTools.veo.noPhotos')}</Text>
              )}
              <TextInput
                placeholder={t('webStudioTools.veo.lastPlaceholder')}
                value={lastFrame}
                onChange={(e) => setLastFrame(e.currentTarget.value)}
                error={lastMissing && lastFrame.trim() ? t('webStudioTools.veo.lastMissing') : undefined}
              />
            </Stack>
          </Stack>
        </Card>
      )}
      {mode === 'extend' && (
        <Select
          label={t('webStudioTools.veo.extendTitle')}
          allowDeselect={false}
          value={extendFrom ?? ''}
          onChange={(v) => setExtendFrom(v || null)}
          data={[
            { value: '', label: t('webStudioTools.veo.extendNewest') },
            ...veoClips.map((clip, i) => ({
              value: clip.id,
              label: clip.prompt ? `${t('webStudioTools.veo.extendClip', { n: i + 1 })} · ${clip.prompt.slice(0, 60)}` : t('webStudioTools.veo.extendClip', { n: i + 1 }),
            })),
          ]}
        />
      )}

      {takesPrompt && (
        <Textarea
          label={t('webStudioTools.prompt')}
          placeholder={t('webStudioTools.promptPlaceholder')}
          autosize
          minRows={2}
          maxRows={5}
          maxLength={1000}
          value={prompt}
          onChange={(e) => setPrompt(e.currentTarget.value)}
        />
      )}

      <Group justify="space-between" wrap="wrap" gap="xs">
        <Text size="xs" c={lastMissing ? 'danger' : 'dimmed'}>
          {!selected ? t('webStudioTools.pickOne') : lastMissing ? t('webStudioTools.veo.lastMissing') : studioToolCost(t, selected, creditRate)}
        </Text>
        <Group gap="xs">
          {onCancel && (
            <Button variant="default" disabled={busy} onClick={onCancel}>
              {t('webStudioTools.cancel')}
            </Button>
          )}
          <Button loading={busy} disabled={!selected?.available || lastMissing} onClick={choose}>
            {selected ? t('webStudioTools.use', { tool: toolText(selected, t).label }) : t('webStudioTools.button')}
          </Button>
        </Group>
      </Group>
    </Stack>
  );
}
