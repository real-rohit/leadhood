'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Box, Button, Card, Center, ColorInput, Group, Loader, NavLink, SimpleGrid, Stack, Switch, Table, Tabs, Text, TextInput, Textarea, Title, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowsRightLeft, IconBrandGoogle, IconBrandWhatsapp, IconChartBar, IconDownload, IconExternalLink, IconEye, IconFileText, IconForms, IconId, IconInbox, IconLayoutBoard, IconMapPin, IconPalette, IconPlus, IconRocket, IconSearch, IconSparkles, IconTargetArrow, IconTrash, IconWorldWww, IconWriting } from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { isSocialApprover } from '@/services/social.service';
import {
  AI_ENGINE_NAMES,
  MySite,
  SITE_THEMES,
  Site,
  SiteBlock,
  SitePage,
  SitesService,
  siteUrl,
} from '@/services/sites.service';
import { BlockEditor } from '@/components/website/BlockEditor';
import { SiteArtDirection } from '@/components/website/SiteArtDirection';
import { OwnDomainCard } from '@/components/website/OwnDomainCard';
import { useT, type AppT } from '@/i18n/app';

const KEY = ['my-site'];

function ThemePicker({ value, onChange, suggested }: { value: string; onChange: (id: string) => void; suggested?: string }) {
  const { t: tr } = useT();
  return (
    <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="sm">
      {SITE_THEMES.map((t) => (
        <UnstyledButton key={t.id} onClick={() => onChange(t.id)} aria-pressed={value === t.id}>
          <Card
            withBorder
            radius="md"
            p="sm"
            style={{ outline: value === t.id ? '2px solid var(--mantine-color-primary-6)' : undefined }}
          >
            <Group gap={4} mb={6}>
              {t.swatch.map((c, i) => (
                <Box key={i} w={i === 0 ? 40 : 20} h={20} bg={c} style={{ borderRadius: 4, border: '1px solid #8884' }} />
              ))}
            </Group>
            <Text size="sm" fw={500}>
              {t.label}
            </Text>
            <Text size="xs" c="dimmed">
              {t.font}
            </Text>
            {suggested === t.id && (
              <Badge size="xs" variant="light" color="success" mt={4}>
                {tr('webMore.website.suggestedStyle')}
              </Badge>
            )}
          </Card>
        </UnstyledButton>
      ))}
    </SimpleGrid>
  );
}

