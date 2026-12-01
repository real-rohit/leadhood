import { redirect } from 'next/navigation';

/** Product sharing moved to AI Orchestration; keeps old links and bookmarks working. */
export default function ProductSharingRedirect() {
  redirect('/dashboard/ai-orchestration?tab=product-sharing');
}
