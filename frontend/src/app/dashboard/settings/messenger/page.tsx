import { redirect } from 'next/navigation';

/** Moved: this channel's setup lives on Social Media → facebook now. */
export default function MovedChannelSettings() {
  redirect('/dashboard/social?tab=facebook');
}
