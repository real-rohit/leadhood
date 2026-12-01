'use client';

import React, { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  List,
  Progress,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Tabs,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
  Accordion,
} from '@mantine/core';
import { IconCircleFilled, IconSparkles } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { MESSAGES as SEO_MESSAGES } from '@/i18n/app/webSeo';
import type {
  AssistAction,
  BlogPost,
  PostInput,
  SchemaType,
} from '@/services/blog.service';
import {
  TITLE_MAX_PX,
  resolveSeoTemplate,
  scoreColor,
  shortSlug,
  titleWidthPx,
  type Analysis,
  type Check,
} from '@/lib/seo-analysis';

const STATUS_COLOR = { good: 'teal', ok: 'orange', bad: 'red' } as const;
type SeoKey = keyof typeof SEO_MESSAGES;

/** G10.4: what "Fix with AI" does for a failing check. */
export type SeoFix = AssistAction | 'links';
const FIXES: Partial<Record<Check['id'], SeoFix>> = {
  keyphrase_set: 'keyphrases',
  keyphrase_title: 'seo_titles',
  title_width: 'seo_titles',
  keyphrase_meta: 'meta_descriptions',
  meta_length: 'meta_descriptions',
  keyphrase_intro: 'intro',
  keyphrase_subheadings: 'outline',
  internal_links: 'links',
  text_length: 'outline',
  // G12.2: AI answers
  ai_answer_first: 'intro',
  ai_question_headings: 'outline',
  ai_direct_answers: 'outline',
  ai_faq: 'faq',
};

/** One check's message: its own words for each status ("ok" falls back to "bad"). */
function useCheckText() {
  const { t } = useT();
  return (c: Check) => {
    const own = `webSeo.check.${c.id}.${c.status}`;
    const key = (
      own in SEO_MESSAGES ? own : `webSeo.check.${c.id}.bad`
    ) as SeoKey;
    return t(key, c.values ?? {});
  };
}

