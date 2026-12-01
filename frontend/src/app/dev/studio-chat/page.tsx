import { notFound } from 'next/navigation';
import { StudioChatStory } from '@/components/social/studio/agent/StudioChatStory';

// Story of the chat-first Video Studio (Chitra's states, the workspace with the mock agent).
// Not on prod unless NEXT_PUBLIC_DESKTOP_WIDGETS_STORY=1.
export const metadata = { title: 'Studio chat story', robots: { index: false, follow: false } };

export default function StudioChatStoryPage() {
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_DESKTOP_WIDGETS_STORY !== '1') notFound();
  return <StudioChatStory />;
}
