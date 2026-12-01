import { redirectToTeam, type PageSearchParams } from '@/components/team/redirectToTeam';

/** Agent Health now lives in the Team app (People tab, issues only). */
export default async function AgentHealthRedirect({ searchParams }: { searchParams: PageSearchParams }) {
  return redirectToTeam(searchParams, { tab: 'people', issues: '1' });
}
