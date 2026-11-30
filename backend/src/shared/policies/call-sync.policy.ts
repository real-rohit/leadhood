import { type AppConfigInput, resolveAppConfig } from './member-app-config.js';

/**
 * Whether a user's phone uploads its call logs and recordings to the CRM.
 * The owner decides per member (settings.app.captureCalls /
 * canChangeCallSync, see member-app-config.ts). Unset: agents always do — it
 * is their work record — unless they are factory workers; everyone else may
 * switch it, off by default for the owner and on for admins and managers.
 */
export function canToggleCallSync(input: AppConfigInput): boolean {
  return resolveAppConfig(input).canChangeCallSync;
}

export function callSyncEnabled(input: AppConfigInput): boolean {
  return resolveAppConfig(input).captureCalls;
}
