'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Center, Group, Loader, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconDeviceFloppy } from '@tabler/icons-react';
import { Puck, useGetPuck, type Data } from '@puckeditor/core';
// The build without Puck's external Inter font import: the dashboard calls no third party.
import '@puckeditor/core/no-external.css';

// Puck injects its own copy of the styles (which @imports Inter from rsms.me) unless it sees the
// static stylesheet's marker. On an in-app navigation it can look before the stylesheet above has
// applied, so set the marker as this module loads; the static CSS is imported right above.
if (typeof document !== 'undefined') {
  document.documentElement.style.setProperty('--_puck-styles-loaded', '"true"');
}
import { useT } from '@/i18n/app';
import type { PublicPageResponse } from '@/lib/site-public';
import { MarketingMaterialsService } from '@/services/marketing-materials.service';
import { SitesService } from '@/services/sites.service';
import { SiteFormsService } from '@/services/site-forms.service';
import { PreviewContext, buildConfig, fromPuck, toPuck } from '@/components/website/visual/puck-config';

/** Drag-and-drop editing of one website page on the page itself (G3.4). */
export default function VisualEditorPage() {
  return (
    <Suspense
      fallback={
        <Center h="60vh">
          <Loader />
        </Center>
      }
    >
      <VisualEditor />
    </Suspense>
  );
}

function SaveButton({ onSave, saving }: { onSave: (data: Data) => void; saving: boolean }) {
  const { t } = useT();
  const getPuck = useGetPuck();
  return (
    <Button size="xs" leftSection={<IconDeviceFloppy size={14} />} loading={saving} onClick={() => onSave(getPuck().appState.data)}>
      {t('webMore.website.savePage')}
    </Button>
  );
}

function VisualEditor() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const router = useRouter();
  const pageId = useSearchParams().get('page') ?? '';
  const { data: mine, isLoading } = useQuery({ queryKey: ['my-site'], queryFn: () => SitesService.get() });
  const { data: materials = [] } = useQuery({ queryKey: ['marketing-materials'], queryFn: () => MarketingMaterialsService.list() });
  const { data: categories = [] } = useQuery({ queryKey: ['site-categories'], queryFn: () => SitesService.categories() });
  const { data: formsData } = useQuery({ queryKey: ['site-forms'], queryFn: () => SiteFormsService.list() });
  const page = mine?.site?.pages.find((p) => p.id === pageId);

  const config = useMemo(
    () =>
      buildConfig(
        materials.filter((m) => m.mediaType === 'image').map((m) => ({ value: m.id, label: m.name })),
        categories.map((c) => ({ value: c.id, label: c.name })),
        (formsData?.forms ?? []).filter((f) => f.status === 'active').map((f) => ({ value: f.id, label: f.name })),
      ),
    [materials, categories, formsData],
  );
  const initial = useMemo(() => (page ? toPuck(page.blocks, page.title) : null), [page]);

  // The canvas shows the server's render of the draft; it catches up shortly after each edit.
  const [preview, setPreview] = useState<PublicPageResponse | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const refresh = useCallback(
    (data: Data) => {
      if (!pageId) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const mySeq = ++seq.current;
        SitesService.renderPage(pageId, fromPuck(data))
          .then((r) => {
            if (mySeq === seq.current) setPreview(r);
          })
          .catch(() => undefined);
      }, 500);
    },
    [pageId],
  );
  useEffect(() => {
    if (initial) refresh(initial);
  }, [initial, refresh]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const [dirty, setDirty] = useState(false);
  const save = useMutation({
    mutationFn: (data: Data) => SitesService.updatePage(pageId, { blocks: fromPuck(data) }),
    onSuccess: (res) => {
      queryClient.setQueryData(['my-site'], { site: res });
      setDirty(false);
      notifications.show({ color: 'green', message: t('webMore.website.visualSaved') });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (isLoading) {
    return (
      <Center h="60vh">
        <Loader />
      </Center>
    );
  }
  if (!page || !initial) {
    return (
      <Center h="60vh">
        <Text>
          {t('webMore.website.visualNoPage')}{' '}
          <Link href="/dashboard/website">{t('webMore.website.visualBack')}</Link>
        </Text>
      </Center>
    );
  }

  return (
    <PreviewContext.Provider value={{ page: preview }}>
      {/* Full screen over the dashboard chrome: the editor needs the room. */}
      <div style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'var(--mantine-color-body)' }}>
        <Puck
          config={config}
          data={initial}
          headerTitle={`${t('webMore.website.visualTitle')}: ${page.title}`}
          onChange={(data) => {
            setDirty(true);
            refresh(data);
          }}
          overrides={{
            headerActions: () => (
              <Group gap="xs">
                <Button
                  size="xs"
                  variant="subtle"
                  component={Link}
                  href="/dashboard/website"
                  leftSection={<IconArrowLeft size={14} />}
                  onClick={(e: React.MouseEvent) => {
                    if (!dirty) return;
                    // The in-app dialog is async, so stop the link first and navigate once confirmed.
                    e.preventDefault();
                    void askConfirm(t('webMore.website.discardConfirm'), { danger: true }).then(
                      (ok) => ok && router.push('/dashboard/website'),
                    );
                  }}
                >
                  {t('webMore.website.visualBack')}
                </Button>
                <SaveButton onSave={(data) => save.mutate(data)} saving={save.isPending} />
              </Group>
            ),
          }}
        />
      </div>
    </PreviewContext.Provider>
  );
}
