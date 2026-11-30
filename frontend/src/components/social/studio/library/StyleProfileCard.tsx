'use client';

import { Alert, Badge, Box, Group, Paper, SimpleGrid, Stack, Text, ThemeIcon, Tooltip } from '@mantine/core';
import {
  IconAlertTriangle,
  IconBadgeCc,
  IconBolt,
  IconHandStop,
  IconLayoutList,
  IconMusic,
  IconPalette,
  IconSpeakerphone,
} from '@tabler/icons-react';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import type { StudioStyleProfile } from '@/services/video-studio-library.service';
import { cssVar } from '@/theme/tokens.generated';

const sec = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '–' : `${Math.round(n * 10) / 10}`);

/**
 * A colour the reference uses, as the AI wrote it ("warm beige", "deep green", "#C9A15A"). When
 * the browser knows the colour (the whole text or its last word) it shows a swatch; else text only.
 */
function cssColourOf(text: string): string | null {
  if (typeof window === 'undefined' || !window.CSS?.supports) return null;
  const t = text.trim().toLowerCase();
  const last = t.split(/\s+/).pop() ?? '';
  for (const c of [t, t.replace(/\s+/g, ''), last]) if (c && window.CSS.supports('color', c)) return c;
  return null;
}

function Swatch({ name }: { name: string }) {
  const colour = cssColourOf(name);
  return (
    <Group gap={6} wrap="nowrap">
      <Box
        w={18}
        h={18}
        style={{
          borderRadius: 4,
          border: `1px solid ${cssVar.border.strong}`,
          background: colour ?? cssVar.bg.subtle,
          flexShrink: 0,
        }}
        aria-hidden
      />
      <Text size="sm">{name}</Text>
    </Group>
  );
}

function Fact({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <Paper withBorder radius="md" p="sm">
      <Group gap="xs" mb={6} wrap="nowrap">
        <ThemeIcon variant="light" size={26} radius="md">{icon}</ThemeIcon>
        <Text size="sm" fw={600}>{title}</Text>
      </Group>
      <Stack gap={4}>{children}</Stack>
    </Paper>
  );
}

const pacingWord = (t: AppT, label: string) =>
  ['slow', 'medium', 'fast'].includes(label) ? t(`webStudioSkills.profile.pace.${label}` as AppKey) : label;

/**
 * A reference's style profile in plain words: pacing, the structure as a timeline, captions,
 * look with palette swatches, sound, call to action, warnings, and the "never copies" line.
 */
