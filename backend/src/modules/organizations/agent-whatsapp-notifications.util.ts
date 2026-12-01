/**
 * Org kill-switch for outbound WhatsApp pings to agents
 * (assignments, escalations, customer-reply alerts, reminders).
 * Default is ON so existing orgs keep current behaviour.
 */
export function isAgentWhatsAppNotificationsEnabled(
  settings: Record<string, unknown> | null | undefined,
): boolean {
  const defaults = (settings?.notificationDefaults || {}) as {
    agentWhatsAppEnabled?: boolean;
  };
  return defaults.agentWhatsAppEnabled !== false;
}
