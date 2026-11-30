'use client';

import { useMemo, useState } from 'react';
import {
  Badge,
  Card,
  Code,
  Collapse,
  Grid,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  TagsInput,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useT, type AppKey } from '@/i18n/app';
import { cssVar } from '@/theme/tokens.generated';
import { CaptionPreview } from './CaptionPreview';
import { FONT_IDS, PRESET_IDS, resolveCaptionSpec, type Aspect, type CaptionPosition, type FontId, type PresetId } from './core';
import { DEMO_KEYWORDS, demoTimeline } from './demo-data';

const presetKey = (id: PresetId) => `webVideoStudio.preset.${id}` as AppKey;

/**
 * Captions demo: mock words from a marble Reel, every preset and option, live preview with the
 * shared runtime. Developers copy the Timeline JSON at the bottom into the editor / render.
 */
export function CaptionsDemo() {
  const { t } = useT();
  const [preset, setPreset] = useState<PresetId>('hormozi');
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [font, setFont] = useState<FontId | null>(null);
  const [position, setPosition] = useState<CaptionPosition | 'auto'>('auto');
  const [size, setSize] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [stroke, setStroke] = useState(1);
  const [uppercase, setUppercase] = useState<'auto' | 'on' | 'off'>('auto');
  const [keywords, setKeywords] = useState<string[]>(DEMO_KEYWORDS);
  const [punchIn, setPunchIn] = useState(true);
  const [lowerThirds, setLowerThirds] = useState(true);
  const [ctaCard, setCtaCard] = useState(true);
  const [sfx, setSfx] = useState(false);
  const [jsonOpen, { toggle: toggleJson }] = useDisclosure(false);

  const timeline = useMemo(() => {
    const tl = demoTimeline(preset);
    tl.aspect = aspect;
    tl.captions!.keywords = keywords;
    tl.captions!.options = {
      ...(font ? { font } : {}),
      ...(position !== 'auto' ? { position } : {}),
      ...(uppercase !== 'auto' ? { uppercase: uppercase === 'on' } : {}),
      size,
      speed,
      stroke,
      polish: { punchIn, lowerThirds, ctaCard, sfx },
    };
    return tl;
  }, [preset, aspect, font, position, size, speed, stroke, uppercase, keywords, punchIn, lowerThirds, ctaCard, sfx]);

  const spec = useMemo(() => resolveCaptionSpec(timeline), [timeline]);

  return (
    <Stack gap="md" p="md">
      <div>
        <Title order={2}>{t('webVideoStudio.demo.title')}</Title>
        <Text c="dimmed" size="sm">
          {t('webVideoStudio.demo.intro')}
        </Text>
      </div>
      <Grid gap="lg">
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Card withBorder padding="sm">
            <CaptionPreview timeline={timeline} maxHeight={620}>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: `linear-gradient(160deg, ${cssVar.video.captionGold}, ${cssVar.video.brandPrimary} 55%, ${cssVar.video.cardInk})`,
                }}
              />
            </CaptionPreview>
            <Group gap="xs" mt="sm">
              <Badge variant="light">{t('webVideoStudio.demo.pages', { n: spec.pages.length })}</Badge>
              <Badge variant="light" color="accent">
                {t('webVideoStudio.demo.zooms', { n: spec.zoomCues.length })}
              </Badge>
              <Badge variant="light" color="info">
                {t('webVideoStudio.demo.sounds', { n: spec.sfxCues.length })}
              </Badge>
            </Group>
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 7 }}>
          <Stack gap="md">
            <div>
              <Text fw={600} size="sm" mb={6}>
                {t('webVideoStudio.demo.style')}
              </Text>
              <SimpleGrid cols={{ base: 2, sm: 5 }} spacing="xs">
                {PRESET_IDS.map((id) => (
                  <UnstyledButton
                    key={id}
                    onClick={() => setPreset(id)}
                    aria-pressed={preset === id}
                    style={{
                      border: `1px solid ${preset === id ? cssVar.action.primary : cssVar.border.default}`,
                      background: preset === id ? cssVar.action.primarySoft : cssVar.bg.card,
                      borderRadius: 'var(--mantine-radius-md)',
                      padding: '8px 10px',
                    }}
                  >
                    <Text size="sm" fw={600}>
                      {t(presetKey(id))}
                    </Text>
                  </UnstyledButton>
                ))}
              </SimpleGrid>
            </div>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <div>
                <Text size="sm" fw={600} mb={4}>
                  {t('webVideoStudio.demo.shape')}
                </Text>
                <SegmentedControl fullWidth value={aspect} onChange={(v) => setAspect(v as Aspect)} data={['9:16', '4:5', '1:1', '16:9']} />
              </div>
              <div>
                <Text size="sm" fw={600} mb={4}>
                  {t('webVideoStudio.demo.position')}
                </Text>
                <SegmentedControl
                  fullWidth
                  value={position}
                  onChange={(v) => setPosition(v as CaptionPosition | 'auto')}
                  data={[
                    { value: 'auto', label: t('webVideoStudio.demo.auto') },
                    { value: 'top', label: t('webVideoStudio.demo.top') },
                    { value: 'middle', label: t('webVideoStudio.demo.middle') },
                    { value: 'bottom', label: t('webVideoStudio.demo.bottom') },
                  ]}
                />
              </div>
              <Select
                label={t('webVideoStudio.demo.font')}
                placeholder={t('webVideoStudio.demo.presetFont')}
                clearable
                value={font}
                onChange={(v) => setFont(v as FontId | null)}
                data={FONT_IDS.map((id) => ({ value: id, label: id === 'noto' ? 'Noto Sans' : id[0].toUpperCase() + id.slice(1) }))}
              />
              <div>
                <Text size="sm" fw={600} mb={4}>
                  {t('webVideoStudio.demo.uppercase')}
                </Text>
                <SegmentedControl
                  fullWidth
                  value={uppercase}
                  onChange={(v) => setUppercase(v as 'auto' | 'on' | 'off')}
                  data={[
                    { value: 'auto', label: t('webVideoStudio.demo.auto') },
                    { value: 'on', label: t('webVideoStudio.demo.on') },
                    { value: 'off', label: t('webVideoStudio.demo.off') },
                  ]}
                />
              </div>
            </SimpleGrid>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <div>
                <Text size="sm" fw={600}>
                  {t('webVideoStudio.demo.size')}
                </Text>
                <Slider min={0.6} max={1.6} step={0.05} value={size} onChange={setSize} label={(v) => `${Math.round(v * 100)}%`} />
              </div>
              <div>
                <Text size="sm" fw={600}>
                  {t('webVideoStudio.demo.speed')}
                </Text>
                <Slider min={0.5} max={2} step={0.1} value={speed} onChange={setSpeed} label={(v) => `${v.toFixed(1)}×`} />
              </div>
              <div>
                <Text size="sm" fw={600}>
                  {t('webVideoStudio.demo.outline')}
                </Text>
                <Slider min={0} max={2} step={0.1} value={stroke} onChange={setStroke} label={(v) => `${Math.round(v * 100)}%`} />
              </div>
            </SimpleGrid>
            <TagsInput
              label={t('webVideoStudio.demo.keywords')}
              description={t('webVideoStudio.demo.keywordsHelp')}
              value={keywords}
              onChange={setKeywords}
              clearable
            />
            <div>
              <Text size="sm" fw={600} mb={6}>
                {t('webVideoStudio.demo.polish')}
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                <Switch checked={punchIn} onChange={(e) => setPunchIn(e.currentTarget.checked)} label={t('webVideoStudio.polish.punchIn')} />
                <Switch checked={lowerThirds} onChange={(e) => setLowerThirds(e.currentTarget.checked)} label={t('webVideoStudio.polish.lowerThirds')} />
                <Switch checked={ctaCard} onChange={(e) => setCtaCard(e.currentTarget.checked)} label={t('webVideoStudio.polish.ctaCard')} />
                <Switch checked={sfx} onChange={(e) => setSfx(e.currentTarget.checked)} label={t('webVideoStudio.polish.sfx')} />
              </SimpleGrid>
              <Text size="xs" c="dimmed" mt={6}>
                {t('webVideoStudio.polish.sfxNote')}
              </Text>
            </div>
            <div>
              <UnstyledButton onClick={toggleJson}>
                <Text size="sm" fw={600} c="primary">
                  {jsonOpen ? t('webVideoStudio.demo.hideJson') : t('webVideoStudio.demo.showJson')}
                </Text>
              </UnstyledButton>
              <Collapse expanded={jsonOpen}>
                <Code block mt="xs" style={{ maxHeight: 320, overflow: 'auto' }}>
                  {JSON.stringify({ captions: timeline.captions, overlays: timeline.overlays }, null, 2)}
                </Code>
              </Collapse>
            </div>
          </Stack>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
