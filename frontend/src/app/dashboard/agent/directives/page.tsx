import { redirect } from 'next/navigation';

/** Owner decision 9: the page moved to /dashboard/agent/instructions; the old link keeps working. */
export default function AgentDirectivesRedirect() {
  redirect('/dashboard/agent/instructions');
}
