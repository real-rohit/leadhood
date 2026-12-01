import type { TaskEngineSettings } from '../../../core/database/schema/task_engine.js';

/**
 * Who answers a chain step's "new date" ask: the chain's PC, else whoever
 * answers its help slips. These people are told and may say yes or no.
 */
export function newDateDeciders(settings: TaskEngineSettings): string[] {
  return settings.roles.pcUserIds.length
    ? settings.roles.pcUserIds
    : settings.helpSlip.routeToUserIds;
}
