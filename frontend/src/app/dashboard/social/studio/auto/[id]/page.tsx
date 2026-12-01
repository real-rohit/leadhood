'use client';

import { useParams } from 'next/navigation';
import { AutoEditProject } from '@/components/social/studio/auto/AutoEditProject';

/** One auto edit: the cost and credits, the live progress, then the finished video. */
export default function StudioAutoEditProjectPage() {
  const params = useParams();
  const raw = params?.id;
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (!id) return null;
  return <AutoEditProject key={id} projectId={id} />;
}
