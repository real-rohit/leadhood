export const UNOFFICIAL_WHATSAPP_API_LABEL = 'Unofficial WhatsApp API';

export function whatsappProviderLabel(provider?: string | null): string {
  const value = String(provider || '').toLowerCase();
  if (value === 'meta_cloud') return 'WhatsApp Cloud API';
  if (value === 'doubletick' || value.includes('doubletick')) {
    return 'DoubleTick';
  }
  return UNOFFICIAL_WHATSAPP_API_LABEL;
}
