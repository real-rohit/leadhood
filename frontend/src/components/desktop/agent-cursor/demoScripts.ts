/**
 * Demo scripts for the recordings, on the real screens (Leads, Tasks).
 *
 * Targets use the screen's own translated words (`t(…)`), so a script works in every language.
 * Narration (`say`) is an i18n key; the layer translates it.
 *
 * Run one from DevTools on a page with <AgentCursorLayer />:
 *   ventaiqAgentCursor.demo('leadsSearch', { city: 'Jaipur' })
 */
import type { AppKey, AppT } from '@/i18n/app';
import type { AgentStep } from './types';

export type DemoName = 'leadsSearch' | 'tasksToday' | 'tour';

export type DemoOptions = { city?: string };

const k = (key: AppKey) => key;

export function demoScript(name: DemoName, t: AppT, opts: DemoOptions = {}): AgentStep[] {
  const city = opts.city ?? 'Jaipur';
  const leads: AgentStep[] = [
    { kind: 'say', say: k('webDesktopAgentCursor.say.letMeDoIt') },
    { kind: 'openApp', text: 'leads', say: k('webDesktopAgentCursor.say.openLeads') },
    // The Leads search box (Mantine TextInput: its <label> gives the name).
    {
      kind: 'type',
      target: { role: 'textbox', name: t('webSales.leads.searchLeads') },
      text: city,
      say: k('webDesktopAgentCursor.say.searchCity'),
      params: { city },
      ms: 8000,
    },
    { kind: 'wait', ms: 900 },
    // The first lead card that shows the city; the click bubbles to the card's onClick.
    { kind: 'click', target: { text: city, nth: 0 }, say: k('webDesktopAgentCursor.say.openLead'), ms: 8000 },
  ];
  const tasks: AgentStep[] = [
    { kind: 'openApp', text: 'tasks', say: k('webDesktopAgentCursor.say.openTasks') },
    // Segment cards are role="button"; the Today card's name starts with "Today".
    {
      kind: 'click',
      target: { role: 'button', name: t('app.today') },
      say: k('webDesktopAgentCursor.say.filterToday'),
      ms: 8000,
    },
    { kind: 'scroll', say: k('webDesktopAgentCursor.say.lookDown') },
  ];
  const end: AgentStep = { kind: 'say', say: k('webDesktopAgentCursor.say.allDone'), ms: 1200 };
  switch (name) {
    case 'leadsSearch':
      return [...leads, end];
    case 'tasksToday':
      return [...tasks, end];
    case 'tour':
      return [...leads, { kind: 'wait', ms: 1200 }, ...tasks, end];
  }
}
