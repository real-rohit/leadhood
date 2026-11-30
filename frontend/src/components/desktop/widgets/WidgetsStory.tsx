'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuthStore } from '@/store/auth.store';
import { hydratePrefs } from '../prefs/sync';
import { DesktopWidgets } from './DesktopWidgets';
import { OPEN_AGENT_EVENT, OPEN_APP_EVENT } from './bridge';
import { EMPLOYEE_OPEN_EVENT } from '../employees/employeesBus';
import story from './story.module.css';

/**
 * Dev-only story for the desktop widgets (no login): `/dev/desktop-widgets?role=owner|agent`
 * and `&edit=1` / `&gallery=1`. It signs in a fake member in memory only, so every API call goes
 * to the real `/api` — run it under Playwright with the mocks in
 * `tests/desktop-os/fixtures/widgets/` (see tests/desktop-os/widgets.mocks.ts).
 */
export function WidgetsStory() {
  const params = useSearchParams();
  const role = params.get('role') === 'agent' ? 'agent' : params.get('role') === 'manager' ? 'manager' : 'owner';
  const [ready, setReady] = useState(false);
  const [last, setLast] = useState('');

  useEffect(() => {
    const prev = useAuthStore.getState().userProfile;
    useAuthStore.setState({
      isAuthenticated: true,
      userProfile: {
        id: role === 'agent' ? 'user-agent-1' : 'user-owner-1',
        email: `${role}@example.test`,
        name: role === 'agent' ? 'Test Agent' : 'Test Owner',
        role,
        organizationId: 'org-story',
        organizationName: 'Story Org',
      },
    });
    // The widget layout lives in the member's desktop preferences (the dashboard shell loads them).
    void hydratePrefs(`story-${role}`, 'org-story');
    setReady(true);
    return () => useAuthStore.setState({ userProfile: prev });
  }, [role]);

  useEffect(() => {
    const onApp = (e: Event) => setLast(`openApp ${JSON.stringify((e as CustomEvent).detail)}`);
    const onAgent = (e: Event) => setLast(`openAgent ${JSON.stringify((e as CustomEvent).detail)}`);
    const onEmployee = (e: Event) => setLast(`openEmployee ${JSON.stringify((e as CustomEvent).detail)}`);
    window.addEventListener(OPEN_APP_EVENT, onApp);
    window.addEventListener(OPEN_AGENT_EVENT, onAgent);
    window.addEventListener(EMPLOYEE_OPEN_EVENT, onEmployee);
    return () => {
      window.removeEventListener(OPEN_APP_EVENT, onApp);
      window.removeEventListener(OPEN_AGENT_EVENT, onAgent);
      window.removeEventListener(EMPLOYEE_OPEN_EVENT, onEmployee);
    };
  }, []);

  if (!ready) return null;
  return (
    <div className={story.wallpaper}>
      <div className={story.frame}>
        <DesktopWidgets
          key={role}
          userId={`story-${role}`}
          orgId="org-story"
          editing={params.get('edit') === '1' ? true : undefined}
          galleryOpen={params.get('gallery') === '1' ? true : undefined}
          center={<div className={story.agent} aria-hidden />}
        />
      </div>
      <output className={story.log} data-testid="widget-bus-log">{last}</output>
    </div>
  );
}