function CheckList({
  checks,
  onFix,
}: {
  checks: Check[];
  onFix?: (fix: SeoFix) => void;
}) {
  const { t } = useT();
  const text = useCheckText();
  const groups = [
    { status: 'bad' as const, label: 'webSeo.problems' as SeoKey },
    { status: 'ok' as const, label: 'webSeo.improvements' as SeoKey },
    { status: 'good' as const, label: 'webSeo.goodResults' as SeoKey },
  ].map((g) => ({ ...g, items: checks.filter((c) => c.status === g.status) }));
  return (
    <Accordion
      multiple
      defaultValue={['bad', 'ok']}
      variant="contained"
      radius="sm"
    >
      {groups
        .filter((g) => g.items.length)
        .map((g) => (
          <Accordion.Item key={g.status} value={g.status}>
            <Accordion.Control>
              <Text size="sm" fw={600}>
                {t(g.label, { n: g.items.length })}
              </Text>
            </Accordion.Control>
            <Accordion.Panel>
              <List spacing={6} size="sm" center>
                {g.items.map((c) => (
                  <List.Item
                    key={c.id}
                    icon={
                      <ThemeIcon
                        color={STATUS_COLOR[c.status]}
                        size={14}
                        radius="xl"
                        variant="transparent"
                      >
                        <IconCircleFilled size={12} />
                      </ThemeIcon>
                    }
                  >
                    {text(c)}
                    {onFix && c.status !== 'good' && FIXES[c.id] ? (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        ml={6}
                        leftSection={<IconSparkles size={12} />}
                        onClick={() => onFix(FIXES[c.id]!)}
                      >
                        {t('webBlogAssist.fix')}
                      </Button>
                    ) : null}
                  </List.Item>
                ))}
              </List>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
    </Accordion>
  );
}

export function ScoreBadge({ label, score }: { label: string; score: number }) {
  return (
    <Badge
      variant="light"
      color={scoreColor(score)}
      leftSection={<IconCircleFilled size={8} />}
    >
      {label}
    </Badge>
  );
}

type Props = {
  post: BlogPost;
  set: <K extends keyof PostInput>(k: K, value: PostInput[K]) => void;
  analysis: Analysis;
  siteName: string;
  /** e.g. stone.ventaiq.site/blog/ — shown in the previews. */
  addressBase: string;
  suggestions: string[];
  photos: { value: string; label: string; url: string }[];
  coverUrl: string | null;
  /** G10.4: AI suggestions for the keyphrase, SEO title, meta description and failing checks. */
  onAi?: (fix: SeoFix) => void;
  /** G11.1 simple mode: plain fields only (no related keyphrases, title variables, share or advanced tabs). */
  simple?: boolean;
  /** G11.1: inside the editor's side panel (no card around it). */
  bare?: boolean;
};

/**
 * G10.2: the post's SEO panel, like Yoast/Rank Math: focus keyphrase, SEO title with parts,
 * meta description, address, Google preview (desktop/mobile), the checks with a score,
 * readability, share card, and advanced settings.
 */
export function SeoPanel({
  post: v,
  set,
  analysis,
  siteName,
  addressBase,
  suggestions,
  photos,
  coverUrl,
  onAi,
  simple,
  bare,
}: Props) {
  const { t } = useT();
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const excerpt = v.excerpt ?? '';
  const template = v.seoTitle || '%title% %sep% %site%';
  const seoTitle = resolveSeoTemplate(template, {
    title: v.title ?? '',
    site: siteName,
    excerpt,
  });
  const meta = v.seoDescription || excerpt;
  const px = titleWidthPx(seoTitle);
  const insert = (part: string) =>
    set('seoTitle', `${(v.seoTitle ?? template).trimEnd()} ${part}`.trim());
  const ogPhoto =
    photos.find((p) => p.value === v.ogImageMaterialId)?.url ?? coverUrl;
  const langName =
    analysis.language === 'hindi'
      ? t('webSeo.langHindi')
      : t('webSeo.langHinglish');

  return (
    <Card
      withBorder={!bare}
      radius="md"
      p={bare ? 0 : 'md'}
      bg={bare ? 'transparent' : undefined}
    >
      <Group justify="space-between" mb="xs">
        <Text fw={700}>{t('webSeo.title')}</Text>
        <Group gap={6}>
          <ScoreBadge
            label={t('webSeo.score', { n: analysis.seo.score })}
            score={analysis.seo.score}
          />
          <ScoreBadge
            label={t('webSeo.readScore', { n: analysis.readability.score })}
            score={analysis.readability.score}
          />
          <ScoreBadge
            label={t('webSeo.aiScore', { n: analysis.ai.score })}
            score={analysis.ai.score}
          />
        </Group>
      </Group>
      <Tabs defaultValue="seo" keepMounted={false}>
        <Tabs.List mb="sm">
          <Tabs.Tab value="seo">{t('webSeo.tabSeo')}</Tabs.Tab>
          <Tabs.Tab value="readability">{t('webSeo.tabReadability')}</Tabs.Tab>
          <Tabs.Tab value="ai">{t('webSeo.tabAi')}</Tabs.Tab>
          {simple ? null : (
            <Tabs.Tab value="social">{t('webSeo.tabSocial')}</Tabs.Tab>
          )}
          {simple ? null : (
            <Tabs.Tab value="advanced">{t('webSeo.tabAdvanced')}</Tabs.Tab>
          )}
        </Tabs.List>

        <Tabs.Panel value="seo">
          <Stack gap="sm">
            <TextInput
              label={t('webSeo.keyphrase')}
              description={t('webSeo.keyphraseHelp')}
              maxLength={100}
              value={v.focusKeyphrase ?? ''}
              onChange={(e) => set('focusKeyphrase', e.currentTarget.value)}
              rightSectionWidth={onAi ? 110 : undefined}
              rightSection={
                onAi ? (
                  <Button
                    size="compact-xs"
                    variant="light"
                    leftSection={<IconSparkles size={12} />}
                    onClick={() => onAi('keyphrases')}
                  >
                    {t('webSeo.suggest')}
                  </Button>
                ) : null
              }
            />
            {suggestions.length ? (
              <Group gap={4}>
                <Text size="xs" c="dimmed">
                  {t('webSeo.suggested')}
                </Text>
                {suggestions.slice(0, 5).map((s) => (
                  <Badge
                    key={s}
                    variant="outline"
                    style={{ cursor: 'pointer', textTransform: 'none' }}
                    onClick={() => set('focusKeyphrase', s)}
                  >
                    {s}
                  </Badge>
                ))}
              </Group>
            ) : null}
            {simple ? null : (
              <TagsInput
                label={t('webSeo.related')}
                description={t('webSeo.relatedHelp')}
                maxTags={4}
                value={v.relatedKeyphrases ?? []}
                onChange={(value) => set('relatedKeyphrases', value)}
              />
            )}
            <div>
              <TextInput
                label={t('webSeo.seoTitle')}
                description={
                  <Group gap={4} component="span">
                    <span>{t('webSeo.seoTitleHelp')}</span>
                    {(
                      [
                        ['%title%', 'webSeo.varTitle'],
                        ['%sep%', 'webSeo.varSep'],
                        ['%site%', 'webSeo.varSite'],
                      ] as [string, SeoKey][]
                    ).map(([part, label]) => (
                      <Badge
                        key={part}
                        size="xs"
                        variant="light"
                        style={{ cursor: 'pointer', textTransform: 'none' }}
                        onClick={() => insert(part)}
                      >
                        {t(label)}
                      </Badge>
                    ))}
                  </Group>
                }
                placeholder="%title% %sep% %site%"
                maxLength={120}
                value={v.seoTitle ?? ''}
                onChange={(e) => set('seoTitle', e.currentTarget.value)}
              />
              {onAi ? (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  mt={4}
                  leftSection={<IconSparkles size={12} />}
                  onClick={() => onAi('seo_titles')}
                >
                  {t('webBlogAssist.a.seo_titles')}
                </Button>
              ) : null}
              <Progress
                mt={6}
                size="sm"
                value={Math.min(100, (px / TITLE_MAX_PX) * 100)}
                color={
                  px > TITLE_MAX_PX ? 'red' : px >= 300 ? 'teal' : 'orange'
                }
              />
              <Text size="xs" c="dimmed" mt={2}>
                {t('webSeo.width', { px, max: TITLE_MAX_PX })}
              </Text>
            </div>
            <div>
              <Textarea
                label={t('webSeo.meta')}
                description={t('webSeo.metaHelp')}
                placeholder={excerpt}
                autosize
                minRows={2}
                maxLength={300}
                value={v.seoDescription ?? ''}
                onChange={(e) => set('seoDescription', e.currentTarget.value)}
              />
              {onAi ? (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  mt={4}
                  leftSection={<IconSparkles size={12} />}
                  onClick={() => onAi('meta_descriptions')}
                >
                  {t('webBlogAssist.a.meta_descriptions')}
                </Button>
              ) : null}
              <Progress
                mt={6}
                size="sm"
                value={Math.min(100, (meta.length / 156) * 100)}
                color={
                  meta.length > 156
                    ? 'red'
                    : meta.length >= 120
                      ? 'teal'
                      : 'orange'
                }
              />
              <Text size="xs" c="dimmed" mt={2}>
                {t('webSeo.chars', { n: meta.length })}
              </Text>
            </div>
            <Group align="flex-end" gap="xs" wrap="nowrap">
              <TextInput
                style={{ flex: 1 }}
                label={t('webSeo.slug')}
                leftSection={<Text size="xs">/blog/</Text>}
                leftSectionWidth={52}
                value={v.slug ?? ''}
                onChange={(e) => set('slug', e.currentTarget.value)}
              />
              <Button
                variant="default"
                onClick={() => set('slug', shortSlug(v.slug ?? ''))}
                disabled={shortSlug(v.slug ?? '') === v.slug}
              >
                {t('webSeo.shorten')}
              </Button>
            </Group>

            <Group justify="space-between">
              <Text size="sm" fw={600}>
                {t('webSeo.preview')}
              </Text>
              <SegmentedControl
                size="xs"
                value={device}
                onChange={(d) => setDevice(d as 'desktop' | 'mobile')}
                data={[
                  { value: 'desktop', label: t('webSeo.desktop') },
                  { value: 'mobile', label: t('webSeo.mobile') },
                ]}
              />
            </Group>
            <Card
              withBorder
              radius="md"
              p="sm"
              maw={device === 'mobile' ? 380 : 620}
            >
              <Text size="xs" c="dimmed" truncate>
                {siteName} › {addressBase}
                {v.slug}
              </Text>
              <Text
                size={device === 'mobile' ? 'md' : 'lg'}
                c="var(--mantine-color-anchor)"
                lineClamp={device === 'mobile' ? 2 : 1}
              >
                {seoTitle}
              </Text>
              <Text
                size="sm"
                c="dimmed"
                lineClamp={device === 'mobile' ? 3 : 2}
              >
                {meta}
              </Text>
            </Card>
            <CheckList checks={analysis.seo.checks} onFix={onAi} />
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="readability">
          <Stack gap="sm">
            {analysis.language !== 'english' ? (
              <Text size="xs" c="dimmed">
                {t('webSeo.readNote', { lang: langName })}
              </Text>
            ) : null}
            <CheckList checks={analysis.readability.checks} />
          </Stack>
        </Tabs.Panel>

        {/* G12.2: ready to be quoted by ChatGPT, Gemini, Perplexity and Google's AI Overviews. */}
        <Tabs.Panel value="ai">
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              {t('webSeo.aiNote')}
            </Text>
            <CheckList checks={analysis.ai.checks} onFix={onAi} />
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="social">
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              {t('webSeo.socialHelp')}
            </Text>
            <TextInput
              label={t('webSeo.ogTitle')}
              placeholder={seoTitle}
              maxLength={100}
              value={v.ogTitle ?? ''}
              onChange={(e) => set('ogTitle', e.currentTarget.value)}
            />
            <Textarea
              label={t('webSeo.ogDescription')}
              placeholder={meta}
              autosize
              minRows={2}
              maxLength={200}
              value={v.ogDescription ?? ''}
              onChange={(e) => set('ogDescription', e.currentTarget.value)}
            />
            <Select
              label={t('webSeo.ogImage')}
              description={t('webSeo.ogImageHelp')}
              data={photos.map((p) => ({ value: p.value, label: p.label }))}
              value={v.ogImageMaterialId ?? null}
              onChange={(value) => set('ogImageMaterialId', value)}
              searchable
              clearable
            />
            <Card
              withBorder
              radius="md"
              p={0}
              maw={420}
              style={{ overflow: 'hidden' }}
            >
              {ogPhoto ? (
                <img
                  src={ogPhoto}
                  alt=""
                  style={{
                    width: '100%',
                    aspectRatio: '1.91 / 1',
                    objectFit: 'cover',
                    display: 'block',
                  }}
                />
              ) : null}
              <Stack gap={2} p="sm">
                <Text size="xs" c="dimmed" tt="uppercase">
                  {addressBase.split('/')[0]}
                </Text>
                <Text size="sm" fw={600} lineClamp={2}>
                  {v.ogTitle || seoTitle}
                </Text>
                <Text size="xs" c="dimmed" lineClamp={2}>
                  {v.ogDescription || meta}
                </Text>
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="advanced">
          <Stack gap="sm">
            <TextInput
              label={t('webSeo.canonical')}
              description={t('webSeo.canonicalHelp')}
              placeholder="https://"
              maxLength={500}
              value={v.canonical ?? ''}
              onChange={(e) => set('canonical', e.currentTarget.value)}
            />
            <Switch
              label={t('webSeo.noindex')}
              checked={v.noindex ?? false}
              onChange={(e) => set('noindex', e.currentTarget.checked)}
            />
            <Switch
              label={t('webSeo.nofollow')}
              checked={v.nofollow ?? false}
              onChange={(e) => set('nofollow', e.currentTarget.checked)}
            />
            <Switch
              label={t('webSeo.cornerstone')}
              description={t('webSeo.cornerstoneHelp')}
              checked={v.cornerstone ?? false}
              onChange={(e) => set('cornerstone', e.currentTarget.checked)}
            />
            <Select
              label={t('webBlogEditor.schemaType')}
              description={t('webBlogEditor.schemaHelp')}
              data={[
                {
                  value: 'BlogPosting',
                  label: t('webBlogEditor.schemaBlogPosting'),
                },
                { value: 'Article', label: t('webBlogEditor.schemaArticle') },
                { value: 'NewsArticle', label: t('webBlogEditor.schemaNews') },
              ]}
              value={v.schemaType ?? 'BlogPosting'}
              onChange={(value) =>
                set('schemaType', (value ?? 'BlogPosting') as SchemaType)
              }
              allowDeselect={false}
            />
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </Card>
  );
}
