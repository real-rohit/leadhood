import { redirect } from 'next/navigation';

/** Moved: this channel's setup lives on Social Media → instagram now. */
export default function MovedChannelSettings() {
  redirect('/dashboard/social?tab=instagram');
}
