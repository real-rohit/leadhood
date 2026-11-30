'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Center, CloseButton, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconCompass, IconPlus, IconSearch } from '@tabler/icons-react';
import {
  VastuService,
  VASTU_CONFIG_KEY,
  VASTU_PROJECTS_KEY,
  type VastuFlow,
} from '@/services/vastu.service';
import { StartChoiceModal, StartOption } from '@/components/vastu/StartChoiceModal';
import { VastuProjectCard, VastuProjectCardSkeleton } from '@/components/vastu/VastuProjectCard';
import '@/components/vastu/vastu-screens.css';
import { useT } from '@/i18n/app';

export default function VastuProjectsPage() {
  const { t } = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search.trim(), 300);
  const [startOpen, setStartOpen] = useState(false);
  // Each opening remounts the dialog: fresh default name, and the flow picked in the empty state.
  const [start, setStart] = useState<{ n: number; flow: VastuFlow }>({ n: 0, flow: 'have' });
  const openStart = (flow: VastuFlow = 'have') => {
    setStart(p => ({ n: p.n + 1, flow }));
    setStartOpen(true);
  };

  const config = useQuery({ queryKey: VASTU_CONFIG_KEY, queryFn: VastuService.config, staleTime: 5 * 60_000 });
  const enabled = config.data?.enabled === true;

  const projects = useInfiniteQuery({
    queryKey: [...VASTU_PROJECTS_KEY, q],
    queryFn: ({ pageParam }) => VastuService.list({ search: q || undefined, cursor: pageParam || undefined }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    enabled,
  });

  const create = useMutation({
    mutationFn: (v: { name: string; flow: VastuFlow }) => VastuService.create(v),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: VASTU_PROJECTS_KEY });
      router.push(`/dashboard/vastu/${p.id}`);
    },
  });
  const duplicate = useMutation({
    mutationFn: (id: string) => VastuService.duplicate(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: VASTU_PROJECTS_KEY });
      notifications.show({ message: t('webVastu.list.duplicated'), color: 'teal' });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => VastuService.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: VASTU_PROJECTS_KEY });
      notifications.show({ message: t('webVastu.list.deleted') });
    },
  });

  if (config.isSuccess && !enabled) {
    return (
      <Center p="xl">
        <Alert color="gray" maw={520}>{t('webVastu.list.off')}</Alert>
      </Center>
    );
  }

  const items = projects.data?.pages.flatMap((p) => p.items) ?? [];
  // No projects at all: the empty state carries the one "New project" button.
  const blank = projects.isSuccess && items.length === 0 && !q;

  return (
    <div className="vs-list">
      <header className="vs-list-head">
        <div>
          <h1 className="vs-list-title">{t('webVastu.list.title')}</h1>
          <p className="vs-list-sub">{t('webVastu.list.subtitle')}</p>
        </div>
        {!blank && (
          <Button leftSection={<IconPlus size={16} />} onClick={() => openStart()} disabled={!enabled}>
            {t('webVastu.list.new')}
          </Button>
        )}
      </header>

      {!blank && (
        <div className="vs-list-tools">
          <TextInput
            leftSection={<IconSearch size={16} />}
            rightSection={search ? <CloseButton size="sm" onClick={() => setSearch('')} aria-label={t('webVastu.list.clearSearch')} /> : null}
            placeholder={t('webVastu.list.search')}
            aria-label={t('webVastu.list.search')}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          {projects.isSuccess && items.length > 0 && (
            <span className="vs-list-count" aria-live="polite">
              {t('webVastu.list.count', { n: items.length + (projects.hasNextPage ? '+' : '') })}
            </span>
          )}
        </div>
      )}

      {projects.isLoading || config.isLoading ? (
        <div className="vs-list-grid">
          {Array.from({ length: 4 }).map((_, i) => <VastuProjectCardSkeleton key={i} />)}
        </div>
      ) : blank ? (
        <section className="vs-empty">
          <div className="vs-empty-mark"><IconCompass size={36} stroke={1.4} /></div>
          <h2 className="vs-empty-title">{t('webVastu.list.emptyTitle')}</h2>
          <p className="vs-empty-text">{t('webVastu.list.empty')}</p>
          <div className="vs-empty-choices">
            <StartOption flow="have" onClick={() => openStart('have')} />
            <StartOption flow="build" onClick={() => openStart('build')} />
          </div>
        </section>
      ) : items.length === 0 ? (
        <section className="vs-empty">
          <p className="vs-empty-text">{t('webVastu.list.noMatch', { q })}</p>
          <Button variant="default" onClick={() => setSearch('')}>{t('webVastu.list.clearSearch')}</Button>
        </section>
      ) : (
        <div className="vs-list-grid">
          {items.map((p) => (
            <VastuProjectCard
              key={p.id}
              project={p}
              onDuplicate={() => duplicate.mutate(p.id)}
              onDelete={async () => {
                if (await askConfirm(t('webVastu.list.deleteConfirm', { name: p.name }), { danger: true })) remove.mutate(p.id);
              }}
            />
          ))}
        </div>
      )}

      {projects.hasNextPage && (
        <div className="vs-list-more">
          <Button variant="default" onClick={() => projects.fetchNextPage()} loading={projects.isFetchingNextPage}>
            {t('webVastu.list.loadMore')}
          </Button>
        </div>
      )}

      <StartChoiceModal
        key={start.n}
        initialFlow={start.flow}
        opened={startOpen}
        onClose={() => setStartOpen(false)}
        onStart={(name, flow) => create.mutate({ name, flow })}
        loading={create.isPending}
      />
    </div>
  );
}
