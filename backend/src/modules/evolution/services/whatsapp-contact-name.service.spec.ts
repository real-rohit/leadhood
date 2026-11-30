import { sanitizeWhatsAppProfileName } from '../../leads/utils/lead-name.util.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { WhatsappContactNameService } from './whatsapp-contact-name.service.js';

describe('WhatsappContactNameService', () => {
  const findContactByRemoteJid = jest.fn();
  const fetchProfile = jest.fn();
  const evolutionApi = {
    findContactByRemoteJid,
    fetchProfile,
  } as unknown as EvolutionApiClient;
  const service = new WhatsappContactNameService(evolutionApi);

  beforeEach(() => {
    findContactByRemoteJid.mockReset();
    fetchProfile.mockReset();
  });

  it('returns null for playground / empty inputs', async () => {
    await expect(
      service.resolveCustomerName('playground_x', '919999999999'),
    ).resolves.toBeNull();
    await expect(service.resolveCustomerName('inst', '')).resolves.toBeNull();
    expect(findContactByRemoteJid).not.toHaveBeenCalled();
  });

  it('prefers findContacts pushName over fetchProfile', async () => {
    findContactByRemoteJid.mockResolvedValueOnce({
      pushName: 'Ocean Steel',
      remoteJid: '919999999999@s.whatsapp.net',
    });
    await expect(
      service.resolveCustomerName('inst_1', '919999999999'),
    ).resolves.toBe('Ocean Steel');
    expect(fetchProfile).not.toHaveBeenCalled();
  });

  it('falls back to fetchProfile when contact has no usable name', async () => {
    findContactByRemoteJid.mockResolvedValue({ pushName: '' });
    fetchProfile.mockResolvedValueOnce({ name: 'Business Name' });
    await expect(
      service.resolveCustomerName('inst_1', '9999999999'),
    ).resolves.toBe('Business Name');
  });

  it('ignores placeholder profile names', async () => {
    findContactByRemoteJid.mockResolvedValue({ pushName: 'Você' });
    fetchProfile.mockResolvedValue({ name: 'WhatsApp Contact' });
    await expect(
      service.resolveCustomerName('inst_1', '919999999999'),
    ).resolves.toBeNull();
    expect(sanitizeWhatsAppProfileName('Você')).toBeNull();
  });
});
