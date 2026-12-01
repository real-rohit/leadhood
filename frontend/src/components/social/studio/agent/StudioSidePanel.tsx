'use client';

import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Box, Button, Group, Image, Paper, Stack, Text } from '@mantine/core';
import { IconMessageCircleBolt, IconPencil } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { VideosService, aspectRatioCss, type MarketingVideo } from '@/services/videos.service';
import type { StudioAsset, StudioProjectDetail, StudioScriptLine } from '@/services/video-studio.service';
import { AgentInline, AskAgentButton, useStudioAgentAsk } from './AskAgent';
import { DirectorFace } from './DirectorFace';
import classes from './studio-agent.module.css';

export type StudioSideTab = 'script' | 'scenes' | 'preview' | 'steps';
export const STUDIO_SIDE_TABS: StudioSideTab[] = ['script', 'scenes', 'preview', 'steps'];

/** Same key PublishPanel uses for the finished video row. */
const VIDEOS_KEY = ['marketing-videos'];

/**
 * The studio's side panel: the live script, the scenes and the preview, read-mostly, each with
 * "Ask the agent to change this". The full manual steps (the old stepper) stay one tab away.
 */
export function StudioSidePanel({
  detail,
  tab,
  manual,
  onEditByHand,
}: {
  detail: StudioProjectDetail;
  tab: StudioSideTab;
  manual: ReactNode;
  /** Opens the manual steps on the script step. */
  onEditByHand: () => void;
}) {
  if (tab === 'steps') return <Box className={classes.sideScroll}>{manual}</Box>;
  return (
    <Box className={classes.sideScroll}>
      {tab === 'script' && <ScriptView detail={detail} onEditByHand={onEditByHand} />}
      {tab === 'scenes' && <ScenesView detail={detail} />}
      {tab === 'preview' && <PreviewView detail={detail} />}
    </Box>
  );
}

function NothingYet({ title, prefill, label }: { title: string; prefill: string; label: string }) {
  const { t } = useT();
  const ctx = useStudioAgentAsk();
  return (
    <Stack align="center" gap="sm" py="xl" ta="center">
      <DirectorFace state="idle" size={56} hue={ctx?.persona.hue} accessory={ctx?.persona.accessory} />
      <Text size="sm" c="dimmed" maw={300}>{title}</Text>
      {ctx?.enabled && (
        <Button size="xs" variant="light" color="series4" onClick={() => ctx.ask({ label, prefill })}>
          {t('webStudioAgent.ask.change', { name: ctx.persona.name })}
        </Button>
      )}
    </Stack>
  );
}

function roleLabel(t: ReturnType<typeof useT>['t'], line: StudioScriptLine, i: number) {
  if (line.role === 'hook') return t('webStudioAgent.script.hook');
  if (line.role === 'cta') return t('webStudioAgent.script.cta');
  return t('webStudioAgent.script.line', { n: i + 1 });
}

/** Small mark on a clickable card: click it to tell the agent what to change. */
const hint = <IconMessageCircleBolt size={14} className={classes.cardHint} aria-hidden />;

function ScriptView({ detail, onEditByHand }: { detail: StudioProjectDetail; onEditByHand: () => void }) {
  const { t } = useT();
  const ctx = useStudioAgentAsk();
  const script = detail.project.script;
  if (!script) {
    return <NothingYet title={t('webStudioAgent.script.none', { name: ctx?.persona.name ?? '' })} label={t('webStudioAgent.script.title')} prefill={t('webStudioAgent.prefill.writeScript')} />;
  }
  return (
    <Stack gap="sm">
      <Group justify="space-between" gap="xs" wrap="wrap">
        <Group gap={6}>
          <Badge variant="light" color="neutral">{script.language}</Badge>
          <Badge variant="light" color="neutral">{t('webStudio.unit.seconds', { n: Math.round(script.estSeconds) })}</Badge>
          {script.editedByUser && <Badge variant="outline" color="neutral">{t('webStudioAgent.script.edited')}</Badge>}
        </Group>
        <Group gap={6}>
          <AskAgentButton ask={{ label: t('webStudioAgent.script.title'), prefill: t('webStudioAgent.prefill.script'), focus: { type: 'step', id: 'script', label: t('webStudioAgent.script.title') } }} />
          <Button size="compact-xs" variant="subtle" color="neutral" leftSection={<IconPencil size={13} />} onClick={onEditByHand}>
            {t('webStudioAgent.manual.editByHand')}
          </Button>
        </Group>
      </Group>
      {script.lines.map((line, i) => {
        const label = roleLabel(t, line, i);
        return (
          <AgentInline key={line.id} focus={{ type: 'line', id: line.id, label, value: line.text.slice(0, 300) }}>
            <Paper withBorder radius="md" p="xs" className={classes.box} data-testid="studio-script-line">
              <Group justify="space-between" gap={6} wrap="nowrap" mb={2}>
                <Text size="xs" fw={600} c="dimmed" tt="uppercase">{label}</Text>
                <Group gap={6} wrap="nowrap">
                  <Text size="xs" c="dimmed">{t('webStudio.unit.seconds', { n: Math.round(line.estSeconds) })}</Text>
                  {hint}
                </Group>
              </Group>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{line.text}</Text>
            </Paper>
          </AgentInline>
        );
      })}
      {script.cta && !script.lines.some((l) => l.role === 'cta') && (
        <AgentInline focus={{ type: 'line', id: 'cta', label: t('webStudioAgent.script.cta'), value: script.cta.slice(0, 300) }}>
          <Paper withBorder radius="md" p="xs" className={classes.box}>
            <Group justify="space-between" gap={6} wrap="nowrap">
              <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t('webStudioAgent.script.cta')}</Text>
              {hint}
            </Group>
            <Text size="sm">{script.cta}</Text>
          </Paper>
        </AgentInline>
      )}
      {!!script.hashtags.length && (
        <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{script.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ')}</Text>
      )}
    </Stack>
  );
}

