'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Checkbox, Divider, Group, Modal, SegmentedControl, Stack, Text, ThemeIcon } from '@mantine/core';
import { DatePickerInput, DateTimePicker } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconBrandWhatsapp, IconCheck, IconExternalLink, IconRefresh, IconSend, IconSettings, IconShare, IconStar, IconX } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { BlogService, type BlogPost, type PostInput, type PostShare, type PublishResult } from '@/services/blog.service';
import { WebsiteCheckService, platformName } from '@/services/website-check.service';
import type { Analysis } from '@/lib/seo-analysis';
import { PublishingSettingsModal } from './PublishingSettingsModal';

type SiteCopy = Extract<PostShare, { externalId: string }>;

const missingAlt = (html: string) => (html.match(/<img\b[^>]*>/gi) ?? []).filter((img) => !/\salt="[^"]+"/i.test(img)).length;

/** The result of each destination, in plain words, with its link. */
function Results({ results }: { results: PublishResult[] }) {
  const { t } = useT();
  const name = { ventaiq: t('webBlogPublish.toVentaiq'), website: t('webBlogPublish.toWebsite'), social: t('webBlogPublish.toSocial') };
  const state = (s?: string) =>
    s === 'live' ? t('webBlogPublish.stLive') : s === 'scheduled' ? t('webBlogPublish.stScheduled') : s === 'draft' ? t('webBlogPublish.stDraft') : s === 'missing' ? t('webBlogPublish.stMissing') : '';
  return (
    <Stack gap={6}>
      {results.map((r) => (
        <Group key={r.target} gap={8} wrap="nowrap" align="flex-start">
          <ThemeIcon size={20} radius="xl" variant="light" color={r.ok ? 'teal' : 'red'}>
            {r.ok ? <IconCheck size={12} /> : <IconX size={12} />}
          </ThemeIcon>
          <div style={{ minWidth: 0 }}>
            <Text size="sm" fw={500}>
              {name[r.target]}
              {r.ok && r.state ? ` · ${state(r.state)}` : ''}
            </Text>
            {r.message ? (
              <Text size="xs" c={r.ok ? 'dimmed' : 'red'}>
                {r.message}
              </Text>
            ) : null}
            {r.link ? (
              <Anchor href={r.link} target={r.link.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer" size="xs">
                {r.link.startsWith('/') ? t('webBlogPublish.openSocial') : t('webBlogPublish.open')}
              </Anchor>
            ) : null}
          </div>
        </Group>
      ))}
    </Stack>
  );
}

/**
 * G11.4: one Publish for every destination — check, when, where — then "Update everywhere" and
 * "Unpublish" for a live post. Replaces the separate publishing, website and share cards.
 */
export function PublishPanel({
  post,
  v,
  dirty,
  saveFirst,
  onPost,
  analysis,
  fillInsLeft,
  liveUrl,
  hasSite,
  set,
}: {
  post: BlogPost;
  v: BlogPost;
  dirty: boolean;
  /** Saves unsaved changes first (publishing works on the saved post). */
  saveFirst: () => Promise<void>;
  onPost: (p: BlogPost) => void;
  analysis: Analysis;
  fillInsLeft: number;
  liveUrl: string | null;
  hasSite: boolean;
  set: <K extends keyof PostInput>(k: K, value: PostInput[K]) => void;
}) {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: settings } = useQuery({ queryKey: ['blog-publishing'], queryFn: () => BlogService.publishing() });
  const website = settings?.website?.status === 'connected' ? settings.website : null;
  const platform = platformName(website?.platform);
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [at, setAt] = useState<string | null>(null);
  const [toWebsite, setToWebsite] = useState(true);
  const [websiteMode, setWebsiteMode] = useState<'draft' | 'publish'>('draft');
  const [toSocial, setToSocial] = useState(false);
  const [results, setResults] = useState<PublishResult[] | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const [alsoWebsite, setAlsoWebsite] = useState(true);
  // The copy on the business's website, as it is there now (looked up at most every 5 minutes).
  const copies = post.shared.filter((x): x is SiteCopy => 'externalId' in x && Boolean(x.kind));
  const copy = website ? [...copies].reverse().find((c) => c.kind === website.platform) : undefined;
  // G11.5: a draft brought in from the website is published there too by default (same post).
  const importedDraft = Boolean(copy?.imported && !copy.published);
  useEffect(() => {
    if (settings) setWebsiteMode(importedDraft ? 'publish' : settings.websiteMode);
  }, [settings, importedDraft]);
  const { data: copyStatus } = useQuery({
    queryKey: ['blog-draft-status', post.id],
    queryFn: () => WebsiteCheckService.blogDraftStatus(post.id),
    enabled: Boolean(copy),
    staleTime: 5 * 60_000,
  });
  const there = copyStatus ? { ...copy, ...copyStatus } : copy;
  const gone = Boolean(copyStatus?.missing);

  const done = (r: { post: BlogPost; results: PublishResult[] }, toast: string) => {
    onPost(r.post);
    setResults(r.results);
    void queryClient.invalidateQueries({ queryKey: ['blog-draft-status', post.id] });
    const failed = r.results.filter((x) => !x.ok).length;
    notifications.show({ color: failed ? 'orange' : 'green', message: failed ? t('webBlogPublish.partly') : toast });
  };
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const publish = useMutation({
    /** websiteOnly: a live post's first copy on the website (no social post, nothing else). */
    mutationFn: async (opts?: { websiteOnly?: boolean }) => {
      await saveFirst();
      return BlogService.publishEverywhere(post.id, {
        at: !opts?.websiteOnly && when === 'later' && at ? dayjs(at).toISOString() : null,
        website: Boolean(website) && (opts?.websiteOnly || toWebsite),
        websiteMode,
        social: !opts?.websiteOnly && when === 'now' && toSocial,
      });
    },
    onSuccess: (r) => done(r, r.post.state === 'scheduled' ? t('webBlog.scheduledToast') : t('webBlog.publishedToast')),
    onError,
  });
  const update = useMutation({
    mutationFn: async () => {
      await saveFirst();
      return BlogService.updateEverywhere(post.id);
    },
    onSuccess: (r) => done(r, t('webBlogPublish.updatedToast')),
    onError,
  });
  const unpublish = useMutation({
    mutationFn: () => BlogService.unpublishEverywhere(post.id, Boolean(copy) && alsoWebsite),
    onSuccess: (r) => {
      setUnpublishOpen(false);
      done(r, t('webBlogPublish.unpublishedToast'));
    },
    onError,
  });
  const share = useMutation({
    mutationFn: (url: string) => BlogService.share(post.id, url),
    onSuccess: (r) => router.push(`/dashboard/social?post=${r.socialPostId}&edit=1`),
    onError,
  });

  const alts = missingAlt(v.bodyHtml ?? '');
  const warnings = [
    analysis.seo.score < 40 ? t('webBlogPublish.wSeo', { n: analysis.seo.score }) : null,
    alts ? t('webBlogCanvas.ckAltMissing', { n: alts }) : null,
    !(v.excerpt ?? '').trim() ? t('webBlogPublish.wSummary') : null,
    !v.coverMaterialId ? t('webBlogPublish.wCover') : null,
  ].filter((w): w is string => Boolean(w));
  const blocked = fillInsLeft > 0;
  const liveThere = Boolean(there?.published) && !gone;
  const socialShares = post.shared.filter((x) => !x.kind || x.kind === 'social');

  const settingsLink = (
    <Anchor component="button" size="xs" onClick={() => setSettingsOpen(true)}>
      <Group gap={4}>
        <IconSettings size={12} />
        {t('webBlogPublish.settings')}
      </Group>
    </Anchor>
  );

  return (
    <Stack gap="md">
      {post.state === 'draft' ? (
        <>
          <div>
            <Text fw={700} mb={6}>
              {t('webBlogPublish.check')}
            </Text>
            {blocked ? (
              <Alert color="red" variant="light" p="xs" icon={<IconX size={16} />}>
                <Text size="sm">{t('webBlogCanvas.ckFillIns', { n: fillInsLeft })}</Text>
                <Text size="xs">{t('webBlogCanvas.ckFillInsHelp')}</Text>
              </Alert>
            ) : warnings.length ? (
              <Stack gap={4}>
                {warnings.map((w) => (
                  <Group key={w} gap={6} wrap="nowrap" align="flex-start">
                    <IconAlertTriangle size={14} color="var(--mantine-color-orange-filled)" style={{ flexShrink: 0, marginTop: 3 }} />
                    <Text size="sm">{w}</Text>
                  </Group>
                ))}
                <Text size="xs" c="dimmed">
                  {t('webBlogPublish.warningsHelp')}
                </Text>
              </Stack>
            ) : (
              <Group gap={6}>
                <IconCheck size={14} color="var(--mantine-color-teal-filled)" />
                <Text size="sm">{t('webBlogPublish.allGood')}</Text>
              </Group>
            )}
          </div>

          <div>
            <Text fw={700} mb={6}>
              {t('webBlogPublish.when')}
            </Text>
            <SegmentedControl
              fullWidth
              size="xs"
              value={when}
              onChange={(w) => setWhen(w as 'now' | 'later')}
              data={[
                { value: 'now', label: t('webBlogPublish.now') },
                { value: 'later', label: t('webBlogPublish.later') },
              ]}
            />
            {when === 'later' ? (
              <DateTimePicker mt="xs" size="xs" placeholder={t('webBlog.pickTime')} value={at} onChange={setAt} minDate={new Date()} valueFormat="D MMM YYYY, HH:mm" />
            ) : null}
            <DatePickerInput
              mt="xs"
              size="xs"
              label={t('webBlogPlan.plannedFor')}
              description={t('webBlogPlan.plannedForHelp')}
              placeholder={t('webBlog.pickTime')}
              value={v.plannedFor ?? null}
              onChange={(value) => set('plannedFor', value ? dayjs(value).format('YYYY-MM-DD') : null)}
              valueFormat="D MMM YYYY"
              clearable
            />
          </div>

          <div>
            <Group justify="space-between" mb={6}>
              <Text fw={700}>{t('webBlogPublish.where')}</Text>
              {settingsLink}
            </Group>
            <Stack gap={10}>
              <Checkbox
                checked
                disabled
                label={t('webBlogPublish.toVentaiq')}
                description={hasSite ? t('webBlogPublish.ventaiqHelp') : t('webBlog.noSite')}
              />
              {website ? (
                <div>
                  <Checkbox
                    checked={toWebsite}
                    onChange={(e) => setToWebsite(e.currentTarget.checked)}
                    label={
                      <Group gap={6}>
                        <span>{t('webBlogPublish.toWebsiteName', { site: website.siteUrl.replace(/^https?:\/\//, ''), platform })}</span>
                        {settings?.mainAddress === 'website' ? (
                          <Badge size="xs" variant="light" leftSection={<IconStar size={10} />} tt="none">
                            {t('webBlogPublish.main')}
                          </Badge>
                        ) : null}
                      </Group>
                    }
                  />
                  {toWebsite ? (
                    <SegmentedControl
                      mt={6}
                      ml={32}
                      size="xs"
                      value={websiteMode}
                      onChange={(m) => setWebsiteMode(m as 'draft' | 'publish')}
                      data={[
                        { value: 'draft', label: t('webBlogPublish.modeDraft', { platform }) },
                        { value: 'publish', label: t('webBlogPublish.modePublish', { platform }) },
                      ]}
                    />
                  ) : null}
                </div>
              ) : (
                <Group gap="xs" wrap="nowrap">
                  <Text size="xs" c="dimmed">
                    {t('webBlogSite.connectHint')}
                  </Text>
                  <Button size="compact-xs" variant="light" onClick={() => setSettingsOpen(true)}>
                    {t('webBlogSite.connect')}
                  </Button>
                </Group>
              )}
              <Checkbox
                checked={toSocial && when === 'now'}
                disabled={when === 'later'}
                onChange={(e) => setToSocial(e.currentTarget.checked)}
                label={t('webBlogPublish.toSocial')}
                description={when === 'later' ? t('webBlogPublish.socialLater') : t('webBlogPublish.socialHelp')}
              />
            </Stack>
          </div>

          <Button
            size="md"
            leftSection={<IconSend size={16} />}
            disabled={blocked || (when === 'later' && !at)}
            loading={publish.isPending}
            onClick={async () => {
              if (analysis.seo.score < 40 && !(await askConfirm(t('webSeo.lowScoreBody', { n: analysis.seo.score })))) return;
              publish.mutate(undefined);
            }}
          >
            {when === 'later' ? t('webBlogPublish.scheduleEverywhere') : t('webBlogPublish.publishEverywhere')}
          </Button>
        </>
      ) : (
        <>
          <div>
            <Text fw={700}>{post.state === 'scheduled' ? t('webBlogPublish.isScheduled') : t('webBlogPublish.isLive')}</Text>
            <Text size="sm" c="dimmed">
              {post.state === 'scheduled'
                ? t('webBlog.goesLive', { when: dayjs(post.publishedAt).format('D MMM YYYY, HH:mm') })
                : t('webBlog.liveSince', { when: dayjs(post.publishedAt).format('D MMM YYYY') })}
            </Text>
          </div>
          <Stack gap={8}>
            <Group justify="space-between" wrap="nowrap">
              <Text size="sm">{t('webBlogPublish.toVentaiq')}</Text>
              {liveUrl ? (
                <Anchor href={liveUrl} target="_blank" rel="noopener noreferrer" size="xs">
                  <Group gap={4}>
                    {t('webBlogPublish.open')}
                    <IconExternalLink size={12} />
                  </Group>
                </Anchor>
              ) : null}
            </Group>
            {website ? (
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <div>
                  <Text size="sm">
                    {t('webBlogPublish.toWebsiteName', { site: website.siteUrl.replace(/^https?:\/\//, ''), platform })}
                  </Text>
                  <Badge size="xs" variant="light" color={!copy ? 'gray' : gone ? 'red' : liveThere ? 'green' : 'gray'} tt="none">
                    {!copy ? t('webBlogPublish.notSent') : gone ? t('webBlogExport.goneThere') : liveThere ? t('webBlogExport.liveThere') : t('webBlogExport.draftThere')}
                  </Badge>
                </div>
                {there?.link && liveThere ? (
                  <Anchor href={there.link} target="_blank" rel="noopener noreferrer" size="xs">
                    {t('webBlogExport.viewThere')}
                  </Anchor>
                ) : copy?.editUrl && !gone ? (
                  <Anchor href={copy.editUrl} target="_blank" rel="noopener noreferrer" size="xs">
                    {t('webBlogExport.open')}
                  </Anchor>
                ) : null}
              </Group>
            ) : (
              <Group gap="xs" wrap="nowrap">
                <Text size="xs" c="dimmed">
                  {t('webBlogSite.connectHint')}
                </Text>
                <Button size="compact-xs" variant="light" onClick={() => setSettingsOpen(true)}>
                  {t('webBlogSite.connect')}
                </Button>
              </Group>
            )}
            {copy && 'imported' in copy && copy.imported ? (
              <Text size="xs" c="dimmed">
                {t('webBlogSite.importedNote', { platform })}
              </Text>
            ) : null}
          </Stack>
          {dirty ? (
            <Text size="xs" c="orange">
              {t('webBlogPublish.unsavedLive')}
            </Text>
          ) : null}
          <Button
            leftSection={<IconRefresh size={16} />}
            variant={dirty ? 'filled' : 'light'}
            loading={update.isPending}
            disabled={fillInsLeft > 0}
            onClick={async () => {
              if (liveThere && !(await askConfirm(t('webBlogExport.liveConfirm')))) return;
              update.mutate();
            }}
          >
            {copy || dirty ? t('webBlogPublish.updateEverywhere') : t('webBlogPublish.saveAndNotify')}
          </Button>
          {website && !copy ? (
            <Button
              variant="default"
              size="xs"
              loading={publish.isPending}
              onClick={() => publish.mutate({ websiteOnly: true })}
            >
              {t('webBlogPublish.sendToWebsite', { platform })}
            </Button>
          ) : null}
          {liveUrl ? (
            <>
              <Divider label={t('webBlogPlan.shareTitle')} labelPosition="left" />
              <Group gap="xs" grow>
                <Button size="xs" leftSection={<IconShare size={14} />} variant="light" loading={share.isPending} onClick={() => share.mutate(liveUrl)}>
                  {t('webBlogPlan.shareSocial')}
                </Button>
                <Button
                  size="xs"
                  leftSection={<IconBrandWhatsapp size={14} />}
                  variant="default"
                  onClick={() => {
                    const text = [post.title, post.excerpt ?? '', liveUrl].filter(Boolean).join('\n\n');
                    navigator.clipboard
                      .writeText(text)
                      .then(() => notifications.show({ color: 'green', message: t('webBlogPlan.copied') }))
                      .catch(() => notifications.show({ color: 'red', message: t('webBlogPlan.copyFailed') }));
                  }}
                >
                  {t('webBlogPlan.copyWhatsapp')}
                </Button>
              </Group>
              {socialShares.length ? (
                <Text size="xs" c="dimmed">
                  {t('webBlogPlan.sharedCount', { n: socialShares.length, when: dayjs(socialShares[socialShares.length - 1].at).format('D MMM') })}
                </Text>
              ) : null}
            </>
          ) : null}
          <Group justify="space-between">
            {settingsLink}
            <Button size="xs" variant="subtle" color="red" onClick={() => setUnpublishOpen(true)}>
              {t('webBlog.unpublish')}
            </Button>
          </Group>
        </>
      )}

      {results ? (
        <Alert variant="light" color="gray" title={t('webBlogPublish.resultTitle')} withCloseButton onClose={() => setResults(null)}>
          <Results results={results} />
        </Alert>
      ) : null}

      <Modal opened={unpublishOpen} onClose={() => setUnpublishOpen(false)} title={t('webBlogPublish.unpublishTitle')} size="sm">
        <Stack gap="sm">
          <Text size="sm">{t('webBlogPublish.unpublishBody')}</Text>
          {copy && !gone ? (
            <Checkbox checked={alsoWebsite} onChange={(e) => setAlsoWebsite(e.currentTarget.checked)} label={t('webBlogPublish.alsoWebsite', { platform })} />
          ) : null}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setUnpublishOpen(false)}>
              {t('webBlogEditor.cancel')}
            </Button>
            <Button color="red" loading={unpublish.isPending} onClick={() => unpublish.mutate()}>
              {t('webBlog.unpublish')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <PublishingSettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </Stack>
  );
}