function CreateSite({ onCreated }: { onCreated: (s: MySite) => void }) {
  const { t } = useT();
  const [picked, setPicked] = useState<string | null>(null);
  const [useAi, setUseAi] = useState(true);
  const { data: suggestion } = useQuery({
    queryKey: ['site-brand-suggestion'],
    queryFn: () => SitesService.brandSuggestion(),
  });
  // The industry's style until the owner picks one.
  const theme = picked ?? suggestion?.theme ?? 'classic';
  const setTheme = setPicked;
  const palette = suggestion?.palette;
  const create = useMutation({
    mutationFn: () => SitesService.generate({ theme, useAi }),
    onSuccess: (r) => {
      notifications.show({
        color: 'green',
        message: r.usedAi
          ? t('webMore.website.draftReadyAi')
          : t('webMore.website.draftReadyTemplate'),
      });
      onCreated(r.site);
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  return (
    <Card withBorder radius="md" p="lg" maw={760}>
      <Title order={3}>{t('webMore.website.createTitle')}</Title>
      <Text c="dimmed" size="sm" mt={4} mb="md">
        {t('webMore.website.createHelp')}
      </Text>
      <Text size="sm" fw={500} mb={6}>
        {t('webMore.website.pickLook')}
      </Text>
      <ThemePicker value={theme} onChange={setTheme} suggested={suggestion?.theme} />
      {palette && !palette.monochrome && (
        <Group gap="xs" mt="sm">
          {[palette.primaryColor, palette.accentColor].filter(Boolean).map((c) => (
            <Box key={c} w={20} h={20} bg={c!} style={{ borderRadius: 4, border: '1px solid var(--mantine-color-default-border)' }} />
          ))}
          <Text size="sm" c="dimmed">
            {t('webMore.website.logoColoursUsed')}
          </Text>
        </Group>
      )}
      <Switch
        mt="md"
        checked={useAi}
        onChange={(e) => setUseAi(e.currentTarget.checked)}
        label={t('webMore.website.writeWithAi')}
        description={t('webMore.website.writeWithAiHelp')}
      />
      <Group mt="lg" justify="space-between">
        <Button leftSection={<IconSparkles size={16} />} loading={create.isPending} onClick={() => create.mutate()}>
          {t('webMore.website.createMine')}
        </Button>
        <Group gap={4}>
          <Button component={Link} href="/dashboard/website/check" variant="subtle" leftSection={<IconSearch size={16} />}>
            {t('webCheck.haveOwn')}
          </Button>
          <Button component={Link} href="/dashboard/website/import" variant="subtle" leftSection={<IconDownload size={16} />}>
            {t('webImport.nav')}
          </Button>
        </Group>
      </Group>
    </Card>
  );
}

export default function WebsitePage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const approver = isSocialApprover(role);

  const { data, isLoading } = useQuery({ queryKey: KEY, queryFn: () => SitesService.get() });
  const mine = data?.site ?? null;
  const setMine = (m: MySite | null) => queryClient.setQueryData(KEY, { site: m });
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });

  const [tab, setTab] = useState<string | null>('pages');
  // ?tab=design etc. opens that tab (e.g. after importing a website, G7.6).
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('tab');
    if (wanted && ['pages', 'design', 'details', 'visitors'].includes(wanted)) setTab(wanted);
  }, []);
  const [pageId, setPageId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SitePage | null>(null);
  const [dirty, setDirty] = useState(false);

  const pages = mine?.pages ?? [];
  const liveUrl =
    mine?.site.customDomain && mine.site.domainState?.status === 'live'
      ? `https://${mine.site.customDomain}`
      : mine
        ? siteUrl(mine.site.subdomain)
        : '';
  const current = pages.find((p) => p.id === pageId) ?? pages[0] ?? null;

  // Load the selected page into the editor (discarding unsaved edits only on page switch).
  useEffect(() => {
    if (current && (!draft || draft.id !== current.id)) {
      setDraft(current);
      setDirty(false);
    }
  }, [current, draft]);

  const savePage = useMutation({
    mutationFn: (p: SitePage) =>
      SitesService.updatePage(p.id, {
        title: p.title,
        ...(p.slug !== '' ? { slug: p.slug } : {}),
        blocks: p.blocks,
        seo: p.seo,
        showInNav: p.showInNav,
        hidden: p.hidden,
      }),
    onSuccess: (m) => {
      setMine(m);
      const fresh = m.pages.find((p) => p.id === draft?.id) ?? null;
      setDraft(fresh);
      setDirty(false);
      notifications.show({ color: 'green', message: t('webMore.website.pageSaved') });
    },
    onError,
  });
  const addPage = useMutation({
    mutationFn: (title: string) => SitesService.createPage({ title }),
    onSuccess: (m) => {
      setMine(m);
      const newest = [...m.pages].sort((a, b) => b.sortOrder - a.sortOrder)[0];
      if (newest) setPageId(newest.id);
    },
    onError,
  });
  const deletePage = useMutation({
    mutationFn: (id: string) => SitesService.deletePage(id),
    onSuccess: (m) => {
      setMine(m);
      setPageId(null);
      setDraft(null);
    },
    onError,
  });
  const publish = useMutation({
    mutationFn: () => SitesService.publish(),
    onSuccess: (m) => {
      setMine(m);
      notifications.show({ color: 'green', message: t('webMore.website.isLive') });
    },
    onError,
  });
  const unpublish = useMutation({
    mutationFn: () => SitesService.unpublish(),
    onSuccess: setMine,
    onError,
  });
  const updateSite = useMutation({
    mutationFn: (patch: Parameters<typeof SitesService.update>[0]) => SitesService.update(patch),
    onSuccess: (m) => {
      setMine(m);
      notifications.show({ color: 'green', message: t('app.saved') });
    },
    onError,
  });

  const openPreview = async () => {
    try {
      const { token, subdomain } = await SitesService.previewToken();
      const path = draft?.slug ? `/${draft.slug}` : '';
      window.open(`/site-preview/${subdomain}${path}?token=${encodeURIComponent(token)}`, '_blank', 'noopener');
    } catch (err) {
      onError(err as Error);
    }
  };

  if (isLoading) {
    return (
      <Center h={300}>
        <Loader />
      </Center>
    );
  }

  return (
    <Box p="md">
      <Group justify="space-between" mb="lg" align="flex-start">
        <Box>
          <Title order={2}>{t('webMore.website.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webMore.website.subtitle')}
          </Text>
        </Box>
        {mine && (
          <Group>
            {mine.site.status === 'published' ? (
              <Badge color={mine.hasUnpublishedChanges ? 'yellow' : 'green'} variant="light" size="lg">
                {mine.hasUnpublishedChanges ? t('webMore.website.liveUnpublished') : t('webMore.website.live')}
              </Badge>
            ) : (
              <Badge color="gray" variant="light" size="lg">
                {t('webMore.social.stDraft')}
              </Badge>
            )}
            <Button component={Link} href="/dashboard/website/check" variant="subtle" leftSection={<IconSearch size={16} />}>
              {t('webCheck.openFromWebsite')}
            </Button>
            <Button component={Link} href="/dashboard/website/search" variant="subtle" leftSection={<IconBrandGoogle size={16} />}>
              {t('webSearch.title')}
            </Button>
            <Button component={Link} href="/dashboard/website/ai-answers" variant="subtle" leftSection={<IconSparkles size={16} />}>
              {t('webAiAnswers.nav')}
            </Button>
            <Button component={Link} href="/dashboard/website/widget" variant="subtle" leftSection={<IconBrandWhatsapp size={16} />}>
              {t('webWidget.nav')}
            </Button>
            <Button component={Link} href="/dashboard/website/blog" variant="subtle" leftSection={<IconWriting size={16} />}>
              {t('webBlog.nav')}
            </Button>
            <Button component={Link} href="/dashboard/website/import" variant="subtle" leftSection={<IconDownload size={16} />}>
              {t('webImport.nav')}
            </Button>
            <Button component={Link} href="/dashboard/website/redirects" variant="subtle" leftSection={<IconArrowsRightLeft size={16} />}>
              {t('webRedirects.nav')}
            </Button>
            <Button component={Link} href="/dashboard/website/local" variant="subtle" leftSection={<IconMapPin size={16} />}>
              {t('webLocal.nav')}
            </Button>
            <Button component={Link} href="/dashboard/website/forms" variant="subtle" leftSection={<IconForms size={16} />}>
              {t('webSiteForms.nav')}
            </Button>
            <Button component={Link} href="/dashboard/website/landing" variant="subtle" leftSection={<IconTargetArrow size={16} />}>
              {t('webSiteForms.landing.nav')}
            </Button>
            <Button component={Link} href="/dashboard/website/submissions" variant="subtle" leftSection={<IconInbox size={16} />}>
              {t('webSiteForms.submissionsNav')}
            </Button>
            <Button variant="default" leftSection={<IconEye size={16} />} onClick={openPreview}>
              {t('webMore.productParts.preview')}
            </Button>
            {approver && (
              <Button
                leftSection={<IconRocket size={16} />}
                loading={publish.isPending}
                disabled={dirty}
                title={dirty ? t('webMore.website.saveFirst') : undefined}
                onClick={() => publish.mutate()}
              >
                {mine.site.status === 'published' ? t('webMore.website.publishChanges') : t('webMore.website.publish')}
              </Button>
            )}
          </Group>
        )}
      </Group>

      {!mine ? (
        <CreateSite onCreated={setMine} />
      ) : (
        <>
          {mine.site.status === 'published' && (
            <Alert mb="md" variant="light" color="teal" icon={<IconWorldWww size={16} />}>
              <Group justify="space-between">
                {/* G11.6: the own domain is the address once it is live. */}
                <Anchor href={liveUrl} target="_blank" rel="noopener">
                  {liveUrl} <IconExternalLink size={12} />
                </Anchor>
                {approver && (
                  <Button size="xs" variant="subtle" color="red" loading={unpublish.isPending} onClick={async () => {
                    if (await askConfirm(t('webMore.website.offlineConfirm'), { danger: true })) unpublish.mutate();
                  }}>
                    {t('webMore.website.takeOffline')}
                  </Button>
                )}
              </Group>
            </Alert>
          )}
          {!approver && (
            <Alert mb="md" variant="light" color="gray">
              {t('webMore.website.editOnly')}
            </Alert>
          )}

          <Tabs value={tab} onChange={setTab} keepMounted={false}>
            <Tabs.List mb="md">
              <Tabs.Tab value="pages" leftSection={<IconFileText size={16} />}>{t('webMore.website.tabPages')}</Tabs.Tab>
              <Tabs.Tab value="design" leftSection={<IconPalette size={16} />}>{t('webMore.website.tabDesign')}</Tabs.Tab>
              <Tabs.Tab value="details" leftSection={<IconId size={16} />}>{t('webMore.website.tabDetails')}</Tabs.Tab>
              <Tabs.Tab value="visitors" leftSection={<IconChartBar size={16} />}>{t('webMore.website.tabVisitors')}</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="pages">
              <Group align="flex-start" gap="lg" wrap="nowrap">
                <Card withBorder radius="md" p="xs" w={240} style={{ flexShrink: 0 }}>
                  {pages.map((p) => (
                    <NavLink
                      key={p.id}
                      active={current?.id === p.id}
                      label={p.title}
                      description={p.slug ? `/${p.slug}` : t('webMore.website.homeSlug')}
                      rightSection={p.hidden ? <Badge size="xs" color="gray">{t('webMore.website.hiddenLower')}</Badge> : null}
                      onClick={async () => {
                        if (dirty && !(await askConfirm(t('webMore.website.discardConfirm'), { danger: true }))) return;
                        setPageId(p.id);
                        setDraft(null);
                      }}
                    />
                  ))}
                  <Button
                    fullWidth
                    mt="xs"
                    size="xs"
                    variant="subtle"
                    leftSection={<IconPlus size={12} />}
                    loading={addPage.isPending}
                    disabled={pages.length >= 20}
                    onClick={() => {
                      const title = window.prompt(t('webMore.website.pageNamePrompt'));
                      if (title?.trim()) addPage.mutate(title.trim());
                    }}
                  >
                    {t('webMore.website.addPage')}
                  </Button>
                </Card>

                {draft && (
                  <Stack style={{ flex: 1, minWidth: 0 }} gap="md">
                    <Card withBorder radius="md" p="md">
                      <SimpleGrid cols={{ base: 1, sm: 2 }}>
                        <TextInput
                          label={t('webMore.website.pageName')}
                          value={draft.title}
                          onChange={(e) => {
                            const title = e.currentTarget.value;
                            setDraft((d) => (d ? { ...d, title } : d));
                            setDirty(true);
                          }}
                        />
                        <TextInput
                          label={t('webMore.website.address')}
                          leftSection={<Text size="xs">/</Text>}
                          disabled={draft.slug === ''}
                          description={draft.slug === '' ? t('webMore.website.homePage') : undefined}
                          value={draft.slug}
                          onChange={(e) => {
                            const slug = e.currentTarget.value;
                            setDraft((d) => (d ? { ...d, slug } : d));
                            setDirty(true);
                          }}
                        />
                        <TextInput
                          label={t('webMore.website.searchTitle')}
                          description={t('webMore.website.searchTitleHelp')}
                          maxLength={70}
                          value={draft.seo.title ?? ''}
                          onChange={(e) => {
                            const title = e.currentTarget.value;
                            setDraft((d) => (d ? { ...d, seo: { ...d.seo, title } } : d));
                            setDirty(true);
                          }}
                        />
                        <TextInput
                          label={t('webMore.website.searchDesc')}
                          description={t('webMore.website.searchDescHelp')}
                          maxLength={160}
                          value={draft.seo.description ?? ''}
                          onChange={(e) => {
                            const description = e.currentTarget.value;
                            setDraft((d) => (d ? { ...d, seo: { ...d.seo, description } } : d));
                            setDirty(true);
                          }}
                        />
                      </SimpleGrid>
                      <Group mt="sm">
                        <Switch
                          label={t('webMore.website.showInMenu')}
                          checked={draft.showInNav}
                          onChange={(e) => {
                            const showInNav = e.currentTarget.checked;
                            setDraft((d) => (d ? { ...d, showInNav } : d));
                            setDirty(true);
                          }}
                        />
                        {draft.slug !== '' && (
                          <Switch
                            label={t('webMore.website.hidden')}
                            checked={draft.hidden}
                            onChange={(e) => {
                              const hidden = e.currentTarget.checked;
                              setDraft((d) => (d ? { ...d, hidden } : d));
                              setDirty(true);
                            }}
                          />
                        )}
                      </Group>
                    </Card>

                    <BlockEditor
                      blocks={draft.blocks}
                      onChange={(blocks: SiteBlock[]) => {
                        setDraft((d) => (d ? { ...d, blocks } : d));
                        setDirty(true);
                      }}
                    />

                    <Group justify="space-between">
                      {draft.slug !== '' ? (
                        <Button
                          variant="subtle"
                          color="red"
                          leftSection={<IconTrash size={14} />}
                          onClick={() => void askConfirm(t('webMore.website.deletePageConfirm', { name: draft.title }), { danger: true }).then((ok) => ok && deletePage.mutate(draft.id))}
                        >
                          {t('webMore.website.deletePage')}
                        </Button>
                      ) : (
                        <span />
                      )}
                      <Group>
                        <Button
                          variant="light"
                          leftSection={<IconLayoutBoard size={14} />}
                          component={Link}
                          href={`/dashboard/website/visual?page=${draft.id}`}
                          // Unsaved form edits would be lost: save them first.
                          disabled={dirty}
                          title={dirty ? t('webMore.website.saveFirst') : undefined}
                        >
                          {t('webMore.website.visualOpen')}
                        </Button>
                        <Button
                          variant="default"
                          disabled={!dirty}
                          onClick={() => {
                            setDraft(current);
                            setDirty(false);
                          }}
                        >
                          {t('webMore.website.discard')}
                        </Button>
                        <Button loading={savePage.isPending} disabled={!dirty} onClick={() => draft && savePage.mutate(draft)}>
                          {t('webMore.website.savePage')}
                        </Button>
                      </Group>
                    </Group>
                  </Stack>
                )}
              </Group>
            </Tabs.Panel>

            <Tabs.Panel value="design">
              <SiteArtDirection
                mine={mine}
                // Unsaved page edits would be overwritten: save them first.
                blocked={dirty}
                onApplied={(m) => {
                  setMine(m);
                  setDraft(null);
                }}
              />
              <DesignTab
                key={`${mine.site.theme}-${mine.site.updatedAt}`}
                site={mine.site}
                saving={updateSite.isPending}
                onSave={(patch) => updateSite.mutate(patch)}
              />
            </Tabs.Panel>

            <Tabs.Panel value="details">
              <Stack gap="md">
                <DetailsTab site={mine.site} saving={updateSite.isPending} onSave={(patch) => updateSite.mutate(patch)} />
                <OwnDomainCard approver={approver} />
              </Stack>
            </Tabs.Panel>

            <Tabs.Panel value="visitors">
              <VisitorsTab />
            </Tabs.Panel>
          </Tabs>
        </>
      )}
    </Box>
  );
}

