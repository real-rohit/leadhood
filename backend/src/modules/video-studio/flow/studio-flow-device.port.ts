/**
 * The member's paired Chrome (Leadhood Capture, browser hands devices) as Video Studio sees it.
 * Bound in video-studio.module.ts to DeviceFlowAdapter (ai-employees/device/device-flow.adapter.ts),
 * which resolves the device services at call time: no Nest module import between Video Studio
 * and AI Employees v2, and no file cycle. Unbound (tests, a process without the device module):
 * every member counts as having no device, so Flow is simply not available.
 */
export const STUDIO_FLOW_DEVICE = Symbol('STUDIO_FLOW_DEVICE');

export interface StudioFlowDevice {
  id: string;
  userId: string;
  name: string;
  extVersion: string;
  /** Reachable now (presence or a pull in the last 90 s). */
  online: boolean;
  lastSeenAt: Date | null;
}

export interface StudioFlowDevicePort {
  /** The member's live (paired, not revoked) device seen last, online or not. */
  deviceFor(organizationId: string, userId: string): Promise<StudioFlowDevice | null>;
  /** Every live device of the org (status card, MCP status). */
  devicesOf(organizationId: string): Promise<StudioFlowDevice[]>;
  /** Wakes the extension so it pulls now (socket nudge). Never throws. */
  nudge(deviceId: string): Promise<void>;
}
