import { notFound } from 'next/navigation';
import { RecorderDemo } from '@/components/video-studio/recorder/RecorderDemo';

// Demo of the Video Studio recorder with a mock script and a mock upload. Not on prod
// unless NEXT_PUBLIC_VIDEO_RECORDER_DEMO=1 is set at build time.
export const metadata = { title: 'Video recorder demo', robots: { index: false, follow: false } };

export default function VideoRecorderDemoPage() {
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_VIDEO_RECORDER_DEMO !== '1') notFound();
  return <RecorderDemo />;
}