function assetFor(assets: StudioAsset[], slotId: string): StudioAsset | undefined {
  return assets.find((a) => a.slotId === slotId && a.previewUrl) ?? assets.find((a) => a.slotId === slotId);
}

function ScenesView({ detail }: { detail: StudioProjectDetail }) {
  const { t } = useT();
  const ctx = useStudioAgentAsk();
  const script = detail.project.script;
  const slots = script?.brollSlots ?? [];
  if (!slots.length) {
    return <NothingYet title={t('webStudioAgent.scenes.none', { name: ctx?.persona.name ?? '' })} label={t('webStudioAgent.scenes.title')} prefill={t('webStudioAgent.prefill.planScenes')} />;
  }
  return (
    <Stack gap="xs">
      {slots.map((slot, i) => {
        const n = i + 1;
        const asset = assetFor(detail.assets, slot.id);
        const label = t('webStudioAgent.scenes.scene', { n });
        const line = script?.lines.find((l) => l.id === slot.lineId);
        const src = asset?.previewUrl ? resolvePublicMediaUrl(asset.previewUrl) : null;
        return (
          <AgentInline key={slot.id} focus={{ type: 'scene', id: slot.id, label, value: slot.description?.slice(0, 300) }}>
          <Paper withBorder radius="md" p="xs" className={classes.box} data-testid="studio-scene">
            <Group gap="sm" wrap="nowrap" align="flex-start">
              <Box className={classes.thumb}>
                {src ? (
                  /\.(mp4|webm|mov)(\?|$)/i.test(src) ? (
                    <video src={src} muted playsInline preload="metadata" className={classes.thumbMedia} />
                  ) : (
                    <Image src={src} alt="" className={classes.thumbMedia} />
                  )
                ) : (
                  <Text size="xs" c="dimmed" fw={700}>{n}</Text>
                )}
              </Box>
              <Box style={{ flex: 1, minWidth: 0 }}>
                <Group justify="space-between" gap={4} wrap="nowrap">
                  <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                    <Text size="xs" fw={700}>{label}</Text>
                    <Badge size="xs" variant="light" color="neutral">{t(`webStudioAgent.kind.${slot.kind}`)}</Badge>
                    {asset && asset.status !== 'ready' && <Badge size="xs" variant="outline" color={asset.status === 'failed' ? 'danger' : 'neutral'}>{t(`webStudioAgent.asset.${asset.status}`)}</Badge>}
                  </Group>
                  {hint}
                </Group>
                <Text size="sm" lineClamp={3}>{slot.description || '—'}</Text>
                {line && <Text size="xs" c="dimmed" lineClamp={1} mt={2}>“{line.text}”</Text>}
              </Box>
            </Group>
          </Paper>
          </AgentInline>
        );
      })}
    </Stack>
  );
}

function PreviewView({ detail }: { detail: StudioProjectDetail }) {
  const { t } = useT();
  const ctx = useStudioAgentAsk();
  const { project } = detail;
  const videosQuery = useQuery({
    queryKey: VIDEOS_KEY,
    queryFn: () => VideosService.list(),
    enabled: !!project.videoId,
    staleTime: 15_000,
  });
  const video: MarketingVideo | undefined = project.videoId ? (videosQuery.data ?? []).find((v) => v.id === project.videoId) : undefined;
  const busy = project.status === 'processing' || project.status === 'rendering';
  const src = video?.status === 'done' && video.url ? resolvePublicMediaUrl(video.url) : null;
  return (
    <Stack gap="sm" align="center">
      <Box className={classes.preview} style={{ aspectRatio: aspectRatioCss(project.aspect) }}>
        {src ? (
          <video key={src} src={src} controls playsInline preload="metadata" className={classes.previewMedia} data-testid="studio-preview-video" />
        ) : (
          <Stack align="center" justify="center" gap="xs" h="100%" p="md" ta="center">
            <DirectorFace state={busy ? 'rendering' : 'idle'} size={64} progress={busy ? (project.progress || 0) / 100 : null} hue={ctx?.persona.hue} accessory={ctx?.persona.accessory} />
            <Text size="sm" c="dimmed">
              {busy ? t('webStudioAgent.preview.making', { pct: Math.round(project.progress || 0) }) : t('webStudioAgent.preview.none', { name: ctx?.persona.name ?? '' })}
            </Text>
          </Stack>
        )}
      </Box>
      {!busy && <AskAgentButton ask={{ label: t('webStudioAgent.preview.title'), prefill: src ? t('webStudioAgent.prefill.afterPreview') : t('webStudioAgent.prefill.makePreview'), focus: { type: 'preview', id: project.videoId ?? 'preview', label: t('webStudioAgent.preview.title') } }} />}
    </Stack>
  );
}
