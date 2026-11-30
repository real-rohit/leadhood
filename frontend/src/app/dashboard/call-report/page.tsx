import { redirectToTeam, type PageSearchParams } from '@/components/team/redirectToTeam';

/** Call Report now lives in the Team app (Calls tab). */
export default async function CallReportRedirect({ searchParams }: { searchParams: PageSearchParams }) {
  return redirectToTeam(searchParams, { tab: 'calls' });
}
