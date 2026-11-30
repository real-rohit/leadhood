'use client';

import { useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Center, Container, Loader, Stack, Text, Title } from '@mantine/core';
import { VastuPublicError, VastuService } from '@/services/vastu.service';
import { useT } from '@/i18n/app';
import { computeResults, has3dModel } from '@/components/vastu/lib';
import { hydrate } from '@/components/vastu/editor/useVastuProject';
import { VastuReportBody } from '@/components/vastu/report/VastuReportBody';
import '@/components/vastu/editor/vastu-editor.css';
import '@/components/vastu/report/vastu-report.css';

// three.js only runs in the browser and is big.
const House3D = dynamic(() => import('@/components/vastu/three/House3D'), { ssr: false, loading: () => <Center h="100%"><Loader /></Center> });

const noop = () => {};

/** Share link of a Vastu project: no login, read-only report and 3D walkthrough (the plan photo needs login, so it is left out). */
export default function VastuSharedViewPage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useT();
  const query = useQuery({
    queryKey: ['vastu', 'public', token],
    queryFn: () => VastuService.publicView(token),
    retry: (n, e) => !(e instanceof VastuPublicError && e.status < 500) && n < 2,
    refetchOnWindowFocus: false,
  });
  const state = useMemo(() => (query.data ? hydrate(query.data) : null), [query.data]);
  const results = useMemo(() => (state ? computeResults(state) : null), [state]);

  if (query.isLoading) return <Center mih="100dvh"><Loader /></Center>;
  if (query.isError || !query.data || !state) {
    const gone = query.error instanceof VastuPublicError && query.error.status === 404;
    return (
      <Center mih="100dvh" p="md">
        <Alert color={gone ? 'gray' : 'red'}>{t(gone ? 'webVastu.share.notFound' : 'webVastu.share.loadFailed')}</Alert>
      </Center>
    );
  }

  const has3d = has3dModel(state);
  return (
    <Box mih="100dvh" py="lg" style={{ background: 'var(--color-bg-page)' }}>
      <Container size="lg">
        <Stack gap="lg">
          <Stack gap={2}>
            <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{t('webVastu.report.title')}</Text>
            <Title order={2}>{query.data.name}</Title>
          </Stack>

          <Stack gap="xs">
            <Title order={4}>{t('webVastu.share.walkthrough')}</Title>
            {has3d ? (
              <Box pos="relative" h="min(70dvh, 640px)" style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--color-border-default)' }}>
                <House3D state={state} results={results} patch={noop} aiAvailable={false} projectId="" readOnly />
              </Box>
            ) : (
              <Text size="sm" c="dimmed">{t('webVastu.share.no3d')}</Text>
            )}
          </Stack>

          <Stack className="vastu-report" gap="lg">
            <VastuReportBody state={state} results={results} />
            <Text size="xs" c="dimmed" ta="center" className="vastu-report-foot">{t('webVastu.report.madeWith')}</Text>
          </Stack>
        </Stack>
      </Container>
    </Box>
  );
}
