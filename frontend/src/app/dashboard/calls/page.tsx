import { redirectToTeam, type PageSearchParams } from '@/components/team/redirectToTeam';

/** Calls now lives in the Team app (Calls tab). */
export default async function CallsRedirect({ searchParams }: { searchParams: PageSearchParams }) {
  return redirectToTeam(searchParams, { tab: 'calls' });
}
