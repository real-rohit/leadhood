import { api } from '../utils/api';

/** Owner buttons (backend task-engine-action-buttons.service.ts). */

export const BUTTON_PLACES = ['tasks', 'home', 'records', 'task', 'lead', 'chat', 'menu'] as const;
export type ButtonPlace = (typeof BUTTON_PLACES)[number];

export const BUTTON_ACTION_TYPES = [
  'open_form',
  'start_chain',
  'quick_entry',
  'open_page',
  'open_link',
  'give_task',
  'notify',
] as const;
export type ButtonActionType = (typeof BUTTON_ACTION_TYPES)[number];

export const BUTTON_ICONS = [
  'plus', 'form', 'play', 'bolt', 'truck', 'box', 'cart', 'check', 'clock', 'calendar', 'user', 'users',
  'bell', 'message', 'phone', 'camera', 'list', 'chart', 'link', 'flag', 'star', 'tool', 'money', 'home',
] as const;
export const BUTTON_COLORS = ['blue', 'green', 'orange', 'red', 'violet', 'teal', 'gray'] as const;
export const BUTTON_PAGES = ['leads', 'lead', 'tasks', 'task', 'chat', 'form', 'product', 'records', 'dashboard'] as const;

export type ValueMap = Record<string, string | number | boolean>;

export interface ButtonPlaceSetup {
  place: ButtonPlace;
  chainId?: string | null;
  stepKey?: string | null;
}

export type ButtonAudience =
  | { mode: 'all' }
  | { mode: 'roles'; roles: ('owner' | 'admin' | 'manager' | 'agent')[] }
  | { mode: 'users'; userIds: string[] }
  | { mode: 'teams'; teamIds: string[] };

/** One action as the owner sets it (all fields optional while editing). */
export interface ButtonActionSetup {
  type: ButtonActionType;
  formId?: string;
  chainId?: string;
  prefill?: ValueMap;
  answers?: ValueMap;
  canStart?: boolean;
  showEntries?: 'none' | 'today' | 'week' | 'all';
  entriesScope?: 'own' | 'all';
  page?: string;
  filters?: ValueMap;
  url?: string;
  title?: string;
  description?: string | null;
  assigneeId?: string | null;
  dueInHours?: number | null;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  text?: string;
  userIds?: string[];
  channels?: ('inapp' | 'whatsapp')[];
  whatsappGroupId?: string | null;
}

export interface ButtonSetup {
  label: string;
  icon: string | null;
  color: string | null;
  sortOrder: number;
  places: ButtonPlaceSetup[];
  audience: ButtonAudience | null;
  actions: ButtonActionSetup[];
  confirmText: string | null;
  chainId: string | null;
  active: boolean;
}

export interface SavedButton extends ButtonSetup {
  id: string;
  deleted: boolean;
  working: boolean;
  problems: string[];
  names: { forms: Record<string, string | null>; chains: Record<string, string>; groups: Record<string, string> };
  pressCount: number;
  lastPressedAt: string | null;
  updatedAt: string;
}

/** An action as the screen gets it (tokens filled, chain start form resolved). */
export type ButtonActionView =
  | {
      type: 'open_form';
      formId: string;
      formName: string;
      prefill: Record<string, unknown>;
      /** Prefill keys filled from the record / task the button sits on (read-only). */
      locked?: string[];
      canStart: boolean;
      showEntries: 'none' | 'today' | 'week' | 'all';
      entriesScope: 'own' | 'all';
    }
  | { type: 'open_page'; page: string; filters: Record<string, unknown> }
  | { type: 'open_link'; url: string }
  | { type: 'quick_entry'; formId: string; formName: string }
  | { type: 'give_task'; title: string; pickAssignee: boolean }
  | { type: 'notify'; text: string };

export interface ButtonView {
  id: string;
  label: string;
  icon: string | null;
  color: string | null;
  confirm: string | null;
  runOnServer: boolean;
  pickAssignee: boolean;
  actions: ButtonActionView[];
}

/** What is open where the button sits (fills its {{tokens}}). */
export interface ButtonContext {
  chainId?: string | null;
  stepKey?: string | null;
  recordId?: string | null;
  taskId?: string | null;
  leadId?: string | null;
  conversationId?: string | null;
}

export interface ButtonRunResult {
  id: string;
  label: string;
  results: Record<string, unknown>[];
  then: ButtonActionView[];
  entryId: string | null;
}

export interface ButtonPreview {
  button: ButtonSetup;
  ok: boolean;
  problems: string[];
  unknownTokens: string[];
  seenBy: { count: number; names: string[] };
  runsOnServer: boolean;
}

const clean = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''));

export const ActionButtonsApi = {
  mine(place: ButtonPlace, ctx: ButtonContext = {}): Promise<{ data: ButtonView[] }> {
    return api.get('/action-buttons/mine', clean({ place, ...ctx }) as Record<string, string>);
  },
  run(id: string, ctx: ButtonContext & { assigneeId?: string | null }): Promise<ButtonRunResult> {
    return api.post(`/action-buttons/${id}/run`, clean({ ...ctx }));
  },
  list(filter: { place?: string | null; chainId?: string | null } = {}): Promise<{ data: SavedButton[] }> {
    return api.get('/action-buttons', clean(filter) as Record<string, string>);
  },
  preview(body: Partial<ButtonSetup> & { id?: string }): Promise<ButtonPreview> {
    return api.post('/action-buttons/preview', body);
  },
  create(body: Partial<ButtonSetup>): Promise<SavedButton> {
    return api.post('/action-buttons', body);
  },
  update(id: string, body: Partial<ButtonSetup>): Promise<SavedButton> {
    return api.patch(`/action-buttons/${id}`, body);
  },
  remove(id: string): Promise<{ id: string }> {
    return api.delete(`/action-buttons/${id}`);
  },
  reorder(ids: string[]): Promise<{ order: string[] }> {
    return api.patch('/action-buttons/order', { ids });
  },
};
