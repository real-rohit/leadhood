'use client';

import { useParams } from 'next/navigation';
import { StudioShell } from '@/components/social/studio/StudioShell';

/** One Studio video: Script → Record → AI edit → Edit → Publish. */
export default function StudioProjectPage() {
  const params = useParams();
  const raw = params?.id;
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (!id) return null;
  return <StudioShell key={id} projectId={id} />;
}
