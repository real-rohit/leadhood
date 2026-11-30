import { redirectToTeam, type PageSearchParams } from '@/components/team/redirectToTeam';

/** Agent Reports now lives in the Team app (People tab). */
export default async function AgentReportsRedirect({ searchParams }: { searchParams: PageSearchParams }) {
  return redirectToTeam(searchParams, { tab: 'people' });
}
