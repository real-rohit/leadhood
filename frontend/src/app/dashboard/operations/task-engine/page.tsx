import { redirect } from 'next/navigation';

/** Old FMS page: chains now live in Workflows, the rest in Ops settings. */
export default function TaskEngineSettingsPage() {
  redirect('/dashboard/operations/workflows?tab=fms');
}
