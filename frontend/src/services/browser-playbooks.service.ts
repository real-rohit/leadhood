import { api } from '../utils/api';

/** Setup helpers (onboarding playbooks): /api/browser-playbooks. Same tools as MCP list/start_browser_playbook. */
export type PlaybookStepStatus = 'done' | 'current' | 'todo' | 'skipped';

export interface PlaybookField {
  key: string;
  label: string;
  kind: 'text' | 'secret' | 'phone' | 'select' | 'members';
  required: boolean;
  placeholder: string | null;
  options: string[] | null;
}

export interface PlaybookHold {
  holdId: string;
  stepId: string;
  tool: string;
  label: string;
  status: string;
  error?: string | null;
}

export interface PlaybookStepView {
  id: string;
  title: string;
  help: string;
  kind: 'action' | 'human' | 'browser';
  next: 'hand_over' | 'run_action' | 'browser_task' | 'confirm';
  humanOnly: string | null;
  handOver: string | null;
  approveEach: boolean;
  optional: boolean;
  link: string | null;
  fields: PlaybookField[];
  savesSecret: string | null;
  ownerHold: boolean;
  status: PlaybookStepStatus;
  checked: boolean | null;
  holds: PlaybookHold[];
}

export interface PlaybookRunView {
  runId: string;
  key: string;
  title: string;
  summary: string;
  surface: 'phone' | 'desktop';
  guideOnly: boolean;
  status: 'active' | 'done' | 'stopped';
  currentStepId: string | null;
  steps: PlaybookStepView[];
  collected: { instanceId?: string; invited?: Array<{ email: string; role: string; inviteUrl: string | null }>; plan?: string; paymentLink?: string };
  display: { ready?: boolean; connected?: boolean; image?: string | null; pairingCode?: string | null; expiresInSeconds?: number | null; message?: string | null } | null;
  browserTask: { taskId?: string; status: string | null; message?: string } | null;
  lastError: string | null;
}

export interface PlaybookListItem {
  key: string;
  title: string;
  summary: string;
  surface: 'phone' | 'desktop';
  guideOnly: boolean;
  needsExtension: boolean;
  available: boolean;
  settingsPage: string | null;
  steps: Array<{ id: string; title: string; humanOnly: string | null; optional: boolean }>;
  lastRun: { runId: string; status: 'active' | 'done' | 'stopped'; currentStep: string | null; updatedAt: string; finishedAt: string | null } | null;
}

export const BrowserPlaybooksService = {
  list: () => api.get<{ browserHelperAvailable: boolean; items: PlaybookListItem[] }>('browser-playbooks'),
  start: (key: string) => api.post<PlaybookRunView>(`browser-playbooks/${key}/start`, { via: 'web' }),
  /** `number`: a phone number for a WhatsApp pairing code instead of the QR. */
  view: (runId: string, number?: string) =>
    api.get<PlaybookRunView>(`browser-playbooks/runs/${runId}`, { via: 'web', ...(number ? { number } : {}) }),
  step: (runId: string, stepId: string, op: 'run' | 'done' | 'skip', input: Record<string, unknown> = {}) =>
    api.post<PlaybookRunView>(`browser-playbooks/runs/${runId}/steps/${stepId}`, { op, input, via: 'web' }),
  decide: (runId: string, holdId: string, action: 'approve' | 'reject') =>
    api.post<PlaybookRunView>(`browser-playbooks/runs/${runId}/holds/${holdId}/decide`, { action }),
  stop: (runId: string) => api.post<PlaybookRunView>(`browser-playbooks/runs/${runId}/stop`, {}),
};

export default BrowserPlaybooksService;
