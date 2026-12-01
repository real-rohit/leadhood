import {
  evolutionGroupWeAreAdmin,
  isWhatsAppGroupJid,
  jidMatchesPhone,
  participantHasAdminRole,
} from './whatsapp-group-admin.util.js';

describe('whatsapp-group-admin', () => {
  const ourPhone = '919216233380';

  it('detects group jids', () => {
    expect(isWhatsAppGroupJid('120363@g.us')).toBe(true);
    expect(isWhatsAppGroupJid('9192@s.whatsapp.net')).toBe(false);
  });

  it('matches JIDs to the connected phone', () => {
    expect(jidMatchesPhone('919216233380@s.whatsapp.net', ourPhone)).toBe(true);
    expect(jidMatchesPhone('9216233380@s.whatsapp.net', ourPhone)).toBe(true);
    expect(jidMatchesPhone('919999999999@s.whatsapp.net', ourPhone)).toBe(
      false,
    );
  });

  it('treats owner as admin', () => {
    expect(
      evolutionGroupWeAreAdmin(
        { owner: '919216233380@s.whatsapp.net', participants: [] },
        ourPhone,
      ),
    ).toBe(true);
  });

  it('requires admin/superadmin role when we are only a member', () => {
    expect(participantHasAdminRole({ admin: null })).toBe(false);
    expect(
      evolutionGroupWeAreAdmin(
        {
          participants: [{ id: `${ourPhone}@s.whatsapp.net`, admin: null }],
        },
        ourPhone,
      ),
    ).toBe(false);
    expect(
      evolutionGroupWeAreAdmin(
        {
          participants: [
            { id: `${ourPhone}@s.whatsapp.net`, admin: 'admin' },
          ],
        },
        ourPhone,
      ),
    ).toBe(true);
    expect(
      evolutionGroupWeAreAdmin(
        {
          participants: [
            { id: `${ourPhone}@s.whatsapp.net`, admin: 'superadmin' },
          ],
        },
        ourPhone,
      ),
    ).toBe(true);
  });

  it('matches Evolution LID participants via phoneNumber', () => {
    expect(
      evolutionGroupWeAreAdmin(
        {
          owner: '52931193778352@lid',
          participants: [
            {
              id: '52931193778352@lid',
              phoneNumber: `${ourPhone}@s.whatsapp.net`,
              admin: 'superadmin',
            },
          ],
        },
        ourPhone,
      ),
    ).toBe(true);
  });

  it('treats us as admin when we are the LID owner even if admin flag is missing', () => {
    expect(
      evolutionGroupWeAreAdmin(
        {
          owner: '135918618976380@lid',
          participants: [
            {
              id: '135918618976380@lid',
              phoneNumber: `${ourPhone}@s.whatsapp.net`,
              admin: null,
            },
          ],
        },
        ourPhone,
      ),
    ).toBe(true);
  });
});
