import { redirect } from 'next/navigation';

export type PageSearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Old report URLs (Agent Reports, Agent Health, Calls, Call Report) open the Team app's tab, query kept. */
export async function redirectToTeam(searchParams: PageSearchParams, extra: Record<string, string>): Promise<never> {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
    else if (v != null) q.set(k, v);
  }
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  redirect(`/dashboard/team?${q.toString()}`);
}