export function StyleProfileCard({ profile }: { profile: StudioStyleProfile }) {
  const { t } = useT();
  const total = Math.max(1, profile.durationSec || profile.structure.at(-1)?.endSec || 1);
  return (
    <Stack gap="md">
      <Group gap="xs" wrap="wrap">
        <Badge variant="light" tt="none">{t('webStudio.unit.seconds', { n: Math.round(profile.durationSec) })}</Badge>
        {profile.aspect !== 'other' && <Badge variant="light" color="neutral">{profile.aspect}</Badge>}
        <Badge variant="light" color={profile.source === 'stats' ? 'warning' : 'success'}>
          {t(`webStudioSkills.profile.source.${profile.source}`)}
        </Badge>
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <Fact icon={<IconBolt size={16} />} title={t('webStudioSkills.profile.pacing')}>
          <Text size="sm" fw={500}>{pacingWord(t, profile.pacing.label)}</Text>
          <Text size="xs" c="dimmed">
            {t('webStudioSkills.profile.pacingLine', {
              avg: sec(profile.pacing.avgShotSec),
              cuts: sec(profile.pacing.cutsPer10s),
            })}
          </Text>
          {profile.pacing.beatSynced && <Text size="xs" c="dimmed">{t('webStudioSkills.profile.beatSynced')}</Text>}
        </Fact>

        <Fact icon={<IconHandStop size={16} />} title={t('webStudioSkills.profile.hook')}>
          <Text size="sm" fw={500}>{profile.hook.type || '–'}</Text>
          {profile.hook.description && <Text size="xs" c="dimmed">{profile.hook.description}</Text>}
        </Fact>
      </SimpleGrid>

      {profile.structure.length > 0 && (
        <Fact icon={<IconLayoutList size={16} />} title={t('webStudioSkills.profile.structure')}>
          {/* The beats as one bar: each part as wide as it is long. */}
          <Group gap={2} wrap="nowrap" aria-hidden mb={6}>
            {profile.structure.map((b, i) => (
              <Tooltip key={i} label={`${b.label} · ${sec(b.startSec)}–${sec(b.endSec)} s`} withArrow>
                <Box
                  h={10}
                  style={{
                    flex: Math.max(0.5, b.endSec - b.startSec) / total,
                    borderRadius: 3,
                    background: i % 2 ? cssVar.action.primarySoft : cssVar.action.primary,
                  }}
                />
              </Tooltip>
            ))}
          </Group>
          <Stack gap={6}>
            {profile.structure.map((b, i) => (
              <Group key={i} gap="sm" wrap="nowrap" align="flex-start">
                <Text size="xs" c="dimmed" w={70} style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                  {sec(b.startSec)}–{sec(b.endSec)} s
                </Text>
                <Box>
                  <Text size="sm" fw={500}>{b.label}</Text>
                  {b.description && <Text size="xs" c="dimmed">{b.description}</Text>}
                </Box>
              </Group>
            ))}
          </Stack>
        </Fact>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <Fact icon={<IconBadgeCc size={16} />} title={t('webStudioSkills.profile.captions')}>
          {profile.captions.position === 'none' ? (
            <Text size="sm">{t('webStudioSkills.profile.noCaptions')}</Text>
          ) : (
            <>
              <Text size="sm">
                {t('webStudioSkills.profile.captionsLine', {
                  where: t(`webStudioSkills.profile.pos.${profile.captions.position}`),
                  words: profile.captions.wordsPerLine ?? '–',
                })}
              </Text>
              {profile.captions.animation && <Text size="xs" c="dimmed">{profile.captions.animation}</Text>}
              {profile.captions.casing === 'upper' && <Text size="xs" c="dimmed">{t('webStudioSkills.profile.upper')}</Text>}
              {profile.captions.colours.length > 0 && (
                <Group gap="sm" mt={4}>{profile.captions.colours.map((c) => <Swatch key={c} name={c} />)}</Group>
              )}
            </>
          )}
        </Fact>

        <Fact icon={<IconPalette size={16} />} title={t('webStudioSkills.profile.look')}>
          {profile.look.grade && <Text size="sm">{profile.look.grade}</Text>}
          {profile.look.palette.length > 0 ? (
            <Group gap="sm" mt={4}>{profile.look.palette.map((c) => <Swatch key={c} name={c} />)}</Group>
          ) : (
            !profile.look.grade && <Text size="sm" c="dimmed">–</Text>
          )}
          {profile.transitions.length > 0 && (
            <Text size="xs" c="dimmed" mt={4}>{t('webStudioSkills.profile.transitions', { list: profile.transitions.join(', ') })}</Text>
          )}
          {profile.cameraMoves.length > 0 && (
            <Text size="xs" c="dimmed">{t('webStudioSkills.profile.camera', { list: profile.cameraMoves.join(', ') })}</Text>
          )}
        </Fact>

        <Fact icon={<IconMusic size={16} />} title={t('webStudioSkills.profile.sound')}>
          <Text size="sm">
            {[
              profile.music.energy && t(`webStudioSkills.profile.energy.${profile.music.energy}`),
              profile.music.mood,
              profile.music.bpm ? `${Math.round(profile.music.bpm)} BPM` : null,
            ]
              .filter(Boolean)
              .join(' · ') || '–'}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webStudioSkills.profile.silence', { pct: Math.round((profile.sound.silenceShare || 0) * 100) })}
          </Text>
        </Fact>

        <Fact icon={<IconSpeakerphone size={16} />} title={t('webStudioSkills.profile.cta')}>
          <Text size="sm">{profile.cta.type || '–'}</Text>
          {profile.cta.atSec != null && (
            <Text size="xs" c="dimmed">{t('webStudioSkills.profile.ctaAt', { s: sec(profile.cta.atSec) })}</Text>
          )}
        </Fact>
      </SimpleGrid>

      {profile.rules.length > 0 && (
        <Paper radius="md" p="sm" bg={cssVar.bg.subtle}>
          <Text size="sm" fw={600} mb={4}>{t('webStudioSkills.profile.rules')}</Text>
          <Stack gap={2}>
            {profile.rules.map((r, i) => (
              <Text key={i} size="sm">• {r}</Text>
            ))}
          </Stack>
        </Paper>
      )}

      {profile.warnings.length > 0 && (
        <Alert color="warning" icon={<IconAlertTriangle size={16} />} p="sm" title={t('webStudioSkills.profile.warnings')}>
          <Stack gap={2}>
            {profile.warnings.map((w, i) => (
              <Text key={i} size="sm">{w}</Text>
            ))}
          </Stack>
        </Alert>
      )}

      <Alert color="info" p="sm">
        <Text size="sm">{t('webStudioSkills.profile.neverCopy')}</Text>
      </Alert>
    </Stack>
  );
}
