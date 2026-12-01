import { notFound } from 'next/navigation';
import { RobotStory } from '@/components/desktop/face/RobotStory';

// Story of the agent robot (moods, sizes, AI employee family, light / dark, chat, mini dock).
// Not on prod unless NEXT_PUBLIC_DESKTOP_WIDGETS_STORY=1.
export const metadata = { title: 'Agent robot story', robots: { index: false, follow: false } };

export default function AgentRobotStoryPage() {
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_DESKTOP_WIDGETS_STORY !== '1') notFound();
  return <RobotStory />;
}