type SitePatch = Parameters<typeof SitesService.update>[0];

function DesignTab({ site, saving, onSave }: { site: Site; saving: boolean; onSave: (p: SitePatch) => void }) {
  const { t } = useT();
  const [theme, setTheme] = useState(site.theme);
  const [primary, setPrimary] = useState(site.brand.primaryColor ?? '');
  const [accent, setAccent] = useState(site.brand.accentColor ?? '');
  const [logo, setLogo] = useState(site.brand.logoUrl ?? '');
  const { data: suggestion } = useQuery({
    queryKey: ['site-brand-suggestion'],
    queryFn: () => SitesService.brandSuggestion(),
  });
  const fromLogo = useMutation({
    mutationFn: () => SitesService.brandSuggestion(logo.trim() || undefined),
    onSuccess: (r) => {
      if (!r.palette || r.palette.monochrome) {
        notifications.show({ message: t(r.palette ? 'webMore.website.logoMonochrome' : 'webMore.website.logoUnreadable') });
        return;
      }
      setPrimary(r.palette.primaryColor);
      setAccent(r.palette.accentColor ?? '');
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  return (
    <Card withBorder radius="md" p="md" maw={760}>
      <Text fw={500} mb="xs">{t('webMore.catalogs.theme')}</Text>
      <ThemePicker value={theme} onChange={setTheme} suggested={suggestion?.theme} />
      <SimpleGrid cols={{ base: 1, sm: 2 }} mt="md">
        <ColorInput label={t('webMore.website.brandColour')} description={t('webMore.website.brandColourHelp')} value={primary} onChange={setPrimary} format="hex" />
        <ColorInput label={t('webMore.website.accentColour')} value={accent} onChange={setAccent} format="hex" />
      </SimpleGrid>
      <TextInput mt="md" label={t('webMore.website.logoUrl')} description={t('webMore.website.logoUrlHelp')} value={logo} onChange={(e) => setLogo(e.currentTarget.value)} />
      <Group mt="xs">
        <Button size="xs" variant="light" leftSection={<IconPalette size={14} />} loading={fromLogo.isPending} onClick={() => fromLogo.mutate()}>
          {t('webMore.website.useLogoColours')}
        </Button>
      </Group>
      <Group justify="flex-end" mt="md">
        <Button
          loading={saving}
          onClick={() => onSave({ theme, brand: { primaryColor: primary || undefined, accentColor: accent || undefined, logoUrl: logo } })}
        >
          {t('webMore.website.saveDesign')}
        </Button>
      </Group>
    </Card>
  );
}

function DetailsTab({ site, saving, onSave }: { site: Site; saving: boolean; onSave: (p: SitePatch) => void }) {
  const { t } = useT();
  const [subdomain, setSubdomain] = useState(site.subdomain);
  const [contact, setContact] = useState(site.contact);
  const [seo, setSeo] = useState(site.seo);
  const { data: check } = useQuery({
    queryKey: ['subdomain-check', subdomain],
    queryFn: () => SitesService.checkSubdomain(subdomain),
    enabled: subdomain !== site.subdomain && subdomain.length >= 3,
  });
  const setC = (k: keyof Site['contact'], v: string) => setContact((c) => ({ ...c, [k]: v }));
  const subError = subdomain !== site.subdomain && check && !check.available ? check.reason : null;
  const preview = useMemo(() => siteUrl(subdomain || site.subdomain), [subdomain, site.subdomain]);

  return (
    <Card withBorder radius="md" p="md" maw={760}>
      <TextInput
        label={t('webMore.website.websiteAddress')}
        description={preview}
        value={subdomain}
        error={subError}
        onChange={(e) => setSubdomain(e.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
      />
      <Text fw={500} mt="lg" mb="xs">{t('webMore.website.howReach')}</Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput label={t('webMore.website.whatsappNumber')} description={t('webMore.website.whatsappHelp')} value={contact.whatsapp ?? ''} onChange={(e) => setC('whatsapp', e.currentTarget.value)} />
        <TextInput label={t('app.phone')} value={contact.phone ?? ''} onChange={(e) => setC('phone', e.currentTarget.value)} />
        <TextInput label={t('webMore.website.email')} value={contact.email ?? ''} onChange={(e) => setC('email', e.currentTarget.value)} />
        <TextInput label={t('webMore.website.hours')} placeholder={t('webMore.website.hoursPh')} value={contact.hours ?? ''} onChange={(e) => setC('hours', e.currentTarget.value)} />
      </SimpleGrid>
      <Textarea mt="sm" label={t('webMore.website.postalAddress')} autosize minRows={2} value={contact.address ?? ''} onChange={(e) => setC('address', e.currentTarget.value)} />
      <TextInput mt="sm" label={t('webMore.website.mapsLink')} value={contact.mapUrl ?? ''} onChange={(e) => setC('mapUrl', e.currentTarget.value)} />
      <Text fw={500} mt="lg" mb="xs">{t('webMore.website.searchEngines')}</Text>
      <TextInput label={t('webMore.website.siteTitle')} maxLength={70} value={seo.title ?? ''} onChange={(e) => { const title = e.currentTarget.value; setSeo((s) => ({ ...s, title })); }} />
      <Textarea mt="sm" label={t('webMore.website.siteDesc')} maxLength={160} autosize value={seo.description ?? ''} onChange={(e) => { const description = e.currentTarget.value; setSeo((s) => ({ ...s, description })); }} />
      {/* G12.1: AI answer engines always read the site; model training is the owner's choice. */}
      <Text fw={500} mt="lg" mb={4}>{t('webMore.website.aiTitle')}</Text>
      <Text size="sm" c="dimmed" mb="xs">
        {t('webMore.website.aiHelp')}{' '}
        <Anchor href={siteUrl(site.subdomain, '/llms.txt')} target="_blank" rel="noopener">
          llms.txt
        </Anchor>
      </Text>
      <Switch
        checked={(seo.aiTraining ?? 'allow') === 'allow'}
        onChange={(e) => {
          const on = e.currentTarget.checked;
          setSeo((s) => ({ ...s, aiTraining: on ? 'allow' : 'block' }));
        }}
        label={t('webMore.website.aiTraining')}
        description={t('webMore.website.aiTrainingHelp')}
      />
      <Group justify="flex-end" mt="md">
        <Button
          loading={saving}
          disabled={Boolean(subError)}
          onClick={() => onSave({ ...(subdomain !== site.subdomain ? { subdomain } : {}), contact, seo })}
        >
          {t('webMore.website.saveDetails')}
        </Button>
      </Group>
    </Card>
  );
}

const KIND_LABELS = (t: AppT): Record<string, string> => ({
  view: t('webMore.website.kViews'),
  whatsapp_click: t('webMore.website.kWhatsapp'),
  call_click: t('webMore.website.kCalls'),
  form_submit: t('webMore.website.kForms'),
});

function VisitorsTab() {
  const { t } = useT();
  const labels = KIND_LABELS(t);
  const { data, isLoading } = useQuery({ queryKey: ['site-stats'], queryFn: () => SitesService.stats(30) });
  if (isLoading || !data) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  return (
    <Stack maw={900}>
      <Text size="sm" c="dimmed">{t('webMore.website.last30')}</Text>
      <SimpleGrid cols={{ base: 2, sm: 5 }}>
        {[...Object.keys(labels).map((k) => ({ label: labels[k], value: data.totals[k] ?? 0 })), { label: t('webMore.website.newLeads'), value: data.leads }].map((card) => (
          <Card key={card.label} withBorder radius="md" p="md">
            <Text size="xs" c="dimmed">{card.label}</Text>
            <Text fw={700} fz={26}>{card.value.toLocaleString()}</Text>
          </Card>
        ))}
      </SimpleGrid>
      {/* G12.3: visits ChatGPT, Perplexity, Gemini and other AI answers sent, and what they did. */}
      <Card withBorder radius="md" p="md">
        <Text fw={500}>{t('webMore.website.aiVisitsTitle')}</Text>
        <Text size="xs" c="dimmed" mb="xs">{t('webMore.website.aiVisitsHelp')}</Text>
        {!data.ai?.engines.length ? (
          <Text size="sm" c="dimmed">{t('webMore.website.aiVisitsNone')}</Text>
        ) : (
          <Table.ScrollContainer minWidth={560} type="native">
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webMore.website.aiEngine')}</Table.Th>
                  <Table.Th ta="right">{t('webMore.website.aiVisits')}</Table.Th>
                  <Table.Th ta="right">{t('webMore.website.aiContacts')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.ai.engines.map((e) => (
                  <Table.Tr key={e.engine}>
                    <Table.Td>{AI_ENGINE_NAMES[e.engine] ?? e.engine}</Table.Td>
                    <Table.Td ta="right">{e.visits.toLocaleString()}</Table.Td>
                    <Table.Td ta="right">{e.contacts.toLocaleString()}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {data.ai?.pages.length ? (
          <Text size="xs" c="dimmed" mt="xs">
            {t('webMore.website.aiPages', { pages: data.ai.pages.slice(0, 3).map((p) => p.path).join(', ') })}
          </Text>
        ) : null}
      </Card>
      <Card withBorder radius="md" p="md">
        <Text fw={500} mb="xs">{t('webMore.website.mostVisited')}</Text>
        {data.topPages.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webMore.website.noVisits')}</Text>
        ) : (
          <Table.ScrollContainer minWidth={560} type="native">
            <Table>
              <Table.Tbody>
                {data.topPages.map((p) => (
                  <Table.Tr key={p.path}>
                    <Table.Td>{p.path}</Table.Td>
                    <Table.Td ta="right">{p.views.toLocaleString()}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>
    </Stack>
  );
}
