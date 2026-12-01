'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { Center, Loader } from '@mantine/core';
import 'leaflet/dist/leaflet.css';
import '@/components/vastu/editor/vastu-editor.css';

// Leaflet and the canvas-based plan tools only run in the browser.
const VastuEditor = dynamic(() => import('@/components/vastu/editor/VastuEditor'), {
  ssr: false,
  loading: () => <Center p="xl"><Loader /></Center>,
});

export default function VastuProjectPage() {
  const { id } = useParams<{ id: string }>();
  return <VastuEditor id={id} />;
}
